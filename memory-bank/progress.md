# Progress: PromptCatcher

## Provider-Agnostic Attachments & Multi-Turn Persistence — Phase 1 (December 22, 2026)

Implemented `AttachmentManager` (`electron/attachment-manager.ts`) and `src/shared/attachments.ts`, persisting sent images, screenshots, and PDFs under `userData/attachments/<conversationId>/` with unique disambiguated filenames and lightweight `interactions.attachments_json` metadata in SQLite (`electron/database.js`). Added `ProviderAdapter.supportsNativePdf` (`electron/ai-provider-adapters.ts`) so native-PDF providers receive `file` parts while OpenAI-compatible/local endpoints receive locally extracted `unpdf` text, hydrated per-turn across follow-ups with explicit filename labels (`[Attached image: ...]`, `[Attached PDF: ...]`) and a 6-binary-attachment context cap. Fixed immediate composer chip clearing on send (with pre-output error draft restoration and clean cancel behavior) in `src/renderer/stores/chat-session-store.ts`, and rendered sent attachment chips/thumbnails on user bubbles in `ChatStream.tsx`. Verified `npm run typecheck`, `npm run build:ts`, `npm run build:renderer`, `npm run lint` (0 errors), and 253/253 automated tests.

## Richer Markdown Rendering — Ticket 04 (December 21, 2026)

Implemented KaTeX math rendering, lazy-loaded Mermaid diagrams (with Source/Diagram toggle, Copy, and Download SVG), and strictly sandboxed `sandbox=""` HTML/SVG iframe previews in `ChatStream.tsx`, `src/renderer/modules/markdown.js`, `src/renderer/modules/rich-markdown.ts`, `src/renderer/components/RichMarkdownBlocks.tsx`, and `src/renderer/styles.css`. KaTeX CSS/fonts and Mermaid chunks bundle locally into `dist/renderer/assets/` with zero external network requests, and streaming/invalid math or Mermaid blocks fall back gracefully to raw code. Also added `.artifacts/11-tool-driven-rich-ui-and-media.md` for future tool-driven rich UI and inline web media.

## Desktop, Dock and Tray Icons N (November 20, 2026)

Resolved the last design-plan reference ambiguity with user-supplied Figma `2356:850`. Original revised full artwork now supplies desktop/app PNG/ICO/ICNS and macOS Dock (including explicit runtime Dock setup); Windows tray uses separate ICO representations of the existing blue/orange circular `top_left_blue.png` header mark in either theme. Header/rocket artwork remains unchanged. `npm run generate:icons` renders original sources without recoloring/distortion and creates standard/HiDPI Windows sizes plus macOS representations through 1024px. The existing macOS preparation script refreshes stale ICNS output when its source changes.

234/234 tests, targeted lint, whitespace checks and `scripts/verify-app-icons.js` pass. Checks decode Windows icons natively, verify every PNG/ICNS representation and transparency, and invoke production tray setup with an isolated Tray stub. `.artifacts/app-icons/preview.png` was visually inspected on light/dark backgrounds. No real user app or live tray was opened. Native macOS Dock/installer appearance and installed Windows shortcut appearance remain unverified; rebuilding/reinstalling updates desktop artifacts and OS icon caches may retain earlier imagery. N and all named plan items are complete; global palette normalization and prior platform/motion limits remain open.

## Theme Switcher E (November 20, 2026)

Completed E from fresh Figma `953:175` context/screenshot using all four original 24px SVG variants. Both themes share source orange/blue; hover swaps sides temporarily, click commits the theme while retaining that arrangement, and pointer leave preserves the committed default. Hover without click cancels. The user-requested shared blue is a documented light-palette exception. Neutral focus and native Enter/Space preserve accessible and persisted behavior; failed saves restore the current orientation. No motion duration/easing is invented.

234/234 unit tests, targeted ESLint and `scripts/verify-theme-switcher.js` pass. Focused checks cover both themes at 700px/1440px with both rail states, decoded original geometry, real pointer hover/click/cancel, stable color positions, saved-theme loading, keyboard focus/activation and rejected saves. Captures in `.artifacts/theme-switcher/`; compact light/dark captures visually inspected. No real settings/accounts or live services are used; native macOS and exact prototype timing remain unverified. N remains pending reference confirmation.

## Settings Sidebar Entry L (November 19, 2026)

Completed L's three confirmed findings: original themed hover variants, distinct natural 26px collapsed gear versus 18.309px expanded artwork, and neutral source label states with no filled hover tile. Restored the 4.272px icon/label gap. Keyboard focus uses hover artwork plus the neutral ring; collapsed button retains a Settings accessible name/tooltip. Expanded-hover source #F96806 is mapped to approved #F86807 without changing geometry. Both-theme/rail production pointer and keyboard checks pass at 700px/1440px; captures in `.artifacts/settings-entry-audit/`. CSS/markup-only pass, no unit rerun; native macOS and exact prototype timing remain unverified. Plan marks L complete.

## Settings Modal Visual Pass M (November 19, 2026)

Completed M from [design-discrepancy-review.md](design-discrepancy-review.md) using fresh light/dark Figma `849:1003` / `912:1490` context and screenshots. Modal uses the 590px baseline, 164px navigation, 43px header, 14px content insets, flat palette surfaces, original icon/bracket/checkbox/chevron exports and compact 26px controls. Height is viewport bounded; below 560px, navigation scrolls horizontally. Provider names/model labels, account details, status errors and custom cleanup dates wrap without horizontal content overflow. All current providers, ChatGPT accounts, manual keys, guided setup, optional project support and cleanup confirmation remain.

Corrected modal stacking above the sidebar search trigger, content-relative scroll-spy/last-section selection and sync Reconnect disabled on errors. Added accessible checkbox focus and theme radio keyboard navigation. Cleanup labels now describe the unchanged recent-date filter as Last 30/90 days. The dark Figma close icon's #66728B fill is deliberately mapped to palette #647089; its geometry is preserved. See [rendererInterface.md](rendererInterface.md) for verification and boundaries.

Verification: 234/234 automated tests, targeted ESLint and existing Figma styles/history-Settings/ChatGPT Settings/project-support renderer checks pass. Focused production checks in `.artifacts/review-settings.cjs` pass both themes at 1440x900, 700x900, 700x500 and 480x600, including palette/asset geometry, section growth/scroll-spy, hover/focus, account/status/error/reconnect states, keyboard startup/theme, shortcut saving, manual key, support and cleanup confirmation. Captures in `.artifacts/settings-review/`. Fixtures use no real data or live services; native macOS and live account/sync flows remain unverified.

## History Search and Sidebar I/J/K (November 19, 2026)

Completed history search, persistent orange sidebar selection/tool spacing and New Action/Library hover from [design-discrepancy-review.md](design-discrepancy-review.md), using fresh light/dark Figma context/screenshots and the recorded palettes. Retained already-correct default artwork and transparent search trigger; downloaded original hover variants. Search moves the same trigger into an unboxed field, returns focus on close and respects reduced motion. Row tools fit 34px rows without colliding with long labels or delete hit areas. Selected labels remain orange with theme-tinted fills; unselected Action/Chat hover differences and built-in Chat protection remain.

234/234 automated tests, targeted ESLint, existing Figma style/history-Settings renderer checks and focused `.artifacts/review-sidebar.cjs` pass. Both themes at 700px/1440px checked with real pointer input, mounted search motion, focus, decoded local assets/natural geometry, reduced motion and rail collapse. Captures in `.artifacts/sidebar-review/`; light/dark compact row captures and dark compact search visually inspected. Isolated fixtures use no user data or live services. Implemented 180ms ease is a refinement; prototype playback timing and native macOS remain unverified.

## Workspace Spacing, Composer and Reasoning (November 18, 2026)

Completed the F/H workspace pass in [design-discrepancy-review.md](design-discrepancy-review.md): larger spaced header hit areas, separate neutral outlined 74px input and external toolbar, 26px reasoning button with original 16px brain artwork, centered 194px panel and 16px track/32px thumb. Panel follows its button with an 8px gap, viewport clamping/flip and resize/growth updates. Keyboard slider controls preserve Default/Low/Medium/High; accessible labels/tooltips retain effort explanations. Composer resize observation disconnects with binder teardown. Changed solid colors use the recorded theme palettes; untouched palette exceptions remain in the audit.

234/234 tests, targeted ESLint, chrome/dropdown regression and focused production composer review pass. Both themes at 700px/1440px and both rail states checked, including empty height, external toolbar, attachment/input growth, panel bounds and keyboard effort changes. Captures: `.artifacts/composer-review/`. Isolated fixtures; native macOS, live voice/capture and provider inference remain unverified.

## Current Status
- **Current Version**: 1.0.5
- **Build Quality**: Stable and functional cross-platform build (macOS and Windows) with robust automated test coverage.
- **Last Updated**: October 28, 2026

## Milestones Completed

### Typography and General Hover States (November 18, 2026)
- Completed G/D from [design-discrepancy-review.md](design-discrepancy-review.md) against fresh Figma component context and read-only fill inspection. Preserved existing Action/Chat sizes and helper roles; corrected muted Action/shortcut colors, reasoning/pagination/Settings roles, neutral hover/focus tokens and main sidebar/chat scrollbars.
- Focused production renderer checks pass both themes, 700px/1440px, rail states, empty/populated chats, long labels, pinned/selected/disabled/focus feedback, actual painted scrollbar hover colors, wheel scrolling and 100%/125% zoom at Windows 125% display scale. Existing Figma, chrome/dropdown, Quick Access and history/Settings renderer checks pass. Unit suite was not rerun for CSS-only changes; native macOS remains unverified. See [rendererInterface.md](rendererInterface.md).

### Quick Access Grouped Model Dropdown (October 28, 2026)
- Reproduced blank provider options in production Quick Access: its rendering/label code treated the shared grouped catalog as a flat array and never loaded discovered ChatGPT models. The mismatch existed before the Figma style corrections.
- Render actual grouped options, share model labels and discovery with the main window, and refresh the Quick Access catalog when ChatGPT account status changes.
- Extended the isolated renderer checks with provider IDs/names, mouse and keyboard selection/persistence, account switch/sign-out and custom-current fallback. All Quick Access checks, 230/230 tests, targeted ESLint and whitespace validation pass.

### Direct Figma Visual Corrections (October 28, 2026)
- Retrieved actual frame context and screenshots from the user's Figma file instead of relying only on the historical migration plan. Restored original onboarding progress/feature icons and wordmark, true variable Inter weights across main/Quick Access windows, 18px user bubbles, source slate text/surfaces, and independent Action/Chat hover styles.
- Fixed selected-state rules masking hover in sidebar, model/parameter menus, dark Settings navigation and Quick Access. Original theme-specific sidebar action SVGs replace approximate icons.
- Preserve intentional Project Support in place of licensing, dual-provider onboarding, and New Chat/Action Parameters in the top header. Dedicated renderer assertions protect these choices.
- Production Electron visual checks reproduced the reported defects before correction and pass in both themes at 700px/1440px, including all onboarding steps and original asset geometry. Full suite passes 230/230 and targeted ESLint passes; existing support checks pass too. Detailed boundaries and source frame IDs: [rendererInterface.md](rendererInterface.md). Further full-file Figma inspection is limited by the connected Starter account's exhausted MCP quota.

### History Search Reset and Scrollable Settings Model Picker (October 28, 2026)
- Reproduced both reported redesign regressions in production Electron markup/controllers: closing history search threw `this.searchHistory is not a function`, and the model list grew outside its clipped menu because inline `display: block` disabled the CSS flex column.
- Dismissal now clears the query, hides search and reloads recent conversations even if the input is already blank. Refresh IDs prevent stale count/search/metadata/pagination results and failures from modifying a newer history view.
- Model menus open as flex columns with a nonshrinking header/options and a shrinkable, vertically scrollable list. Mouse-wheel input reaches and selects the last of 24 fixture models.
- Retained `scripts/verify-history-settings-ui.js` to check actual sidebar DOM, close/Escape/erase, delayed search/pagination and real scrolling/selection across light/dark themes at 700px/1200px. Both original bugs and the response race failed before their fixes. Existing suite passes 230/230 tests; targeted ESLint passes. Isolated UI checks use mocked IPC and require escalation for Windows Chromium startup. See [rendererInterface.md](rendererInterface.md).

### Default Reasoning Mode Across Providers (October 25, 2026)
- Reproduced the reported `gpt-6.1-sol` HTTP 400 (`unsupported_value`, `reasoning.effort`) using a contract-enforcing fake endpoint through the real shared client and installed SDK. The model rejects `none`; the original explicit-Off behavior is superseded by this correction.
- Default now omits explicit ChatGPT effort, retaining `reasoning.summary: "auto"`. OpenRouter continues omitting the reasoning parameter for the same legacy `none` value. Explicit non-default levels remain forwarded. Both streaming and auxiliary generation succeed against the regression endpoint without rejection/retry or a model-specific allowlist.
- Renamed composer pill, popup title, default description and slider tooltip from Off to Default. The Add/Edit Action dropdown has one Default option instead of separate Default/None choices; legacy empty/null settings select it on load. Internal `none` values remain valid so existing chats/actions need no migration and per-chat Default still overrides an action's non-default effort.
- Verification: 230/230 tests pass, targeted ESLint and `git diff --check` pass. In-memory execution of the production renderer verifies Default labels for both provider groups and all legacy/unset values. Live subscriber retry remains pending. [Model effort contract](https://developers.openai.com/api/docs/models/gpt-6.1-sol).

### Web Search Execution Status Accuracy (October 25, 2026)
- Reproduced the user's false `Running web search...` label through the real ChatGPT provider/SDK/shared-client/workflow status path: enabling Web Access plus stream startup metadata showed Running even when the model answered without searching. Separate native search events were also ignored, so later search/completion activity could not control the label.
- Removed inference from the enabled Web Access flag. The ChatGPT provider forwards sanitized native search event types and item IDs through SDK raw parts, enabled only for ChatGPT streaming. Actual `response.web_search_call.searching` events activate search status; completion or terminal search items remove active IDs. The shared consumer deduplicates events, tracks overlapping calls and clears activity on errors/terminal events/stream exhaustion. Native calls remain provider-hosted and do not become local tool calls or extra inference requests.
- Workflow clears only its own Running label when native activity ends, preserving newer fetch/reasoning statuses. OpenRouter remains Preparing through its planning tool result, with Running moved to dispatch of the search-enabled pass. Enabling Web Access alone never asserts execution.
- Added six regressions and strengthened OpenRouter's planning/dispatch test. Three new full-path native-search tests failed before the correction. Coverage includes direct answers, reasoning/citations without searching, searches following preliminary text, duplicates/overlaps, missing completion signals, error/terminal cleanup and unrelated status preservation.
- Verification: `npm test` passes 230/230 tests; targeted ESLint and `git diff --check` pass. Test subprocesses required escalation under the Windows sandbox. Endpoints are mocked; live label timing remains a user retry check. [Official native search lifecycle](https://developers.openai.com/api/reference/resources/responses/streaming-events).

### ChatGPT Titles, Reasoning Summaries and Effort (October 25, 2026)
- Reproduced the real workflow-to-client title failure: `maybeGenerateChatTitle` passed `apiKey: null` plus an unused `chatGptAccessToken` argument, causing local rejection and prompt-word fallback. It now supplies the OAuth token through the shared client's credential field, keeping the selected ChatGPT model and existing background/first-turn behavior. No OpenRouter billing fallback is introduced.
- Separated ChatGPT provider options from OpenRouter options in a shared routing helper. ChatGPT sends selected `reasoning.effort` in streaming and auxiliary generation, with `reasoning.summary: "auto"`. An unset effort preserves the provider default. User-approved Off explicitly sends `none` only for ChatGPT; unsupported choices surface the provider error instead of silently changing effort. OpenRouter continues omitting reasoning for Off, preserving Gemini compatibility.
- Handle `response.reasoning_summary_text.delta/done` and summary-part completion, keeping independent SDK reasoning IDs per item/summary index and retaining legacy reasoning-text events. Summaries flow through the existing throttled transient Thinking status rather than becoming answer text. Corrected SSE framing so incomplete events survive arbitrary network chunk boundaries and CRLF delimiters.
- Seven new regressions exercise the actual workflow/shared client/SDK with mocked HTTP, including successful titles with either connection configuration, all four effort levels and unset effort in both execution modes, rejected Off, summary forwarding, fragmented streams, multiple summary lifecycles and unchanged OpenRouter Gemini requests. Five initial regressions failed before the fixes.
- Verification: `npm test` passes 224/224 tests. Targeted ESLint and `git diff --check` pass. Windows subprocess restrictions required escalated test execution. No live subscriber requests were performed; live title/summary generation and model-specific effort acceptance still need a user retry.
- Sources: [reasoning effort and summaries](https://developers.openai.com/api/docs/guides/reasoning), [summary streaming events](https://developers.openai.com/api/reference/resources/responses/streaming-events), [ChatGPT route restrictions](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).

### ChatGPT Screenshot and PDF Input Mapping (October 25, 2026)
- Reproduced the exact reported `unknown_parameter` error at `input[1].content[1].mime_type` through the shared AI client and installed SDK. The SDK emits file parts with `mediaType`; the provider read only `mimeType`, misclassified screenshots as files, and added an unsupported request property.
- Prefer canonical `mediaType` with legacy `mimeType` fallback so screenshots map to `input_image` with an image data URI. File/PDF items now contain only supported fields and use a MIME-bearing `file_data` URI with their filename.
- Added regressions covering renderer/screenshot `image_url` parts, binary images with SDK media types, legacy MIME/data-URI images, and PDF inputs. Both streaming and auxiliary generation preserve the expected bytes and emit no `mime_type`. Sources: [image inputs](https://developers.openai.com/api/docs/guides/images-vision?api-mode=responses), [file inputs](https://developers.openai.com/api/docs/guides/file-inputs).
- Verification: 217/217 tests pass and targeted provider/test ESLint passes. The two attachment regressions failed with the exact reported error before the converter correction; live attachment generation remains a user retry check.

### ChatGPT Web Access Tool Contract (October 25, 2026)
- Reproduced the user's exact `Unsupported tool type: web_search_preview` response through the shared AI-client path, then changed the native tool to `web_search`.
- The same Web Access toggle exposes local page/YouTube tools. Group them in the documented `promptcatcher` namespace and read parameter schemas from the installed SDK's `inputSchema`, avoiding a subsequent top-level-function rejection or empty schema.
- Corrected local-call continuation: preserve namespace in replayed calls, map item IDs to stable call IDs/names, deduplicate argument/item completion events, emit stringified SDK tool arguments, serialize typed tool results, and use V3 finish-reason objects.
- Tests check native search in streaming and auxiliary generation and a full real-SDK two-request local fetch cycle with exactly one execution and citation forwarding. OpenAI endpoints are mocked; live native-search behavior still needs a user retry. Sources: [web search](https://developers.openai.com/api/docs/guides/tools-web-search), [route restrictions](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations), [namespace tools](https://developers.openai.com/api/docs/guides/tools).
- Verification: 215/215 tests pass and targeted provider/test ESLint passes. Both the preview-tool rejection and the subsequent top-level-function restriction were caught by failing protocol regressions before their corrections.

### ChatGPT Restricted Request Parameters (October 25, 2026)
- Reproduced the user's exact `HTTP 400 / {"detail":"Unsupported parameter: temperature"}` error through `streamChatCompletion` with a contract-enforcing fake endpoint. A second regression caught forbidden `max_output_tokens` forwarding directly through the custom provider.
- Omit both parameters at the ChatGPT provider boundary, retaining the explicit request-body allowlist rather than copying SDK/provider options. Report ignored generation settings (`temperature`, token limit, top-p/top-k, penalties, seed and stop sequences) with SDK v3 warnings in streamed and collected results. OpenRouter request handling is unchanged.
- Regression coverage checks streaming chat, auxiliary generation, zero-valued settings, warning propagation, and exclusion of the documented unsupported fields and HTTP continuation IDs. Official contract: [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations). Completed live inference remains pending a user retry.
- Verification: 213/213 tests pass, targeted provider/test ESLint passes, and the new regressions failed before the fix with the same admission error as the user's report. Tests required escalation because the Windows sandbox blocked Node test subprocesses.

### ChatGPT OAuth Lifecycle Correction (October 25, 2026)
- Resolved the callback/client-ID and identity-validation gaps recorded below. New sign-in retains the callback-issued registration before exchange; reconnect reuses it. ID-token signature, exact issuer, audience, expiry, nonce and returning identity are verified before committing credentials or reporting browser success.
- Added atomic encrypted per-account state, saved-account/add-account UI, accurate pending/grant/error status, cancellation/timeout protection, serialized rotating refresh tokens, terminal versus transient error handling, and discovered refresh-session revocation with a visible uncertainty notice.
- Fixed renderer discovery to consume actual model slugs and discard obsolete results. Main now supplies ChatGPT tokens to auxiliary tasks; workflow media requests retain their parent request token across account changes. Active ChatGPT streaming is cancelled on session changes.
- Verification: 211/211 tests passed, targeted ESLint passed, and hidden Electron Settings checks passed in both themes at 700px/1200px. Windows sandbox subprocess restrictions required escalation for the final test/UI runs. Live public OIDC discovery matches the adapter; no real subscriber login, inference, or packaged macOS verification was performed.
- Full implementation and verification notes: [chatgptAuthentication.md](chatgptAuthentication.md). Updated README with ChatGPT connection steps and the absence of manual client-secret setup.

### ChatGPT Host Identifier Correction (October 25, 2026)
- Root cause of the reported browser rejection: `getOrCreateHostId()` generated and reused a bare UUID; the documented UUID format for `ext_agent_host_id` is `urn:uuid:<UUIDv4>`. See [official host identity contract](https://developers.openai.com/siwc/token-sharing-open-source).
- Generate UUID URIs for new installations and migrate existing bare UUIDv4 settings by prefixing the existing value, preserving its UUID. Already formatted host IDs remain unchanged.
- Reproduced the contract mismatch with failing store-to-authorization-URL and migration assertions before the fix; all 182 tests and targeted ESLint pass afterward. No live sign-in or inference was performed.
- Earlier authentication verification was mocked, not an end-to-end service check. Outstanding source-confirmed gaps include dropping the callback's issued `client_id` and exchanging with `dynamic_agent_client` on first registration, plus missing signature/audience verification and permissive ID-token failure handling. These were not changed by the host-ID correction. See [official registration contract](https://developers.openai.com/siwc/token-sharing-open-source/sign-in).

### ChatGPT Plan Integration - Phase 3 & 4 (October 25, 2026)
- Implemented native web search and citation source event translation in ChatGPT provider and workflow manager, rendering clickable Markdown citation links at the conclusion of search-augmented runs.
- Routed PDF and image media extraction to active ChatGPT provider token when `chatgpt:` models are selected, avoiding mandatory OpenRouter key dependencies.
- Added prompt-based fallback heuristic for turn-1 Chat title generation on rate limit or auxiliary task failure.
- Built dedicated "ChatGPT Plan" settings pane in `src/renderer/modals/settings-modal.html` and `settings-modal.js` with live status dot, account email, plan type, sign in, reconnect/switch account, disconnect, and usage-settings shortcut.
- Implemented grouped model selector dropdown in menubar (`models.js`) showing dynamic "ChatGPT Plan" group alongside "OpenRouter" group, with server display name resolution.
- Added voice input guidance in composer when only ChatGPT is connected, displaying notification and direct settings link to configure OpenRouter.
- Updated Onboarding Step 1 to "AI Connection" featuring dual connection cards for ChatGPT Plus/Pro and OpenRouter OAuth/manual keys.
- Expanded test suite with `electron/__tests__/chatgpt-ui-integration.test.js` (100% pass, 180/180 tests).

### ChatGPT Plan Integration - Phase 0, 1 & 2 (October 25, 2026)
- Implemented custom Vercel AI SDK v6 LanguageModelV3 provider (electron/chatgpt-ai-provider.js) translating LanguageModelV3Prompt to OpenAI Responses API input and parsing SSE events (output_text.delta, easoning_text.delta, unction_call, esponse.completed, citations) into AI SDK streaming parts.
- Created ChatGPT model catalog helper (electron/chatgpt-model-catalog.js) querying GET /v1/models with bearer token, filtering isibility: list, and caching discovered models.
- Wired request routing in electron/main.js and electron/workflow-manager.js ensuring chatgpt: prefixed models use valid ChatGPT access tokens and do not silently fall back to OpenRouter.
- Updated electron/ai-provider-client.js to dynamically resolve chatgpt: models to the ChatGPT provider for both streaming and non-streaming requests.
- Added comprehensive test suite in electron/__tests__/chatgpt-provider.test.js (100% pass, 175/175 tests).

### ChatGPT Plan Integration - Phase 0 & Phase 1 (October 25, 2026)
- Designed and verified ChatGPT OAuth 2.0 PKCE loopback flow using dynamic client registration (`client_id=dynamic_agent_client`), persistent host UUID (`ext_agent_host_id`), and `PromptCatcher` agent hint.
- Implemented `ChatGptTokenStore` (`electron/chatgpt-token-store.js`) using Electron `safeStorage` to securely persist access, refresh, and ID tokens, local profile data, and session metadata, strictly excluded from cloud sync.
- Implemented `ChatGptOAuthHelper` (`electron/chatgpt-oauth-helper.js`) handling PKCE pair generation, nonce/state validation, loopback HTTP server on 127.0.0.1, token exchange, token refresh, and revocation.
- Implemented `ChatGptSessionManager` (`electron/chatgpt-session-manager.js`) managing the complete session lifecycle, automatic token refresh serialization with leeway, sanitized status for renderer, and token revocation.
- Wired main process IPC handlers (`get-chatgpt-status`, `start-chatgpt-auth`, `cancel-chatgpt-auth`, `disconnect-chatgpt`) and preload bridge without leaking credentials to the renderer.
- Expanded automated test suite with `electron/__tests__/chatgpt-auth.test.js` (100% pass, 165/165 tests).

### Open Source and Optional Project Support (October 25, 2026)
- Applied official GPLv3 (`GPL-3.0-only`) source license, package metadata and README notice. Paid GPL-compliant redistribution remains allowed; proprietary redistribution is not permitted under the chosen license.
- Replaced Settings License & Trial, statusbar license indicator and onboarding step 4 with Support the Project/Sponsor the Development. Support and Finish have equal visual prominence; checkout does not block completion or grant special app status.
- Removed trial/license managers, fingerprinting, activation/status IPC, expiry notices and hotkey/chat/audio access gates. Legacy local license/trial records are unused; no database migration or user data deletion is needed.
- Required `POLAR_CHECKOUT_URL` is validated before startup services; missing/invalid configuration logs and exits. Build embedding drops stale configuration, requires a current HTTPS URL, and ships it for installer use. Windows CI passes the corresponding secret.
- All entry points share a renderer helper, one main IPC handler and the existing system-browser adapter. No payment callbacks or reminders.
- Verified 155/155 tests and actual renderer checks in both themes at 700px/1200px, including checkout actions, optional Finish and browser errors. Detailed specification: [licensingSpec.md](licensingSpec.md).
- Earlier licensing/onboarding descriptions below are historical and superseded by this transition.

### 1. Cross-Platform Core & Automation (macOS & Windows)
- Bypassed native Windows automation compile requirements on macOS.
- Refactored `ClipboardManager` using macOS AppleScript for clipboard capture and focus simulation.
- Configured platform-dependent UI elements (system tray for Windows, standard menu/Dock behaviors for macOS).
- Resolved macOS global hotkey conflicts (normalized default global hotkey to `Control+Space` and templates to `Control+1..5`).
- Created macOS `.icns` and dynamic DMG build setup.
- Configured ad-hoc signing (osxSign) in forge.config.js to enable secure storage (safeStorage) functionality in packaged macOS builds.
- Integrated startup check and onboarding-aware redirect to macOS Accessibility System Settings to prevent global shortcut automation failures.
- Implemented platform-scoped custom Windows title bar using assets (`top_left.png`, `dash.png`, `quad.png`, `cross.png`) and dedicated IPC window control handlers, while preserving authentic native macOS window framing and traffic lights.

### 2. Vercel AI SDK Migration & Routing
- Migrated LLM API integration from direct HTTP client to Vercel AI SDK v6 (`ai`) and `@openrouter/ai-sdk-provider`.
- Supported streaming chat completions, token usage, and structured error responses.
- Implemented action-level reasoning effort parameter routing and overrides. Fixed request payload logic so the `reasoning` parameter is omitted completely when `reasoningEffort` is set to `'none'`, resolving HTTP 400 failures on Google and Gemini provider models.
- Configured dynamic provider prewarm settings, free-model health probing, and automatic failover routing.
- Resolved attachment encoding compatibility from OpenRouter-style formats to standard AI SDK CoreMessage payloads. Added both mimeType and mediaType mapping to prevent validation failures on file/PDF uploads under AI SDK v6.

### 3. Action Execution & Inputs
- Polished toolbar UI: styled the ambiguous "New Chat" plus icon button as a standard, clear pill-shaped button with a text label matching other menubar elements.
- Added template placeholders (`{{input}}` and parameters).
- Added per-template hotkey registration.
- Added screenshot capture snip overlay.
- Added unified pre-send input mode (gathering typed text + selection + attachments).
- Implemented adaptive web-search query generation and tool-calling execution.
- Added AI-callable public-page web fetch with a hidden Electron renderer, readable-content extraction, Markdown conversion, and AI SDK multi-step tool continuation.
- Exempted the hidden and interactive web-fetch BrowserWindows from the global external-navigation guard so captcha, login, and consent flows remain inside the embedded Electron browser instead of opening the OS default browser. Added User-Agent masking and support for secure child popup windows (sharing the storage partition) to enable seamless OAuth/SSO login and captcha completion.
- Added structured AI trace logging for streamed multi-step runs, including step start/finish markers, tool calls/results/errors, and a final step-chain summary for mixed web-search and web-fetch diagnostics.
- Reduced the web-fetch-related AI/request trace noise in normal runs by limiting verbose step/tool trace logging to explicit debug sessions while keeping failure warnings and errors intact.
- Refactored mixed web-search/web-fetch orchestration so a provisional first pass can expose both search planning and `fetch_web_page`, preserve direct-answer fast paths, and keep reasoning/tool activity on a dedicated transient status channel instead of folding it into assistant text.
- Marked transient OpenRouter/Vercel AI SDK stream termination failures such as `provider_unavailable` + "Stream ended before a terminal response event" as retryable on the same model once before falling through to the next candidate. The workflow now clears partial streamed output before replay so users do not see duplicated partial text after a retry.
- Added a floating toolbar in the interactive browser window with a manual "Capture Page" override button (implemented via an isolated Shadow DOM and CSP-safe inline styling to prevent React reconciliation crashes and stylesheet blocks on modern SPAs like Sentry), and relaxed the page classification heuristics (ignoring password/consent/auth keywords and lowering length limits) to support fetching private pages without getting stuck.
- Updated the model-facing `fetch_web_page` tool description to explicitly advertise embedded authentication, consent, captcha, and popup-based OAuth/SSO handling so models use the tool for gated pages on allowed public hosts instead of assuming access is impossible.
- Added local disk caching (`WebFetchCache`) for the `fetch_web_page` tool to store extracted Markdown content and metadata locally under `appData/web-fetch-cache`. SHA-256 hashes URLs for filename safety, updates file `mtime` on access for LRU ordering, and automatically evicts oldest files when cache size exceeds the limit. Configurable via `WEB_FETCH_CACHE_SIZE` environment variable (defaulting to 50 files).
- Added a dedicated YouTube transcript fetch tool (`fetch_youtube_transcript`) supporting timing-normalized Markdown subtitle extraction for both standard videos and Shorts, fully integrated with local caching and enabled by default alongside web fetch.
- Made "Chat" action special: protected it from deletion and renaming across UI modals, context menus, and `TemplateDatabase`, placed it right below any pinned action in the sidebar, and set it as default selection on startup unless another action is pinned.
- Enabled web fetch by default for all catalog templates where web search is enabled, assigned `medium` reasoning effort to Chat and research/analysis actions, and updated catalog parsing/database seeding to map `reasoningEffort`.
- Unified user-facing internet tools into a single "Web Access" toggle across the composer toolbar, action creation/edit modal, and action context chips while synchronizing both `enable_web_search` and `enable_web_fetch` internal flags and preserving detailed execution status indicators during AI execution.
- Refactored FTS5 triggers into a `BEFORE/AFTER` update pattern to prevent recursive index corruption.
- Standardized ISO UTC timestamps with `Z` suffix to avoid timezone drift across devices.
- Refactored history sidebar list retrieval to fetch lightweight metadata headers (avoiding reading large message text fields into memory) and implemented infinite scroll pagination (loading 50 chats at a time) for both main browsing and search results.
- Updated the status bar count to report the actual total number of unique conversations in the database.

### 5. Google Drive Cloud Sync (V1 & V2)
- Implemented row-level JSON snapshot sync for settings and templates (V1).
- Implemented chronological event-log sync (`applyInteractionEvents`) for interaction history (V2).
- Supported tombstone-based soft deletes (`deleted_at`, `last_modified_by`) to propagate deletion safely.
- Resolved remote sync template duplicates by using deterministic `sync_id` mapping.
- Handled sync connection revoking by clearing refresh tokens upon `invalid_grant` detection.
- Reduced routine sync engine and Google Drive provider logging in normal runs by limiting progress-level trace output to explicit debug sessions while preserving sync warnings and errors.
- Added standalone sync inspection/cleanup scripts.
- Added a dynamic Cloud Sync status chip button to the main menubar header that reflects current sync states (Sync Off, Syncing..., Synced, Sync Error) and links directly to the Cloud Sync settings section.
- Fixed trigger-based timestamp updates during sync by introducing connection-level `is_sync_active` checks in SQLite triggers, preserving original timestamps for synced templates and interactions.

### 6. Voice Input & Speech-to-Text
- Integrated OpenRouter voice transcription with the chat composer.
- Built active voice recording visualizer with a modern pulsing-red status visual indicator.
- Exposed secure ArrayBuffer transcription bridging between HTML5 MediaRecorder in renderer and API requests in Electron main.
- Expanded global settings JSON format (`default_models`, `reasoning_models`, and `task_models`) and updated `getGlobalDefaultModel` helper to dynamically resolve provider models from `reasoning_models` when reasoning is activated (`low`, `medium`, `high`), falling back to `default_models`.

### 7. Automatic Chat Title Generation & Sync
- Added automatic background title generation strictly for the built-in Chat action on turn 1 (`turn_index === 1`).
- Dynamically resolves model via `task_models.title_generation` in global settings downloaded from the settings repository.
- Keeps default title as `'Chat'` gracefully if `task_models.title_generation` is missing or if the API call fails.
- Sanitizes generated titles (3–6 words, stripping quotes, markdown formatting, and `"Title:"` prefixes).
- Updates `title` attribute for all interaction turns in SQLite (`interactions` table), preserving `template_name = 'Chat'`, refreshing FTS search indices, and setting `last_modified_by` to the local sync client ID to ensure local title modifications are exported during Google Drive cloud sync.
- Enhanced `applyInteractionEvents` to backfill missing titles across turns of the same conversation during sync event replay.
- Added fallback title resolution in `getConversationsMetadata` (`COALESCE` with earliest non-empty title) to ensure conversation titles display correctly in the history sidebar even if later turns were created prior to title sync.
- Broadcasts real-time `interaction-updated` IPC events to update both sidebar history items and active conversation headers dynamically.

### 8. Lazy Conversion of Orphaned Conversations
- Implemented automatic lazy conversion for history conversations whose original action/template was deleted.
- When opening or resuming an orphaned conversation from history, `getInteractionsByConversationId` in `database.js` detects that neither `template_id` nor `template_name` resolves to an active template.
- Converts all turns in `interactions` to `template_id = chatTemplate.id` and `template_name = 'Chat'`.
- Preserves the original action name in the `title` column if `title` was empty/NULL, ensuring the sidebar title remains intact.
- Automatically assigns `last_modified_by` and emits mutation events so Google Drive Cloud Sync replicates converted turns to other devices.
- Seamless, silent UI transition without blocking errors or toasts. Added unit test coverage (100% test pass).

### 9. Multi-Step Onboarding Wizard & Guided UI Tour
- Re-architected app onboarding from a static informational card into a 4-step interactive Setup Wizard (`src/renderer/modals/onboarding.html`, `src/renderer/modals.css`, `src/renderer/modules/main-window/main-window-event-binder.js`).
- **Step 1 (OpenRouter Baseline)**: Highlights OpenRouter connection (via OAuth or inline API Key input with live status validation) as the essential baseline setup for fast, reliable models and uninterrupted rate limits.
- **Step 2 (Google Drive Cloud Sync)**: Integrates 1-click Google Drive cloud sync setup with live connection status.
- **Step 3 (App Capabilities & Guided UI Tour)**: Showcases built-in special "Chat" action, global hotkey workflow, screenshot capture mode, Web Access capabilities, and Audio Voice input. Features a **"Start Guided UI Tour"** button that dynamically launches an 8-step interactive tour powered by `src/renderer/config/tour-steps.json` and `src/renderer/modules/main-window/ui-tour-runner.js`.
- **JSON Tour Steps Specification**: Configured via `tour-steps.json` with 8 distinct interface steps: (1) Actions Rail, (2) History & Search, (3) Model Selector, (4) Status & Hotkey Indicators, (5) Action Context Panel, (6) Chat Workspace, (7) Composer Inputs, and (8) Settings.
- **Spotlight Engine & Positioning**: Dedicated `UITourRunner` module featuring SVG/CSS transparent mask cutout rendering (eliminating double blackout), `position: fixed` viewport positioning engine with automatic edge flipping, pre-step hooks (`switch-tab-history`, `switch-tab-tools`), auto-scrolling (`scrollIntoView`), and full test coverage (`electron/__tests__/ui-tour.test.js`, 100% pass, 140/140 tests).
- **Step 4 (Trial & Licensing)**: Placed at the end of onboarding after full feature guide. Displays 14-day trial status countdown badge (`X days remaining`), subscription/lifetime licensing details, direct "Get License" link (Polar checkout), and inline license key activation.
- **Settings Integration**: Added a **"Revisit Onboarding Setup & UI Tour"** button under Startup settings (`src/renderer/modals/settings-modal.html`, `settings-modal.js`, `dom.js`) allowing users to re-run the wizard or UI tour anytime.

### 10. UI Redesign Migration - Phase 1 (Tokens & Themes), Phase 2 (Unified Sidebar), & Phase 3 (Floating Controls, Empty State & SVG Icons)
- **Phase 1: Design Tokens & Palette Modernization** (`src/renderer/styles.css`, `src/renderer/modals.css`):
  - Updated theme tokens according to the Figma design source of truth (`PrCatcher_Preview`).
  - Switched primary accent color from blue to vibrant warm orange (`#ff822e`).
  - Updated Day (Light) and Night (Dark) palette surface tokens (`#292e42` / `#ffffff`), backgrounds (`#232738` / `#f5f6fa`), borders, and soft active fills.
  - Aligned modal action buttons with the orange accent tokens and clear contrast states.
- **Phase 2: Unified Sidebar Navigation** (`src/renderer/index.html`, `src/renderer/styles.css`, `dom.js`, `main-window-*.js`, `ui-mode-controller.js`):
  - Consolidated separate Actions and History tabs into a single unified vertical scroll container (`#sidebarScrollArea`).
  - Added dedicated uppercase section headers with SVG icons: `ACTIONS` (`actions.svg`) and `CHATS` (`chats.svg`, `search.svg`, `search_off.svg`).
  - Added top `[ New Action ]` and `[ Library ]` quick-access tabs wired to template creation and catalog modals, plus top toggle `<` / `>`.
  - Implemented strictly on-hover row tools for actions: Edit, New Chat, Pin/Star, and Delete (with shortcut keys displayed when not hovered). Maintained built-in "Chat" action protection by suppressing its delete button.
  - Refined typography weights: Action item labels are semi-bold (`font-weight: 600`), while chat history titles are regular (`font-weight: 400`).
  - Replaced redundant menubar "New Chat" button with the active chat name display and orange bracket SVG icon (`ic_action_title.svg`).
  - Prevented sidebar horizontal scrollbar with `overflow-x: hidden` and text truncation with ellipsis (`...`).
  - Redesigned delete button into a discrete 6x6 SVG icon (`ic_small-close.svg`) pinned to the bottom-right corner of both action items (on hover) and chat history cards.
  - Fixed pagination behavior so "less..." is strictly hidden when compact and only appears after expanding, while "more..." disappears once the full list is loaded.
  - Implemented inline history search header swap: clicking the search icon swaps the `CHATS` header with an inline search box, complete with clear/close button and Escape-key dismiss.
  - Implemented dual inline pagination controls (`more... • less...`) with state-tracked limits (7 actions, 10 chats) allowing users to expand and collapse list views.
  - Implemented 44px slim rail collapsed state: hides inner action tabs and lists while keeping the top expand toggle (`>`) and bottom Settings gear button accessible.
  - Removed duplicate subheader bar with chips ("Chat", "Screenshot", "Web access", shortcut) and placed centered chevron toggle arrow (`ic_arrow_info-pnl_open.svg`) directly below menubar to expand/collapse prompt preview card (`App_Wind_2.png` and `App_Wind_3.png`).
  - Implemented new two-arc split circle Theme Switcher icon (`ic_theme-chng.svg` / `ic_thema_chng.svg`) styled with `--theme-icon-left` and `--theme-icon-right` CSS tokens.
  - Replaced text `<` / `>` sidebar collapse/expand toggle with exact SVG icon (`ic_arrow_left-pnl_close.svg`), rotating 180° via CSS when collapsed.
  - Aligned prompt preview background (`--prompt-preview-bg`: `#D4DCED` light / `#51587A` dark) and chat area background (`--bg`: `#F7F8F9` light / `#2F334B` dark) with design specifications.
  - Reordered and restyled top-right menubar elements (`[Global Hotkey]`, `[Model Selector]`, `[License]`, `[Sync]`, `[Connection]`, `[Theme Switcher]`): integrated exact orange shortcut SVG icon (`ic_glbl-hotkey.svg`), unified 28px height with 999px pill border radii, clean borders and text matching `App_Wind_1.png`.
  - Preserved full backward compatibility with `UITourRunner` selectors and IPC lifecycle; verified 100% pass on test suite (140/140 unit tests) and 0 ESLint errors.
- **Phase 3: Header Workspace Controls, Empty State, SVG Icons & Compact Mode Refinements** (`src/renderer/index.html`, `src/renderer/styles.css`, `main-window-renderer.js`, `main-window-controller.js`, `main-window-event-binder.js`, `ui-mode-controller.js`):
  - Relocated `#floatingNewChatBtn` and `#floatingActionParamsBtn` directly to the left of `#activeChatTitle` in the header bar, completely replacing the obsolete dashed corner-bracket icon (`#activeChatIcon`).
  - Styled header action tools with clean, transparent, borderless icon buttons without circular backgrounds, featuring subtle scale and accent hover states.
  - Centered chat message stream (`#chatMessages`) and prompt composer (`.panel-composer`) with `max-width: 760px` and `margin: 0 auto`, creating symmetrical margins without obstructions.
  - Re-anchored `#paramsPopover` directly beneath `#floatingActionParamsBtn` in the header as a clean dropdown card.
  - Removed obsolete `#reviewModeToggleBtn` ("Expand/Compact") in favor of standard window sizing and native titlebar window controls.
  - Relocated system status indicators (`#licenseStatusPill`, `#syncStatusPill`, `#connectStatusPill`) permanently to `.statusbar-right`, freeing header width and preventing header title truncation on compact windows.
  - Configured intelligent control states: `#floatingNewChatBtn` dims when already in a fresh empty conversation; `#floatingActionParamsBtn` disables when the active action has no prompt parameters.
  - Redesigned `#paramsPopover` into a flyout card with custom dropdowns styled after `Quick Access-3.png` (`.param-dropdown-wrap`, `.param-dropdown-pill` with rotating `ic_arrow_list-open.svg` chevron, and `.param-dropdown-menu` with `.param-dropdown-item` options).
  - Replaced empty state lightning emoji (`&#x26A1;`) with the design Rocket SVG (`ic_rocket.svg`), supporting theme-adaptive `--rocket-body` fill (`#2F334B` light / `#6B78C7` dark) and vibrant orange accent circle (`#FF822E`).
  - Replaced status bar emojis with authentic design preview SVGs: `ic_action-count.svg` for actions count and `ic_chat-count.svg` for chats count.
  - Replaced chat message toolbar emojis with authentic design SVGs: `ic_chat-edit.svg` for edit mode, `ic_check.svg` for read mode / done, and `ic_chat-copy.svg` for copy.
  - **Phase 4: Composer & Reasoning Popover Redesign** (`src/renderer/index.html`, `src/renderer/styles.css`, `main-window-renderer.js`, `main-window-controller.js`, `main-window-event-binder.js`, `main-window-state.js`):
  - Encapsulated composer card (`#composerCard` inside `.panel-composer`) with surface background, subtle border, shadow, and warm orange focus highlight matching Figma design.
  - Positioned attachment list chips (`#detailAttachmentList`) directly inside the card above textarea input.
  - Structured input row with auto-resizing textarea (`#detailComposerInput`) and right-aligned inline actions: Voice mic button (`#detailMicBtn` with design SVG and pulsing red visualizer) and Send/Stop button (`#detailSendBtn` with design SVGs).
  - Modernized bottom toolbar with direct File Attach (`#detailAddAttachmentBtn`), direct Screenshot capture (`#screenshotBtn`), Web Access toggle (`#webAccessToggleBtn`), Reasoning Effort pill (`#reasoningEffortPillBtn`), and Review Replace button (`#reviewReplaceBtn`).
  - Implemented 4-step discrete Reasoning Effort slider popover (`#reasoningEffortPopover`): `None (Off) • Low • Medium • High` with pointer drag-and-snap interaction that remains open on release (closing only on outside click/escape), highlighting solely the level text label in orange when active, and updating `chatReasoningEffort` for subsequent messages without rerunning active prompts.
  - Restored full 4-layer structure for Reasoning Brain SVG in `#reasoningEffortPillBtn` and `#reasoningThumb` (Layer 0: circular background `--reasoning-icon-bg`, Layer 1: dark silhouette `--reasoning-icon-brain`, Layer 2: bold white brain body fill `fill="white"`, Layer 3: ring border `--reasoning-icon-ring`), eliminating the monotone wireframe bug and restoring the authentic white brain on blue-grayish background matching `ic_reasoning.svg`.
  - Fixed reasoning level drag to "Off" across all actions by normalizing "Off" as `'none'` in `chatReasoningEffort`, preventing nullish fallback snapping back to action defaults.
  - Aligned Reasoning Effort popover model label with formatted human-readable names (`resolveModelLabel`), added an inline model/provider dropdown menu within the popover subtitle allowing seamless model switching, and synchronized selection with the menubar selector.
  - Replaced legacy hourglass emoji (`&#8987;`) during voice transcription processing with the Figma thinking SVG icon (`ic_send-m_thinking.svg`) featuring a rotating ring and orange center dot.
  - Aligned screenshot snip overlay buttons (`#confirmBtn` in warm orange `#ff822e` and `#cancelBtn` in sleek slate) with the Phase 1 design tokens.
  - Verified 100% automated test pass (140/140 unit tests) and 0 ESLint errors.

### 11. UI Redesign Migration - Phase 5 (Modals, Quick Access Command Palette & Onboarding UI Tour)
- **Part 1: Core Modals & Command Palette**:
  - **Add / Edit Action Modal** (`src/renderer/modals/template-modal.html`, `src/renderer/modules/modals/template-modal.js`, `src/renderer/modules/dom.js`, `src/renderer/modals.css`):
    - Aligned with `Add_Action_Default.png` and `Add_Action_Custom.png`.
    - Features uppercase `ADD ACTION` / `EDIT ACTION` header with orange action icon, 5 cleanly divided sections with warm orange section titles (`#ff822e`), full-width input fields and textarea, bracket shortcut recorder box (`[ Not Set ]`), hidden recorder input (`.visually-hidden`), custom checkmark checkboxes (`#FFE6D5` Day / `#202434` Night with `#ff822e` border and checkmark), custom dropdown chevron, and dynamic right-aligned submit button (`#templateSubmitBtn`).
  - **Action Library Modal** (`src/renderer/modals/catalog-modal.html`, `src/renderer/modules/modals/catalog-modal.js`, `src/renderer/modals.css`):
    - Aligned with `Library_D.png` and `Library_D (1).png`.
    - Features library SVG icon, uppercase `LIBRARY` header, search input + category dropdown pill, clean card list layout with category headers, dividers between groups, right-aligned orange `Installed` labels, and border-accented `Install` buttons.
  - **Quick Access Command Palette** (`src/renderer/template-selector.html`, `src/renderer/template-selector.js`, `src/renderer/template-selector.css`):
    - Overhauled from horizontal carousel to vertical command palette matching `Quick Access-1..3.png`.
    - Features top keyboard hint bar (`⇅ Navigate • Enter Run • Esc Close`), search bar with provider dropdown, Up/Down arrow navigation, Enter for immediate execution with active parameters, star toggling, inline prompt generation (`Run prompt: "[query]"`), and inline parameter dropdowns matching `Quick Access-3.png`.
  - **Settings Modal** (`src/renderer/modals/settings-modal.html`, `src/renderer/modules/modals/settings-modal.js`):
    - Aligned with `Settings_All_Section.png` and `All_Settings.png`.
    - Replaced tab switching with continuous single vertical scroll container on the right and 8-item sidebar navigation on the left (`Shortcut`, `Startup`, `Theme`, `Provider Models`, `OpenRouter`, `Cloud Sync`, `License & Trial`, `History Cleanup`) with scroll-spy synchronization.
    - Completely removed obsolete `LLM Parameters` and `Import/Export` sections.
    - Added OpenRouter OAuth login with clean manual API key input fallback.
    - Added custom checkbox for startup launch at login and retained `✨ Revisit Onboarding Setup & UI Tour`.
    - Implemented segmented theme switcher (`Light | Dark`), provider model dropdown cards matching `Model_Provider_List-opened.png`, and bulk history cleanup with presets and custom date pickers.
- **Part 2: Onboarding Setup Wizard & Guided UI Tour**:
  - **Onboarding Setup Wizard** (`src/renderer/modals/onboarding.html`, `src/renderer/modals.css`):
    - Redesigned 4-step wizard matching `Step-1.png` through `Step-4_Def.png` with `PromptCatcher • Getting Started` brand header, 4-step bracket progress bar (`[1] OpenRouter ─── [2] Cloud Sync ─── [3] App Guide ─── [4] Trial & License`), inner card surface, authentic orange SVGs for 5 core capabilities, and clean text navigation (`‹ Back`, `Next ›`).
  - **Guided UI Tour** (`src/renderer/config/tour-steps.json`, `src/renderer/modules/main-window/ui-tour-runner.js`, `src/renderer/modals.css`):
    - Aligned 8 tour steps with `Guide_Description-Step-1.png` through `Step-8.png`.
    - Redesigned popover card with 20px warm orange titles (`#ff822e`), step SVGs, 2px vertical orange accent bar, multi-paragraph formatted descriptions, step counter (`1 of 8`), and navigation controls (`‹ Back`, `Next ›`, `Done`).
- **Zero Impact on Main Workspace**:
  - `src/renderer/index.html` and main-window controllers were strictly preserved and untouched.
- **Verification**:
  - 100% automated test pass (140/140 unit tests) and 0 ESLint errors across all modified files.



### Phase 5 Follow-up (October 25, 2026)

- Shortcut labels: applied shared platform-aware formatting to Quick Access, Settings, Add/Edit Action and revisited onboarding, including live recording and reset. macOS distinguishes Command and Control and preserves the existing Control+Space default normalization. Raw accelerators stay separate from displayed labels. Verified 148/148 tests and actual modal/Quick Access renderer checks under simulated Windows/macOS platforms.
- Quick Access interaction follow-up: show parameter controls on hover and keyboard focus, activate their owning row on edit, return keyboard focus to action navigation after selection, and use shared sidebar ordering instead of alphabetical sorting. Verified real hover/key events and mouse selection in isolated offscreen Electron using `scripts/verify-quick-access.js`, including search and unpin ordering. Full regression suite remains 144/144 passing; targeted ESLint and diff whitespace checks passed.
- Phase 5 follow-up: replaced native Quick Access parameter selects with custom menus using shared `parameter-dropdown.css`; isolated menu keyboard events from action execution and preserved independently changed parameter values. Corrected obsolete tour selectors, revealed collapsed panels, restored panel states on exit, tracked viewport/scroll/transition geometry, and aligned card tokens, icons and footer with the design preview. Verified 144/144 automated tests, clean targeted ESLint, and offscreen Electron checks for all eight steps in both themes, resize alignment and menu interactions. See [rendererInterface.md](rendererInterface.md).

## Known Gaps

- Automated test coverage is still partial for complex multi-mode workflows.
- Sync requires a developer-configured Google OAuth client id; no embedded public fallback credential.
- Full `npm run test` execution can still be environment-sensitive because Electron-backed suites require the Electron runtime and Windows may emit benign registration access log lines.

## Next Steps
1. Expand regression coverage around real-world extraction edge cases for long JS-rendered articles and aggressive boilerplate layouts.
2. Continue broad workflow regression coverage for first-turn seed, parameter overrides, and inline chat history resumes.
