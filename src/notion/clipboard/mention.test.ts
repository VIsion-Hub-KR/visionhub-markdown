import type { Node as PMNode } from '@milkdown/kit/prose/model';
import { describe, expect, it } from 'vitest';
import { parseNotionMarkdown, serializeNotionMarkdown } from '../markdown';
import { clipboardToContent } from '../paste';
import { notionSchema } from '../schema';
import { fromNotionBlocksJson, inlineFromRichText } from './fromNotionJson';
import { inlineHtml, toClipboardHtml } from './html';
import { clipboardFlavors } from './native';
import { richText, toJsonNodes, toNotionBlocksJson, type PMJSON } from './notionJson';
import { inlineMarkdown, toPlainMarkdown } from './plain';

// Mentions in the copy flavors and back. 부록6C §6-1 [측정 2026-12-02 메인 세션 M6], 부록7 §3-2.

const ID = '0123456789abcdef0123456789abcdef';
const UUID = '01234567-89ab-cdef-0123-456789abcdef';
const PAGE = `<mention url="https://app.notion.com/p/${ID}">시험 페이지</mention>`;
const LINE = `앞 <date start="2026-11-13" /> 기간 <date start="2026-12-01" end="2026-12-05" /> 쪽 ${PAGE} 끝`;

const blocksOf = (markdown: string) => { const out: PMNode[] = []; parseNotionMarkdown(markdown).forEach(block => out.push(block)); return out; };
const toMarkdown = (blocks: PMNode[] | null) => serializeNotionMarkdown(notionSchema.nodes.doc.create(null, blocks ?? []));
const inlineOf = (markdown: string) => (toJsonNodes(blocksOf(markdown))[0].content![0].content ?? []) as PMJSON[];
const titleOf = (json: string) => Object.values(JSON.parse(json).blocks[0].blockSubtree.block as Record<string, { value: { properties: { title: unknown } } }>)[0].value.properties.title;

describe('copy', () => {
  it('Notion JSON title: date, daterange and page tokens as measured (page without the workspace id)', () => {
    expect(titleOf(toNotionBlocksJson(blocksOf(LINE), { newId: () => 'x' }))).toEqual([
      ['앞 '], ['‣', [['d', { type: 'date', start_date: '2026-11-13', date_format: 'relative' }]]],
      [' 기간 '], ['‣', [['d', { type: 'daterange', start_date: '2026-12-01', end_date: '2026-12-05', date_format: 'relative' }]]],
      [' 쪽 '], ['‣', [['p', UUID]]], [' 끝'],
    ]);
  });
  it('a formatted mention keeps its formats next to the token; people become text (inference)', () => {
    expect(richText(inlineOf('<b><date start="2026-11-13" /></b><mention url="user://1">담당자</mention>'))).toEqual([
      ['‣', [['d', { type: 'date', start_date: '2026-11-13', date_format: 'relative' }], ['b']]], ['@담당자'],
    ]);
  });
  it('text/plain: absolute dates, page title; text/html: the same text, page as <a href>', () => {
    const plain = '앞 2026년 11월 13일 기간 2026년 12월 1일 → 2026년 12월 5일 쪽 시험 페이지 끝';
    const flavors = clipboardFlavors(blocksOf(LINE));
    expect(flavors.plain).toBe(plain);
    expect(toPlainMarkdown(blocksOf(LINE))).toBe(plain);
    expect(flavors.html).toBe(`<p>앞 2026년 11월 13일 기간 2026년 12월 1일 → 2026년 12월 5일 쪽 <a href="https://app.notion.com/p/${ID}">시험 페이지</a> 끝</p>`);
    // A range inside one line (copyFlavors) uses the inline converters.
    expect(inlineMarkdown(inlineOf(`<b>${PAGE}</b>`))).toBe('**시험 페이지**');
    expect(inlineHtml(inlineOf(`<b>${PAGE}</b>`))).toBe(`<strong><a href="https://app.notion.com/p/${ID}">시험 페이지</a></strong>`);
    expect(inlineHtml(inlineOf('<date start="2026-12-02" start-time="09:30" time-zone="Asia/Seoul" />'))).toBe('2026년 12월 2일 오전 9:30');
    expect(inlineHtml(inlineOf(`<mention url="https://app.notion.com/p/${ID}" type="database">표</mention> <mention url="user://1" />`)))
      .toBe(`<a href="https://app.notion.com/p/${ID}">표</a> @사용자`); // database like a page (inference)
  });
});

describe('paste of Notion JSON', () => {
  const envelope = (title: unknown) => JSON.stringify({ blocks: [{ blockId: 'a', blockSubtree: { __version__: 3, block: { a: { value: { id: 'a', type: 'text', version: 1, alive: true, properties: { title } } } } } }] });

  it('date, daterange and datetime tokens → <date …/> sources', () => {
    const nodes = inlineFromRichText([
      ['‣', [['d', { type: 'date', start_date: '2026-12-01', date_format: 'relative' }]]], [' '],
      ['‣', [['d', { type: 'daterange', start_date: '2026-12-01', end_date: '2026-12-05', date_format: 'relative' }]]], [' '],
      ['‣', [['d', { type: 'datetime', start_date: '2026-12-02', start_time: '09:30', time_zone: 'Asia/Seoul' }], ['b']]],
    ]);
    const doc = notionSchema.nodes.doc.create(null, [notionSchema.nodes.block.create(null, notionSchema.nodes.paragraph.create(null, nodes))]);
    expect(serializeNotionMarkdown(doc)).toBe('<date start="2026-12-01" /> <date start="2026-12-01" end="2026-12-05" /> <b><date start="2026-12-02" start-time="09:30" time-zone="Asia/Seoul" /></b>\n');
  });
  it('page token → <mention url=app.notion.com/p/<32hex>>; the title comes from text/html, else the self-closing form (inference)', () => {
    const json = envelope([['쪽 '], ['‣', [['p', UUID, 'workspace']]]]);
    expect(toMarkdown(fromNotionBlocksJson(json, notionSchema, `<p>쪽 <a href="https://www.notion.so/Slug-${ID}">진짜 제목</a></p>`))).toBe(`쪽 <mention url="https://app.notion.com/p/${ID}">진짜 제목</mention>\n`);
    expect(toMarkdown(fromNotionBlocksJson(json))).toBe(`쪽 <mention url="https://app.notion.com/p/${ID}" />\n`);
    const content = clipboardToContent({ plain: '쪽 진짜 제목', html: `<a href="https://app.notion.com/p/${ID}">진짜 제목</a>`, notionJson: json });
    expect(content?.kind === 'blocks' && toMarkdown(content.blocks)).toBe(`쪽 <mention url="https://app.notion.com/p/${ID}">진짜 제목</mention>\n`);
  });
  it("the app's own copy pastes back to the same source", () => {
    const blocks = blocksOf(LINE);
    const json = toNotionBlocksJson(blocks);
    expect(toMarkdown(fromNotionBlocksJson(json, notionSchema, toClipboardHtml(blocks)))).toBe(`${LINE}\n`);
  });
});
