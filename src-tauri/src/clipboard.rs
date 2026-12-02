// Notion-compatible rich clipboard. WKWebView cannot write the Chromium custom-data
// pasteboard type that Notion reads, so copy writes it natively. REA 부록7 §3–§4.
use crate::document::FileError;
use serde::Serialize;

pub const NOTION_BLOCKS_TYPE: &str = "text/_notion-blocks-v3-production";
// A range copied inside one line. [측정 2026-12-02 메인 세션 M7]
pub const NOTION_TEXT_TYPE: &str = "text/_notion-text-production";
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const WEB_CUSTOM_DATA: &str = "org.chromium.web-custom-data";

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
            ok &= item.setData_forType(&NSData::with_bytes(custom), &NSString::from_str(super::WEB_CUSTOM_DATA));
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

// Sync commands run on the main thread, where AppKit pasteboard calls belong.
#[tauri::command]
pub fn clipboard_write_rich(plain: String, html: String, notion_json: String, notion_text: String) -> Result<(), FileError> {
    #[cfg(target_os = "macos")]
    {
        let custom = notion_custom_data(&notion_json, &notion_text);
        if mac::write(&plain, &html, custom.as_deref()) {
            Ok(())
        } else {
            Err(FileError::new("CLIPBOARD_ERROR", "클립보드에 복사하지 못했습니다."))
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (plain, html, notion_json, notion_text);
        Err(FileError::new("UNSUPPORTED_PLATFORM", "이 앱은 macOS용입니다."))
    }
}

#[tauri::command]
pub fn clipboard_read_rich() -> Result<RichClipboard, FileError> {
    #[cfg(target_os = "macos")]
    {
        let (plain, html, custom) = mac::read();
        Ok(RichClipboard {
            plain,
            html,
            notion_json: custom.as_deref().and_then(notion_blocks),
            notion_text: custom.as_deref().and_then(notion_text),
        })
    }
    #[cfg(not(target_os = "macos"))]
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
}
