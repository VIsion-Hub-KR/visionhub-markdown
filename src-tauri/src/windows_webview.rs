// WebView2 settings Tauri does not expose: no browser shortcuts (F5/Ctrl+R would reload
// and drop unsaved edits, Ctrl+P prints) and a context menu with editing items only.

// Unlocalized item names (ICoreWebView2ContextMenuItem::get_Name, lower camel case).
// "spellCheck" is the documented name of spelling suggestion items.
const EDIT_ITEMS: &[&str] = &[
    "cut", "copy", "paste", "pasteAndMatchStyle", "pasteAsPlainText", "selectAll", "undo", "redo", "emoji", "spellCheck",
];

/// Which entries of a menu (is_separator, name) to keep: editing items, and one
/// separator only where it sits between two kept items.
fn kept_items(items: &[(bool, &str)]) -> Vec<bool> {
    let mut keep = vec![false; items.len()];
    let (mut any_kept, mut separator) = (false, None);
    for (index, (is_separator, name)) in items.iter().enumerate() {
        if *is_separator {
            if any_kept {
                separator = Some(index);
            }
        } else if EDIT_ITEMS.contains(name) {
            if let Some(at) = separator.take() {
                keep[at] = true;
            }
            keep[index] = true;
            any_kept = true;
        }
    }
    keep
}

#[cfg(windows)]
pub(crate) fn prepare_webview(window: &tauri::WebviewWindow) {
    // Failures only leave WebView2 defaults in place; window creation never fails here.
    let _ = window.with_webview(|webview| unsafe { win::prepare(&webview.controller()) });
}

#[cfg(windows)]
mod win {
    use webview2_com::{
        take_pwstr, AcceleratorKeyPressedEventHandler, ContextMenuRequestedEventHandler,
        Microsoft::Web::WebView2::Win32::*,
    };
    use windows::core::{Interface, Result, PWSTR};

    pub unsafe fn prepare(controller: &ICoreWebView2Controller) {
        let mut token = 0i64;
        // Per-key switch: applies at once and the key still reaches the page's JavaScript.
        let _ = controller.add_AcceleratorKeyPressed(
            &AcceleratorKeyPressedEventHandler::create(Box::new(|_, args| {
                if let Some(args) = args.and_then(|args| args.cast::<ICoreWebView2AcceleratorKeyPressedEventArgs2>().ok()) {
                    args.SetIsBrowserAcceleratorKeyEnabled(false)?;
                }
                Ok(())
            })),
            &mut token,
        );
        let Ok(webview) = controller.CoreWebView2() else { return };
        // Global setting; WebView2 documents it as taking effect from the next navigation.
        if let Ok(settings) = webview.Settings().and_then(|settings| settings.cast::<ICoreWebView2Settings3>()) {
            let _ = settings.SetAreBrowserAcceleratorKeysEnabled(false);
        }
        if let Ok(webview) = webview.cast::<ICoreWebView2_11>() {
            let _ = webview.add_ContextMenuRequested(
                &ContextMenuRequestedEventHandler::create(Box::new(|_, args| match args {
                    Some(args) => filter_menu(&args),
                    None => Ok(()),
                })),
                &mut token,
            );
        }
    }

    unsafe fn filter_menu(args: &ICoreWebView2ContextMenuRequestedEventArgs) -> Result<()> {
        let items = args.MenuItems()?;
        let mut count = 0;
        items.Count(&mut count)?;
        let mut entries = Vec::with_capacity(count as usize);
        for index in 0..count {
            let item = items.GetValueAtIndex(index)?;
            let mut kind = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND::default();
            item.Kind(&mut kind)?;
            let mut name = PWSTR::null();
            item.Name(&mut name)?;
            entries.push((kind == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR, take_pwstr(name)));
        }
        #[cfg(debug_assertions)]
        eprintln!("[context-menu] {:?}", entries.iter().map(|(_, name)| name.as_str()).collect::<Vec<_>>());
        let entries: Vec<(bool, &str)> = entries.iter().map(|(separator, name)| (*separator, name.as_str())).collect();
        let keep = super::kept_items(&entries);
        for index in (0..count).rev() {
            if !keep[index as usize] {
                items.RemoveValueAtIndex(index)?;
            }
        }
        if !keep.contains(&true) {
            // Nothing editable here: show no menu at all.
            args.SetHandled(true)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::kept_items;

    fn keep(items: &[(bool, &str)]) -> Vec<&'static str> {
        let names = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"];
        kept_items(items).iter().enumerate().filter(|(_, kept)| **kept).map(|(index, _)| names[index]).collect()
    }

    #[test]
    fn context_menu_keeps_only_editing_items() {
        let page = [(false, "back"), (false, "forward"), (false, "reload"), (true, "separator"), (false, "saveAs"), (false, "print"), (false, "share"), (false, "webCapture"), (true, "separator"), (false, "inspectElement")];
        assert!(!kept_items(&page).contains(&true));
        let editable = [(false, "emoji"), (true, "s"), (false, "undo"), (false, "redo"), (true, "s"), (false, "cut"), (false, "copy"), (false, "paste"), (false, "pasteAsPlainText"), (false, "selectAll"), (true, "s"), (false, "inspectElement")];
        assert_eq!(keep(&editable), ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]);
    }

    #[test]
    fn context_menu_drops_leading_trailing_and_repeated_separators() {
        let items = [(true, "s"), (false, "spellCheck"), (true, "s"), (false, "saveAs"), (true, "s"), (true, "s"), (false, "copy"), (true, "s"), (false, "print"), (true, "s")];
        assert_eq!(keep(&items), ["b", "f", "g"]);
        assert_eq!(keep(&[(true, "s"), (true, "s")]), Vec::<&str>::new());
        assert_eq!(keep(&[]), Vec::<&str>::new());
    }
}
