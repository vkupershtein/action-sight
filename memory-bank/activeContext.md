# Active Context: PromptCatcher

## Current Focus
- Special "Chat" action protection, fixed sidebar list ordering, and default startup selection.
- Auto-escalating web fetch flow with interactive Electron fallback browser when captchas, consent forms, login panels, or low content are encountered.
- Keeping captcha/login/consent escalation inside embedded Electron windows by exempting web-fetch BrowserWindows from the app-wide external navigation guard.
- Aligning model-facing web fetch capability wording with the actual embedded authentication/authorization flow so models do not incorrectly avoid authenticated pages.
- Expanding web fetch capabilities to automatically detect and extract PDF and image file URLs using OpenRouter multimodal vision.
- Verifying packaged macOS application functionality, including Keychain secure storage permissions and Accessibility assistive automation permissions.

**Last Updated**: August 9, 2026

## Active Task
- [x] Make "Chat" action special: protect from deletion and renaming in UI and DB layer.
- [x] Enforce sidebar action ordering: Pinned Action (if any, unless it's Chat) → Chat Action → All Other Actions.
- [x] Ensure Chat action is selected by default on app launch unless another action is pinned.
- [x] Enable web fetch by default on catalog templates with web search enabled, and assign medium reasoning effort to Chat and research/analysis actions.
- [x] Support PDF document and image URL extraction in web fetch tool via OpenRouter multimodal vision.
- [x] Optimize PDF/image extraction costs by routing through `openrouter/auto` with `costQualityTradeoff: 10` and provider wildcard restriction (`<provider>/*`), routing to the cheapest model under the user's selected provider.
- [x] Implement local disk caching for `fetch_web_page` tool with SHA-256 URL hashing and LRU file eviction, configurable via `WEB_FETCH_CACHE_SIZE` environment variable (default 50 files).
- [x] Run full test suite (100% pass, 112/112 tests).

## Current Product State
- **Stable Core**: Fully cross-platform on Windows and macOS. Direct streaming via OpenRouter and Vercel AI SDK.
- **Unified Review Workspace**: Single-window chat/review surface with support for attachments, reasoning efforts, pre-send inputs, screenshot mode, web search, and safe web-page fetch (supporting HTML pages, PDFs, and images via OpenRouter vision) with embedded auth/consent fallback on allowed public hosts.
- **Special Chat Action**: Protected built-in Chat action positioned right below pinned actions and auto-selected on app startup.
- **Google Drive Sync (V2)**: Bidirectional row-level template and history synchronization using a local SQLite JSON snapshot engine and appDataFolder event logs.
- **Resilient Storage**: Normalized SQLite timestamps, FTS5 virtual table indexing for history search, and tombstones for synced deletions.

## Current Priorities & Risks
1. **Chat Action Protection**: Ensure template name locking and deletion blocking persist seamlessly across cloud sync and import/export flows.
2. **Web Fetch Safety**: Keep URL policy locked to public `http`/`https` pages and block localhost, loopback, private IP literals, and non-web schemes.
3. **Maintain Sync Reliability**: Ensure template capability flags and Chat action replicate cleanly across devices.

## Next Steps
1. Monitor live mixed-tool traces for providers that emit text before a later search-tool call in the same provisional pass.
2. Expand renderer UX around transient stream status only if the current inline chip treatment proves insufficient during long fetch/search runs.
