# Active Context: PromptCatcher

## Current Focus
- Auto-escalating web fetch flow with interactive Electron fallback browser when captchas, consent forms, login panels, or low content are encountered.
- Keeping captcha/login/consent escalation inside embedded Electron windows by exempting web-fetch BrowserWindows from the app-wide external navigation guard.
- Verifying packaged macOS application functionality, including Keychain secure storage permissions and Accessibility assistive automation permissions.
- Capturing AI SDK request-step traces for mixed web-search and web-fetch runs so tool-chain behavior can be diagnosed before changing stream/final-answer orchestration.
- Keeping reasoning/tool activity visible while preventing provisional first-pass assistant text from masquerading as final output during mixed web-search and web-fetch runs.
- Retrying transient provider-side stream terminations on the same model before falling through to broader candidate fallback.

**Last Updated**: August 6, 2026

## Active Task
- [x] Add `enable_web_fetch` / `enableWebFetch` to template persistence, normalization, sync payloads, import/export, renderer state, and `llm-request` payloads.
- [x] Add a dedicated main-process web fetch stack with `web-fetch-tool` and `web-page-extractor`.
- [x] Integrate AI SDK multi-step tool execution so `fetch_web_page` can run inside the final answer pass.
- [x] Add renderer toggles and tool metadata chips for Web Fetch.
- [x] Add targeted tests for extractor behavior, workflow tool exposure, and persistence/import-export.
- [x] Implement host-app-managed escalation check during hidden extraction, returning status classification: `success | interactive_required | failed`.
- [x] Create `InteractiveWebCaptureManager` to manage fallback Electron BrowserWindow using a shared persistent partition `persist:web-fetch-interactive` for cookies/logins.
- [x] Enforce stricter redirect and navigation checks, revalidating every top-level navigation, blocking localhost/loopback, and denying popups.
- [x] Wire escalation review status notifications through `WorkflowManager` to main review workspace.
- [x] Run a final full-project lint/test pass and verify 100% test success and zero lint warnings.
- [x] Configure ad-hoc codesigning (`osxSign`) in `forge.config.js` to enable Keychain secure storage in packaged builds.
- [x] Integrate macOS startup accessibility checking and onboarding-aware settings redirection.
- [x] Implement manual capture override toolbar button in interactive browser window and relax page classification heuristics (ignoring password/consent/auth keywords, lowering length limits) to support private web page fetches without getting stuck.
- [x] Prevent database triggers from updating chat and template timestamps during sync by adding a connection-level `is_sync_active` bypass.
- [x] Save initial snapshot HTML and extracted markdown near log files when running in debug log mode.
- [x] Integrate the `turndown` HTML-to-Markdown library and GFM plugin to replace the custom regex-based parser.
- [x] Mark transient `provider_unavailable` stream termination failures as same-candidate retryable and clear partial streamed output before replay.
- [ ] Verify packaged macOS builds run successfully with the new permissions workflow.

## Current Product State
- **Stable Core**: Fully cross-platform on Windows and macOS. Direct streaming via OpenRouter and Vercel AI SDK.
- **Unified Review Workspace**: Single-window chat/review surface with support for attachments, reasoning efforts, pre-send inputs, screenshot mode, web search, and public-page web fetch.
- **Google Drive Sync (V2)**: Bidirectional row-level template and history synchronization using a local SQLite JSON snapshot engine and appDataFolder event logs.
- **Resilient Storage**: Normalized SQLite timestamps, FTS5 virtual table indexing for history search, and tombstones for synced deletions.

## Current Priorities & Risks
1. **Web Fetch Safety**: Keep URL policy locked to public `http`/`https` pages and block localhost, loopback, private IP literals, and non-web schemes.
2. **Tool Loop Stability**: Preserve direct-answer fast paths while allowing a provisional first pass to expose both search planning and `fetch_web_page`.
3. **Maintain Sync Reliability**: Ensure the new template capability flag replicates cleanly across import/export and Google Drive sync flows.
4. **Trace Signal Quality**: Verbose AI request and sync traces are now limited to explicit debug runs so normal diagnostics stay focused on warnings and errors.
5. **Streaming Resilience**: Mid-stream provider disconnects can still happen, but the workflow now retries the same candidate once before switching models so short-lived upstream interruptions surface less often.

## Next Steps
1. Monitor live mixed-tool traces for providers that emit text before a later search-tool call in the same provisional pass.
2. Expand renderer UX around transient stream status only if the current inline chip treatment proves insufficient during long fetch/search runs.
