// Dev page for the Notion-style editor: every block kind in one document. Open /src/notion/dev.html on the dev
// server; ?theme=dark for the dark theme. The pane under the editor shows the Markdown written on change.
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles.css';
import { NotionEditor } from './NotionEditor';

const canvas = document.createElement('canvas');
canvas.width = 480; canvas.height = 240;
const paint = canvas.getContext('2d');
if (paint) {
  const gradient = paint.createLinearGradient(0, 0, 480, 240);
  gradient.addColorStop(0, '#cfd8e3'); gradient.addColorStop(1, '#8aa1b8');
  paint.fillStyle = gradient; paint.fillRect(0, 0, 480, 240);
  paint.fillStyle = '#fff'; paint.font = '32px sans-serif'; paint.textAlign = 'center'; paint.fillText('480 × 240', 240, 132);
}
const image = canvas.toDataURL('image/png');

const SAMPLE = `이 문서는 Notion식 편집기의 모든 블록 종류를 보여 줍니다. 줄이 길어지면 두 줄로 넘어가므로 같은 문단 안 줄 간격도 함께 확인할 수 있습니다.

<table-of-contents color="gray" />

# 제목 1

## 제목 2

### 제목 3

#### 제목 4

본문 문단입니다. **굵게**, *기울임*, <u>밑줄</u>, ~~취소선~~, \`코드\`, [링크](https://example.com), <span color="red">빨간 글자</span>, <span color="yellow_bg">노란 배경</span>, 수식 $x^2$.

- 글머리 목록 1
- 글머리 목록 2
  - 하위 글머리
    - 셋째 단계

1. 번호 목록 1
2. 번호 목록 2
   1. 하위 번호
      1. 셋째 번호

- [ ] 할 일 1
- [x] 할 일 2(완료)

<toggle>
토글 목록

숨은 자식
</toggle>

<toggle heading="h2">
토글 제목 2

토글 제목 자식
</toggle>

> 인용 블록입니다.

<callout icon="💡" color="gray_bg">
콜아웃 첫 줄

콜아웃 둘째 줄
</callout>

<callout>
아이콘 없는 콜아웃
</callout>

---

\`\`\`javascript
const hello = "notion"; // 인사
\`\`\`

$$
E = mc^2
$$

$$
\\frac{
$$

| 열 1 | 열 2 |
| --- | --- |
| 칸 가 | 칸 나 |

<columns>
<column>
왼쪽 열
</column>
<column>
오른쪽 열
</column>
</columns>

![이미지 캡션입니다](${image})

<database url="https://www.notion.so/example">데이터베이스</database>

<p color="yellow_bg">
블록 배경 노란 문단
</p>

<p />

# 

- 

>

마지막 문단입니다.
`;

const theme = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';
const host = document.getElementById('dev')!;
const style = document.createElement('style');
style.textContent = `
  html, body { height: auto; overflow: auto; margin: 0; }
  body { background: ${theme === 'dark' ? '#191919' : '#fff'}; }
  #dev .nb-editor { --nb-doc-pad-bottom: 80px; }
  #dev-out { max-width: 720px; margin: 0 auto 40px; padding: 12px; font: 12px/1.5 ui-monospace, monospace; white-space: pre-wrap; background: #f1f1ef; color: #333; border-radius: 6px; }
`;
document.head.append(style);
const out = document.createElement('pre');
out.id = 'dev-out';
out.textContent = '(변경하면 여기에 저장될 Markdown이 나옵니다)';
const mount = document.createElement('div');
host.append(mount, out);
createRoot(mount).render(createElement(NotionEditor, {
  source: SAMPLE,
  theme,
  onChange: (markdown: string) => { out.textContent = markdown; },
  onError: (message: string) => { out.textContent = `오류: ${message}`; },
}));
