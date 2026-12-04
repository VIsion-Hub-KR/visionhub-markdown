// Notion-compatible rich clipboard. WKWebView cannot write the Chromium custom-data
// pasteboard type that Notion reads, so copy writes it natively. REA 부록7 §3–§4.
use crate::document::FileError;
use serde::Serialize;

pub const NOTION_BLOCKS_TYPE: &str = "text/_notion-blocks-v3-production";
// A range copied inside one line. [측정 2026-12-02 메인 세션 M7]
pub const NOTION_TEXT_TYPE: &str = "text/_notion-text-production";
#[cfg(target_os = "macos")]
const WEB_CUSTOM_DATA: &str = "org.chromium.web-custom-data";
// Aside (Chromium 158 fork) reads the same pickle only under its own type, so Notion
// opened in Aside got plain HTML and lost heading colors. [측정 2026-12-04]
#[cfg(target_os = "macos")]
const ASIDE_WEB_CUSTOM_DATA: &str = "at.studio.AsideBrowser.web-custom-data";
// Chromium's Windows clipboard format name for the same pickle bytes.
#[cfg(windows)]
const WEB_CUSTOM_DATA: &str = "Chromium Web Custom MIME Data Format";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RichClipboard {
    pub plain: Option<String>,
    pub html: Option<String>,
    pub notion_json: Option<String>,
    pub notion_text: Option<String>,
}

fn push_string16(out: &mut Vec<u8>, value: &str) {
    let units: Vec<u16> = value.encode_utf16().collect();
    out.extend_from_slice(&(units.len() as i32).to_le_bytes());
    for unit in units {
        out.extend_from_slice(&unit.to_le_bytes());
    }
    while out.len() % 4 != 0 {
        out.push(0);
    }
}

/// Chromium pickle: uint32 payload length, uint32 pair count, then name/value
/// strings as int32 UTF-16 length + UTF-16LE + zero padding to 4 bytes. 부록7 §4-2
pub fn encode_custom_data(entries: &[(&str, &str)]) -> Vec<u8> {
    let mut out = vec![0; 4];
    out.extend_from_slice(&(entries.len() as u32).to_le_bytes());
    for (name, value) in entries {
        push_string16(&mut out, name);
        push_string16(&mut out, value);
    }
    let payload = (out.len() - 4) as u32;
    out[..4].copy_from_slice(&payload.to_le_bytes());
    out
}

fn read_u32(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?))
}

fn read_string16(bytes: &[u8], at: &mut usize) -> Option<String> {
    let len = i32::from_le_bytes(bytes.get(*at..*at + 4)?.try_into().ok()?);
    let len = usize::try_from(len).ok()?;
    let start = *at + 4;
    let end = start.checked_add(len.checked_mul(2)?)?;
    let units: Vec<u16> = bytes
        .get(start..end)?
        .chunks_exact(2)
        .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
        .collect();
    *at = end.checked_add(3)? & !3;
    Some(String::from_utf16_lossy(&units))
}

/// Returns None for anything that is not a well-formed pickle.
pub fn decode_custom_data(bytes: &[u8]) -> Option<Vec<(String, String)>> {
    let payload = read_u32(bytes, 0)? as usize;
    let bytes = bytes.get(..payload.checked_add(4)?)?;
    let count = read_u32(bytes, 4)? as usize;
    if count > (bytes.len() - 8) / 8 {
        return None;
    }
    let mut at = 8;
    let mut entries = Vec::with_capacity(count);
    for _ in 0..count {
        let name = read_string16(bytes, &mut at)?;
        let value = read_string16(bytes, &mut at)?;
        entries.push((name, value));
    }
    Some(entries)
}

// Other apps decode public.html as Latin-1 without a charset; Chrome adds the same tag.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn html_with_charset(html: &str) -> String {
    if html.trim_start().to_ascii_lowercase().starts_with("<meta charset") {
        html.to_owned()
    } else {
        format!("<meta charset='utf-8'>{html}")
    }
}

pub fn custom_entry(bytes: &[u8], name: &str) -> Option<String> {
    decode_custom_data(bytes)?
        .into_iter()
        .find(|(entry, _)| entry == name)
        .map(|(_, value)| value)
}

pub fn notion_blocks(bytes: &[u8]) -> Option<String> {
    custom_entry(bytes, NOTION_BLOCKS_TYPE)
}

pub fn notion_text(bytes: &[u8]) -> Option<String> {
    custom_entry(bytes, NOTION_TEXT_TYPE)
}

/// One custom-data pickle with the non-empty Notion entries (blocks JSON first), or None.
/// Notion accepts both without the page-source entry. 부록7 §3-3 CPDST3, [측정 2026-12-02 메인 세션 M7]
pub fn notion_custom_data(notion_json: &str, notion_text: &str) -> Option<Vec<u8>> {
    let entries: Vec<(&str, &str)> = [(NOTION_BLOCKS_TYPE, notion_json), (NOTION_TEXT_TYPE, notion_text)]
        .into_iter()
        .filter(|(_, value)| !value.is_empty())
        .collect();
    (!entries.is_empty()).then(|| encode_custom_data(&entries))
}

// Windows "HTML Format" (CF_HTML): UTF-8 with a header of byte offsets, written exactly
// like Chromium's HtmlToCFHtml (Version 0.9, %010u numbers, no SourceURL).
#[cfg_attr(not(windows), allow(dead_code))]
const CF_HTML: &str = "HTML Format";
const CF_HTML_START: &str = "<html>\r\n<body>\r\n<!--StartFragment-->";
const CF_HTML_END: &str = "<!--EndFragment-->\r\n</body>\r\n</html>";

#[cfg_attr(not(windows), allow(dead_code))]
pub fn encode_cf_html(fragment: &str) -> Vec<u8> {
    const HEADER_LEN: usize = 105; // the header below with four 10-digit numbers
    let start_fragment = HEADER_LEN + CF_HTML_START.len();
    let end_fragment = start_fragment + fragment.len();
    let end_html = end_fragment + CF_HTML_END.len();
    let mut out = format!(
        "Version:0.9\r\nStartHTML:{HEADER_LEN:010}\r\nEndHTML:{end_html:010}\r\nStartFragment:{start_fragment:010}\r\nEndFragment:{end_fragment:010}\r\n"
    );
    debug_assert_eq!(out.len(), HEADER_LEN);
    out.push_str(CF_HTML_START);
    out.push_str(fragment);
    out.push_str(CF_HTML_END);
    out.into_bytes()
}

/// Markup between StartHTML and EndHTML, as Chromium's DataTransfer returns it; the
/// fragment range when StartHTML is -1 or missing. None for anything malformed.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn decode_cf_html(bytes: &[u8]) -> Option<String> {
    let bytes = &bytes[..bytes.iter().rposition(|&b| b != 0).map_or(0, |last| last + 1)];
    // The header is the text before the first tag, so markup can never be read as a header.
    let header_end = bytes.iter().position(|&b| b == b'<')?;
    let header = std::str::from_utf8(&bytes[..header_end]).ok()?;
    let offset = |key: &str| {
        let value = header.lines().find_map(|line| line.strip_prefix(key)?.strip_prefix(':'))?;
        usize::try_from(value.trim().parse::<i64>().ok()?).ok()
    };
    let (start, end) = match offset("StartHTML") {
        Some(start) => (start, offset("EndHTML").unwrap_or(bytes.len())),
        None => (offset("StartFragment")?, offset("EndFragment")?),
    };
    // Some writers overcount the end; never read past the data.
    let end = end.min(bytes.len());
    if start < header_end || start > end {
        return None;
    }
    Some(String::from_utf8_lossy(&bytes[start..end]).into_owned())
}

#[cfg(target_os = "macos")]
mod mac {
    use objc2::runtime::ProtocolObject;
    use objc2_app_kit::{NSPasteboard, NSPasteboardItem, NSPasteboardTypeHTML, NSPasteboardTypeString};
    use objc2_foundation::{NSArray, NSData, NSString};

    // One item carrying every flavor, like Chrome/Notion copies. 부록7 §4-1, §4-3 CPREAL1
    pub fn write(plain: &str, html: &str, custom: Option<&[u8]>) -> bool {
        let item = NSPasteboardItem::new();
        let mut ok = item.setString_forType(&NSString::from_str(plain), unsafe { NSPasteboardTypeString });
        if !html.is_empty() {
            let html = super::html_with_charset(html);
            ok &= item.setString_forType(&NSString::from_str(&html), unsafe { NSPasteboardTypeHTML });
        }
        if let Some(custom) = custom {
            for kind in [super::WEB_CUSTOM_DATA, super::ASIDE_WEB_CUSTOM_DATA] {
                ok &= item.setData_forType(&NSData::with_bytes(custom), &NSString::from_str(kind));
            }
        }
        if !ok {
            return false;
        }
        let pasteboard = NSPasteboard::generalPasteboard();
        pasteboard.clearContents();
        pasteboard.writeObjects(&NSArray::from_retained_slice(&[ProtocolObject::from_retained(item)]))
    }

    pub fn read() -> (Option<String>, Option<String>, Option<Vec<u8>>) {
        let pasteboard = NSPasteboard::generalPasteboard();
        let plain = pasteboard.stringForType(unsafe { NSPasteboardTypeString }).map(|s| s.to_string());
        let html = pasteboard.stringForType(unsafe { NSPasteboardTypeHTML }).map(|s| s.to_string());
        let custom = pasteboard.dataForType(&NSString::from_str(super::WEB_CUSTOM_DATA)).map(|d| d.to_vec());
        (plain, html, custom)
    }
}

#[cfg(windows)]
mod win {
    use std::{ptr, thread, time::Duration};
    use windows_sys::Win32::{
        Foundation::{GlobalFree, HWND},
        System::{
            DataExchange::{CloseClipboard, EmptyClipboard, GetClipboardData, OpenClipboard, RegisterClipboardFormatW, SetClipboardData},
            Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE},
            Ole::CF_UNICODETEXT,
        },
    };

    // Open clipboard; closed on drop. Another app may hold it briefly, so retry.
    struct Clipboard;

    impl Clipboard {
        fn open(owner: HWND) -> Option<Self> {
            for attempt in 0..10 {
                if unsafe { OpenClipboard(owner) } != 0 {
                    return Some(Self);
                }
                if attempt < 9 {
                    thread::sleep(Duration::from_millis(10));
                }
            }
            None
        }
    }

    impl Drop for Clipboard {
        fn drop(&mut self) {
            unsafe { CloseClipboard() };
        }
    }

    fn format(name: &str) -> u32 {
        let wide: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
        unsafe { RegisterClipboardFormatW(wide.as_ptr()) }
    }

    // The clipboard owns the memory once SetClipboardData succeeds.
    unsafe fn set(format: u32, bytes: &[u8]) -> bool {
        if format == 0 {
            return false;
        }
        let memory = GlobalAlloc(GMEM_MOVEABLE, bytes.len());
        if memory.is_null() {
            return false;
        }
        let target = GlobalLock(memory) as *mut u8;
        if target.is_null() {
            GlobalFree(memory);
            return false;
        }
        ptr::copy_nonoverlapping(bytes.as_ptr(), target, bytes.len());
        GlobalUnlock(memory);
        if SetClipboardData(format, memory).is_null() {
            GlobalFree(memory);
            return false;
        }
        true
    }

    // GlobalSize may round up; callers ignore the trailing bytes.
    unsafe fn get(format: u32) -> Option<Vec<u8>> {
        if format == 0 {
            return None;
        }
        let memory = GetClipboardData(format);
        if memory.is_null() {
            return None;
        }
        let source = GlobalLock(memory) as *const u8;
        if source.is_null() {
            return None;
        }
        let bytes = std::slice::from_raw_parts(source, GlobalSize(memory)).to_vec();
        GlobalUnlock(memory);
        Some(bytes)
    }

    // The window owns the clipboard: after OpenClipboard(NULL), EmptyClipboard leaves no
    // owner and SetClipboardData can fail.
    pub fn write(owner: HWND, plain: &str, html: &str, custom: Option<&[u8]>) -> bool {
        let Some(_clipboard) = Clipboard::open(owner) else { return false };
        if unsafe { EmptyClipboard() } == 0 {
            return false;
        }
        let text: Vec<u8> = plain.encode_utf16().chain(Some(0)).flat_map(u16::to_ne_bytes).collect();
        let mut ok = unsafe { set(CF_UNICODETEXT as u32, &text) };
        if !html.is_empty() {
            let mut cf_html = super::encode_cf_html(html);
            cf_html.push(0);
            ok &= unsafe { set(format(super::CF_HTML), &cf_html) };
        }
        if let Some(custom) = custom {
            ok &= unsafe { set(format(super::WEB_CUSTOM_DATA), custom) };
        }
        ok
    }

    pub fn read() -> (Option<String>, Option<String>, Option<Vec<u8>>) {
        let Some(_clipboard) = Clipboard::open(ptr::null_mut()) else { return (None, None, None) };
        let plain = unsafe { get(CF_UNICODETEXT as u32) }.map(|bytes| {
            let units: Vec<u16> = bytes
                .chunks_exact(2)
                .map(|pair| u16::from_ne_bytes([pair[0], pair[1]]))
                .take_while(|&unit| unit != 0)
                .collect();
            String::from_utf16_lossy(&units)
        });
        let html = unsafe { get(format(super::CF_HTML)) }.and_then(|bytes| super::decode_cf_html(&bytes));
        let custom = unsafe { get(format(super::WEB_CUSTOM_DATA)) };
        (plain, html, custom)
    }
}

// Sync commands run on the main thread, where AppKit pasteboard calls belong.
#[tauri::command]
pub fn clipboard_write_rich(window: tauri::WebviewWindow, plain: String, html: String, notion_json: String, notion_text: String) -> Result<(), FileError> {
    #[cfg(target_os = "macos")]
    {
        let _ = window;
        let custom = notion_custom_data(&notion_json, &notion_text);
        if mac::write(&plain, &html, custom.as_deref()) {
            Ok(())
        } else {
            Err(FileError::new("CLIPBOARD_ERROR", "클립보드에 복사하지 못했습니다."))
        }
    }
    #[cfg(windows)]
    {
        let custom = notion_custom_data(&notion_json, &notion_text);
        let written = window.hwnd().is_ok_and(|owner| win::write(owner.0, &plain, &html, custom.as_deref()));
        if written {
            Ok(())
        } else {
            Err(FileError::new("CLIPBOARD_ERROR", "클립보드에 복사하지 못했습니다."))
        }
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = (window, plain, html, notion_json, notion_text);
        Err(FileError::new("UNSUPPORTED_PLATFORM", "이 앱은 macOS용입니다."))
    }
}

#[tauri::command]
pub fn clipboard_read_rich() -> Result<RichClipboard, FileError> {
    #[cfg(any(target_os = "macos", windows))]
    {
        #[cfg(target_os = "macos")]
        let (plain, html, custom) = mac::read();
        #[cfg(windows)]
        let (plain, html, custom) = win::read();
        Ok(RichClipboard {
            plain,
            html,
            notion_json: custom.as_deref().and_then(notion_blocks),
            notion_text: custom.as_deref().and_then(notion_text),
        })
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    Err(FileError::new("UNSUPPORTED_PLATFORM", "이 앱은 macOS용입니다."))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn le32(bytes: &[u8], at: usize) -> u32 {
        u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap())
    }

    #[test]
    fn clipboard_pickle_round_trip() {
        let json = r#"{"blocks":[],"action":"copy","wasContiguousSelection":true}"#;
        let bytes = encode_custom_data(&[(NOTION_BLOCKS_TYPE, json), ("text/x-other", "값 🌱")]);
        assert_eq!(
            decode_custom_data(&bytes).unwrap(),
            vec![
                (NOTION_BLOCKS_TYPE.to_owned(), json.to_owned()),
                ("text/x-other".to_owned(), "값 🌱".to_owned())
            ]
        );
        assert_eq!(notion_blocks(&bytes).as_deref(), Some(json));
    }

    #[test]
    fn clipboard_pickle_layout_and_padding() {
        // "abc": 4-byte length + 6 bytes + 2 zero bytes of padding.
        let bytes = encode_custom_data(&[("abc", "")]);
        assert_eq!(bytes.len(), 4 + 4 + 12 + 4);
        assert_eq!(le32(&bytes, 0) as usize, bytes.len() - 4);
        assert_eq!(le32(&bytes, 4), 1);
        assert_eq!(le32(&bytes, 8), 3);
        assert_eq!(&bytes[12..20], &[b'a', 0, b'b', 0, b'c', 0, 0, 0]);
        assert_eq!(le32(&bytes, 20), 0);
        assert_eq!(bytes.len() % 4, 0);
    }

    #[test]
    fn clipboard_pickle_counts_utf16_code_units() {
        // A surrogate pair is two UTF-16 units; Hangul is one.
        let bytes = encode_custom_data(&[("😀", "가")]);
        assert_eq!(le32(&bytes, 8), 2);
        assert_eq!(&bytes[12..16], &"😀".encode_utf16().flat_map(u16::to_le_bytes).collect::<Vec<_>>()[..]);
        assert_eq!(le32(&bytes, 16), 1);
        assert_eq!(decode_custom_data(&bytes).unwrap(), vec![("😀".to_owned(), "가".to_owned())]);
    }

    #[test]
    fn clipboard_pickle_matches_measured_notion_sizes() {
        // 부록7 §4-2: 2 entries, blocks JSON 8368 chars, page source 110 chars, total 17124 bytes.
        let source = "p".repeat(110);
        let ascii = encode_custom_data(&[(NOTION_BLOCKS_TYPE, &"j".repeat(8368)), ("text/_notion-page-source-production", &source)]);
        assert_eq!(ascii.len(), 17120);
        // 17124 is reproduced when 2 of the 8368 characters are emoji (2 UTF-16 units each),
        // i.e. the REA counted characters, not UTF-16 units (inference: the copy held emoji icons).
        let with_emoji = format!("📌💡{}", "j".repeat(8366));
        let measured = encode_custom_data(&[(NOTION_BLOCKS_TYPE, &with_emoji), ("text/_notion-page-source-production", &source)]);
        assert_eq!(measured.len(), 17124);
        assert_eq!(le32(&measured, 0), 17120);
        assert_eq!(decode_custom_data(&measured).unwrap()[0].1, with_emoji);
    }

    #[test]
    fn clipboard_pickle_rejects_malformed_input() {
        let good = encode_custom_data(&[(NOTION_BLOCKS_TYPE, "{}")]);
        assert!(decode_custom_data(&[]).is_none());
        assert!(decode_custom_data(&good[..good.len() - 4]).is_none());
        let mut huge_count = good.clone();
        huge_count[4..8].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(decode_custom_data(&huge_count).is_none());
        let mut negative = good.clone();
        negative[8..12].copy_from_slice(&(-1i32).to_le_bytes());
        assert!(decode_custom_data(&negative).is_none());
        let mut long = good.clone();
        long[8..12].copy_from_slice(&i32::MAX.to_le_bytes());
        assert!(decode_custom_data(&long).is_none());
        assert!(notion_blocks(&encode_custom_data(&[("text/plain", "x")])).is_none());
    }

    #[test]
    fn clipboard_pickle_round_trip_with_blocks_and_text_entries() {
        let blocks = r#"{"blocks":[],"action":"copy","wasContiguousSelection":true}"#;
        let text = r#"{"blockType":"text","editing":[["앞 "],["굵게",[["b"]]],["‣",[["d",{"type":"date","start_date":"2026-12-01","date_format":"relative"}]]]],"selection":{"startIndex":2,"endIndex":5},"action":"copy"}"#;
        let both = notion_custom_data(blocks, text).unwrap();
        assert_eq!(le32(&both, 4), 2);
        assert_eq!(
            decode_custom_data(&both).unwrap(),
            vec![(NOTION_BLOCKS_TYPE.to_owned(), blocks.to_owned()), (NOTION_TEXT_TYPE.to_owned(), text.to_owned())]
        );
        assert_eq!(notion_blocks(&both).as_deref(), Some(blocks));
        assert_eq!(notion_text(&both).as_deref(), Some(text));
        // A range inside one line writes only the text JSON; nothing at all writes no pickle.
        let text_only = notion_custom_data("", text).unwrap();
        assert_eq!(decode_custom_data(&text_only).unwrap(), vec![(NOTION_TEXT_TYPE.to_owned(), text.to_owned())]);
        assert!(notion_blocks(&text_only).is_none());
        assert_eq!(notion_text(&text_only).as_deref(), Some(text));
        assert_eq!(notion_custom_data(blocks, "").unwrap(), encode_custom_data(&[(NOTION_BLOCKS_TYPE, blocks)]));
        assert!(notion_custom_data("", "").is_none());
    }

    #[test]
    fn clipboard_reads_text_entry_written_by_notion_with_page_source() {
        // Notion's own copy: page source + text JSON in one pickle (m17.json); the page source is ignored.
        let source = r#"{"table":"block","id":"x","spaceId":"y"}"#;
        let bytes = encode_custom_data(&[("text/_notion-page-source-production", source), (NOTION_TEXT_TYPE, "{}")]);
        assert_eq!(notion_text(&bytes).as_deref(), Some("{}"));
        assert!(notion_blocks(&bytes).is_none());
        assert_eq!(custom_entry(&bytes, "text/_notion-page-source-production").as_deref(), Some(source));
    }

    #[test]
    fn clipboard_html_gets_utf8_charset_once() {
        assert_eq!(html_with_charset("<p>한글</p>"), "<meta charset='utf-8'><p>한글</p>");
        assert_eq!(html_with_charset("<meta charset=\"utf-8\"><p>a</p>"), "<meta charset=\"utf-8\"><p>a</p>");
    }

    #[test]
    fn clipboard_pickle_ignores_trailing_bytes_after_payload() {
        let mut bytes = encode_custom_data(&[(NOTION_BLOCKS_TYPE, "{}")]);
        bytes.extend_from_slice(&[9, 9, 9, 9]);
        assert_eq!(notion_blocks(&bytes).as_deref(), Some("{}"));
    }

    // What Chrome writes for "<b>hi</b>": 105-byte header, %010u byte offsets.
    const CHROME_CF_HTML: &str = "Version:0.9\r\nStartHTML:0000000105\r\nEndHTML:0000000186\r\nStartFragment:0000000141\r\nEndFragment:0000000150\r\n<html>\r\n<body>\r\n<!--StartFragment--><b>hi</b><!--EndFragment-->\r\n</body>\r\n</html>";

    fn header_offset(bytes: &[u8], key: &str) -> usize {
        let text = std::str::from_utf8(bytes).unwrap();
        let line = text.lines().find(|line| line.starts_with(&format!("{key}:"))).unwrap();
        let digits = &line[key.len() + 1..];
        assert_eq!(digits.len(), 10, "{key} must be zero-padded to 10 digits");
        digits.parse().unwrap()
    }

    #[test]
    fn cf_html_encode_matches_chrome_byte_for_byte() {
        assert_eq!(encode_cf_html("<b>hi</b>"), CHROME_CF_HTML.as_bytes());
    }

    #[test]
    fn cf_html_offsets_are_byte_offsets_around_the_fragment() {
        let fragment = "<p>한글 <b>굵게</b> 😀 이모지</p>";
        let bytes = encode_cf_html(fragment);
        let (start_html, end_html) = (header_offset(&bytes, "StartHTML"), header_offset(&bytes, "EndHTML"));
        let (start, end) = (header_offset(&bytes, "StartFragment"), header_offset(&bytes, "EndFragment"));
        assert!(bytes[start_html..].starts_with(b"<html>"));
        assert_eq!(end_html, bytes.len());
        assert_eq!(&bytes[start..end], fragment.as_bytes());
        assert!(bytes[..start].ends_with(b"<!--StartFragment-->"));
        assert!(bytes[end..].starts_with(b"<!--EndFragment-->"));
        // Round trip returns the whole markup, like DataTransfer.getData("text/html") on Windows.
        let html = decode_cf_html(&bytes).unwrap();
        assert_eq!(html, format!("<html>\r\n<body>\r\n<!--StartFragment-->{fragment}<!--EndFragment-->\r\n</body>\r\n</html>"));
    }

    #[test]
    fn cf_html_decodes_chrome_data_with_trailing_nuls() {
        let mut bytes = CHROME_CF_HTML.as_bytes().to_vec();
        bytes.extend_from_slice(&[0; 7]); // NUL terminator plus GlobalSize rounding
        assert_eq!(decode_cf_html(&bytes).unwrap(), &CHROME_CF_HTML[105..]);
    }

    #[test]
    fn cf_html_falls_back_to_the_fragment_without_start_html() {
        let body = "<html><body><!--StartFragment--><i>x</i><!--EndFragment--></body></html>";
        let with_fragment = |prefix: &str| {
            let header_len = prefix.len() + "StartFragment:0000000000\r\nEndFragment:0000000000\r\n".len();
            let (start, end) = (header_len + body.find("<i>").unwrap(), header_len + body.find("<!--EndFragment").unwrap());
            format!("{prefix}StartFragment:{start:010}\r\nEndFragment:{end:010}\r\n{body}")
        };
        let minus_one = with_fragment("Version:1.0\r\nStartHTML:-1\r\nEndHTML:-1\r\n");
        assert_eq!(decode_cf_html(minus_one.as_bytes()).as_deref(), Some("<i>x</i>"));
        let missing = with_fragment("Version:1.0\r\n");
        assert_eq!(decode_cf_html(missing.as_bytes()).as_deref(), Some("<i>x</i>"));
    }

    #[test]
    fn cf_html_rejects_malformed_input() {
        assert!(decode_cf_html(b"").is_none());
        assert!(decode_cf_html(&[0, 0, 0]).is_none());
        assert!(decode_cf_html(b"plain text without markup").is_none());
        assert!(decode_cf_html(b"Version:0.9\r\n<html><body>x</body></html>").is_none());
        assert!(decode_cf_html(b"Version:0.9\r\nStartHTML:abc\r\nEndHTML:0000000040\r\n<html></html>").is_none());
        // Start beyond the data, inside the header, or after the end.
        assert!(decode_cf_html(b"Version:0.9\r\nStartHTML:0000009999\r\nEndHTML:0000009999\r\n<html></html>").is_none());
        assert!(decode_cf_html(b"Version:0.9\r\nStartHTML:0000000002\r\nEndHTML:0000000060\r\n<html></html>").is_none());
        assert!(decode_cf_html(b"Version:0.9\r\nStartHTML:0000000058\r\nEndHTML:0000000057\r\n<html></html>").is_none());
        // Markup that only looks like a header is never parsed as one.
        assert!(decode_cf_html(b"<p>StartHTML:0000000000</p>").is_none());
    }
}
