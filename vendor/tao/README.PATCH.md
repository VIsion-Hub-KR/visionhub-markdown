# Local macOS startup document delivery patch

This directory is the unchanged crates.io `tao` **0.35.3** package except for
`src/platform_impl/macos/app_state.rs`, `AppState::open_urls`, and this note.
The upstream `LICENSE`, `LICENSE.spdx`, and `README.md` are retained.

Package: <https://crates.io/crates/tao/0.35.3>

Upstream report and proposed correction:
<https://github.com/tauri-apps/tao/issues/1235>

On macOS, an associated-document cold launch can deliver `application:openURLs:`
before `applicationDidFinishLaunching:`. The original `open_urls` directly calls
the event callback before Tao's ready state and Tauri setup. This differs from
other events, which use the existing `pending_events` queue until ready.

The local change follows the upstream report's proposed correction exactly in
behavior: before `HANDLER.is_ready()`, retain only `Event::Opened` in
`AppState::queue_event`. After ready, keep the original immediate dispatch.
The existing `cleared()` loop drains the queue after launch. No timers, AppleEvent
delegate replacement, warm-delivery delay, or global Cargo-cache changes are added.

The app pins this copy with `[patch.crates-io]` in `src-tauri/Cargo.toml` and records
the resolved dependency in `src-tauri/Cargo.lock`. The original package checksum
and exact source diff are recorded in the project's QA evidence.

Retire this patch after upgrading to an upstream release that queues cold-start
document events and verifying actual Finder/default-open cold and warm behavior.
