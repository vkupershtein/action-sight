# Active Context: PromptCatcher

## Current Focus
- Phase 1, Phase 2, & Phase 3 UI Migration: unified single-scroll sidebar (`ACTIONS` and `CHATS`), modern CSS design tokens matching Figma design, floating workspace controls (New Chat and Action Parameters), theme-adaptive Rocket SVG empty state, statusbar & message toolbar design SVG icons, and action parameter flyout popover.
- Special "Chat" action protection, fixed sidebar list ordering, and default startup selection.
- Auto-escalating web fetch flow with interactive Electron fallback browser when captchas, consent forms, login panels, or low content are encountered.
- Dedicated YouTube transcript fetch tool (`fetch_youtube_transcript`) automatically enabled whenever Web Fetch is activated.
- Keeping captcha/login/consent escalation inside embedded Electron windows by exempting web-fetch BrowserWindows from the app-wide external navigation guard.
- Expanding web fetch capabilities to automatically detect and extract PDF and image file URLs using OpenRouter multimodal vision.
- Verifying packaged macOS application functionality, including Keychain secure storage permissions and Accessibility assistive automation permissions.

**Last Updated**: October 22, 2026

## Active Task
- [x] Phase 1: CSS Design Tokens & Theme Palettes (`src/renderer/styles.css`, `src/renderer/modals.css`). Migrated primary accent to warm orange (`#ff822e`), updated day/night surface palettes matching Figma specifications, and updated primary modal button states.
- [x] Phase 2: Unified Sidebar Navigation (`src/renderer/index.html`, `src/renderer/styles.css`, `src/renderer/modules/dom.js`, `main-window-state.js`, `main-window-renderer.js`, `main-window-controller.js`, `main-window-event-binder.js`, `ui-mode-controller.js`).
  - Consolidated actions and chats into a single unified scroll container (`#sidebarScrollArea`).
  - Added top `[ New Action ]` and `[ Library ]` tabs and rail toggle button (`<` / `>`).
  - Added strictly on-hover action tools (Edit, New Chat, Pin/Star, Delete) with shortcut label display when unhovered.
  - Implemented inline chat history search header swap with close button and Escape key dismiss.
  - Fixed history section visibility by removing panel hiding in `UiModeController.setSidebarTab`, allowing both `ACTIONS` and `CHATS` sections to display concurrently in the unified scroll container.
  - Centered top tabs (`[ New Action ]` and `[ Library ]`) and bottom `Settings` button horizontally across the sidebar to match Figma design.
  - Refined action item font-weight to semi-bold (600) and chat history title font-weight to regular (400).
  - Replaced toolbar "New Chat" button with active chat/action name and orange bracket SVG icon in the menubar header.
  - Prevented horizontal scrollbar in sidebar using `overflow-x: hidden` and text ellipsis truncation on all items.
  - Positioned small 6x6 close SVG delete icon in the bottom-right corner for both action items (on hover) and chat history cards.
  - Fixed pagination visibility so "less..." appears only when expanded, and "more..." disappears once the full list is loaded.
  - Removed duplicate subheader bar with chips ("Chat", "Screenshot", "Web access", shortcut) and placed centered chevron toggle arrow (`ic_arrow_info-pnl_open.svg`) directly below menubar to expand/collapse prompt preview card (`App_Wind_2.png` and `App_Wind_3.png`).
  - Implemented new two-arc split circle Theme Switcher icon (`ic_theme-chng.svg` / `ic_thema_chng.svg`) styled with `--theme-icon-left` and `--theme-icon-right` tokens.
  - Replaced text `<` / `>` sidebar collapse/expand toggle with exact SVG icon (`ic_arrow_left-pnl_close.svg`), rotating 180° via CSS when collapsed.
  - Aligned prompt preview background (`--prompt-preview-bg`: `#D4DCED` light / `#51587A` dark) and chat area background (`--bg`: `#F7F8F9` light / `#2F334B` dark) with design specifications.
  - Reordered and restyled top-right menubar elements (`[Global Hotkey]`, `[Model Selector]`, `[License]`, `[Sync]`, `[Connection]`, `[Theme Switcher]`): integrated exact orange shortcut SVG icon (`ic_glbl-hotkey.svg`), unified 28px height with 999px pill border radii, clean borders and text matching `App_Wind_1.png`.
  - Verified 100% test pass (140/140 unit tests) and 0 ESLint errors.
- [x] Phase 3: Floating Workspace Controls, Empty State & Preview SVG Icons (`src/renderer/index.html`, `src/renderer/styles.css`, `main-window-renderer.js`, `main-window-controller.js`, `main-window-event-binder.js`).
  - Added floating workspace controls on right edge: `#floatingNewChatBtn` and `#floatingActionParamsBtn` positioned on `.panel` so they remain fixed vertically during chat scrolling and float over the right side of the workspace.
  - Centered chat message stream (`#chatMessages`) and prompt composer (`.panel-composer`) with `max-width: 760px` and `margin: 0 auto`, creating symmetrical generous left and right margins matching Figma design (`App_Wind_Chat.png`).
  - Positioned floating workspace controls (`right: 48px`, vertically centered) safely in the right margin so they never collide with or overlap chat messages.
  - Configured intelligent button state: `#floatingNewChatBtn` dims when already in fresh empty conversation; `#floatingActionParamsBtn` disables when the active action has no prompt parameters.
  - Re-architected `#paramsPopover` as a flyout anchored directly to the left of `#floatingActionParamsBtn` with pills and quick-access dropdown styles matching `Quick Access-3.png` (`.param-dropdown-wrap`, `.param-dropdown-pill` with `ic_arrow_list-open.svg` chevron, and `.param-dropdown-menu` with `.param-dropdown-item` options). Strictly renders action prompt parameters (model and reasoning rows removed in preparation for composer Phase 4).
  - Replaced lightning bolt emoji in `#emptyState` with the design Rocket SVG (`ic_rocket.svg`) supporting theme-adaptive `--rocket-body` fill (`#2F334B` light / `#6B78C7` dark) and orange accent circle (`#FF822E`).
  - Replaced statusbar emojis with exact design SVGs: `ic_action-count.svg` for actions count and `ic_chat-count.svg` for chats count.
  - Replaced chat message toolbar emojis with exact design SVGs: `ic_chat-edit.svg` for edit mode, `ic_check.svg` for read mode / done, and `ic_chat-copy.svg` for copy.
  - Removed obsolete `#paramsBtn` from composer toolbar.
  - Verified 100% test pass (140/140 unit tests) and 0 ESLint errors.
- [x] Integrate OpenRouter Whisper voice transcription input into the chat composer toolbar.
- [x] Expand global settings JSON schema (`default_models` and `task_models`).
- [x] Support `reasoning_models` dynamic model selection in `global-settings.json` when reasoning effort is activated (`low`, `medium`, `high`), falling back to `default_models`.
- [x] Make audio transcription model configurable via `task_models.audio_transcription` in global settings.
- [x] Implement automatic background chat title generation for Chat action turn 1 using `task_models.title_generation`.
- [x] Separate generated conversation titles into dedicated `title` column on `interactions` table, preserving `template_name` as `'Chat'` to fix tool/capability loading and cloud sync.
- [x] Omit `reasoning` request parameter when `reasoningEffort` is `'none'` to prevent API request failures on Gemini and Google provider models.
- [x] Fix cross-device chat title synchronization by setting `last_modified_by` on local interaction updates, backfilling titles across turns during sync event replay, and adding fallback title resolution in conversation metadata queries.
- [x] Add package module manifest for renderer ES modules (`src/renderer/package.json`) and run full test suite (100% pass, 135/135 tests).
- [x] Designed Polar.sh Merchant of Record licensing architecture & implementation roadmap (`memory-bank/licensingSpec.md`).
- [x] Implemented Polar.sh licensing & local 14-day trial subsystem (`electron/license-config.js`, `electron/machine-id.js`, `electron/trial-manager.js`, `electron/license-manager.js`, settings UI, 100% test pass).
- [x] Unified "Web Access" tool in UI: Consolidated separate "Web Search" and "Web Fetch" controls into a single "Web Access" toggle across composer toolbar, action creation/edit modal, and action context chips. Internal flags (`enable_web_search` and `enable_web_fetch`) are synchronized simultaneously while preserving internal tool execution separation.
- [x] Reset application public versioning to 1.0.1 across package.json, package-lock.json, and memory-bank documentation to align frontend UI display, OS installer metadata, Polar licensing checks, and auto-updater.
- [x] Transitioned monetization model from major-version perpetual upgrade pricing to Subscription (Annual/Monthly) & Lifetime Perpetual licensing with Polar.sh API validation, background expiration checks, and offline grace periods (`electron/license-config.js`, `electron/license-manager.js`, settings UI, 100% test pass).
- [x] Implemented lazy conversion of orphaned conversation turns (started with deleted actions) to the built-in "Chat" action upon opening from history, preserving original action names in the `title` column when empty and emitting mutation events for Google Drive cloud sync.
- [x] Implemented platform-scoped custom Windows titlebar featuring new icons (`dash.png`, `quad.png`, `cross.png`, and `top_left.png`) with custom IPC window control handlers (`window-minimize`, `window-maximize`, `window-close`), while preserving native macOS title bar framing and traffic light controls (`electron/main.js`, `electron/preload.js`, `src/renderer/index.html`, `src/renderer/styles.css`, `main-window-controller.js`, 100% test pass).
- [x] Re-architected onboarding into a 4-step Setup Wizard & Guided UI Tour (`src/renderer/modals/onboarding.html`, `src/renderer/modals.css`, `src/renderer/modules/main-window/main-window-event-binder.js`, `src/renderer/modules/modals/settings-modal.js`, `dom.js`).
- [x] Redesigned Guided Interface Tour into a JSON-configured 8-step walkthrough (`src/renderer/config/tour-steps.json`, `src/renderer/modules/main-window/ui-tour-runner.js`, `src/renderer/modals.css`, `electron/__tests__/ui-tour.test.js`). Created dedicated `UITourRunner` module with SVG/CSS transparent mask cutout rendering (resolving interface blackout), `position: fixed` viewport positioning engine with edge auto-flipping, pre-step hooks (`switch-tab-history`, `switch-tab-tools`), auto-scrolling (`scrollIntoView`), and 100% unit test pass (140/140 tests).


## Current Product State
- **Stable Core**: Fully cross-platform on Windows and macOS. Direct streaming via OpenRouter and Vercel AI SDK.
- **Unified Web Access Tool**: Consolidated user-facing tool for internet access ("Web Access") in composer toolbar, action creation/edit modal, and catalog context chips that simultaneously enables/disables both web search and page fetching while preserving internal tool execution separation and database backward compatibility.
- **Automatic Chat Title Generation**: Background AI title generation for Chat action on turn 1 using `task_models.title_generation` from global settings with dedicated `title` attribute storage, preserving `template_name = 'Chat'` for capability loading and fallback UI rendering.
- **Voice Input Subsystem**: Integration of OpenRouter voice transcription with native pulsing-red recording visualizer and inline text insertion. Dynamic task model resolution via global settings (`task_models.audio_transcription`).
- **Unified Review Workspace**: Single-window chat/review surface with support for attachments, reasoning efforts, pre-send inputs, screenshot mode, web search, and safe web-page fetch (supporting HTML pages, PDFs, and images via OpenRouter vision) with embedded auth/consent fallback on allowed public hosts.
- **YouTube Transcript Tool**: Model-facing `fetch_youtube_transcript` tool to download timing-normalized, clean Markdown transcripts for normal videos and Shorts.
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
