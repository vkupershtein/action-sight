# Active Context: PromptCatcher

## Current Focus
- ChatGPT attachment follow-up: fixed screenshot misclassification caused by reading legacy `mimeType` instead of installed SDK `mediaType`. Images now map to inline `input_image`; PDF/file inputs omit invalid `mime_type` and use filename plus a MIME-bearing data URI. Real shared-AI-client regressions reproduce the exact reported field error and verify byte preservation in streaming and auxiliary generation. Live screenshot retry remains a user check.
- ChatGPT Web Access follow-up: replaced rejected `web_search_preview` with documented `web_search`. Local function tools now use the required `promptcatcher` namespace, installed SDK `inputSchema`/typed-result mappings, stringified call arguments, stable call IDs and deduplicated completion events. SDK tests cover native search through both generation paths plus a full search/local-fetch/result-continuation/citation cycle. Live search remains a user retry check.
- ChatGPT inference follow-up: a live request reached Responses but failed with `Unsupported parameter: temperature`. Removed `temperature` and `max_output_tokens` from the ChatGPT provider's explicit request body; optional SDK controls produce V3 warnings in both streaming and collected generation. Regression tests emulate the route's full forbidden-field checklist and exercise the real shared AI-client path. This is separate from completed-inference verification, which still requires a live retry.
- ChatGPT OAuth flow correction: implemented callback-issued client ID retention/exchange, verified RS256 identity, protected per-account state, reconnect/add-account controls, accurate grant/error/pending status, serialized token rotation, cancellation/timeout protection and discovered session revocation. Also corrected renderer model `slug` mapping and request-owned media credentials. See [chatgptAuthentication.md](chatgptAuthentication.md) for boundaries, migration and verification. Live public discovery matches the adapter; real subscriber browser sign-in/inference and packaged macOS remain unverified. Earlier completion claims describe mocked coverage, not confirmed service compatibility.
- ChatGPT Plan Integration: Implementing native ChatGPT subscriber account integration through Vercel AI SDK and OpenAI Responses API per `chatgpt_integration_spec.md`. Completed Phase 0 (Capability & contract harness), Phase 1 (Authentication & token store), Phase 2 (Custom Vercel AI SDK v6 LanguageModelV3 provider for Responses API, model discovery catalog, routing isolation, and streaming text/tool completion), Phase 3 (Tool bridging, native search & citations formatting, media extraction routing, and title generation fallback), and Phase 4 (Settings UI, grouped model selector, Onboarding dual AI connection cards, and voice input guidance). Full test suite expanded to 180/180 passing tests.
- Assistant message support follow-up: each assistant toolbar now includes a subtle right-aligned Support the Project action, revealed with the existing toolbar on message hover (and keyboard focus). Copy/edit/time remain left-aligned; user/status messages have no support action. It reuses shared checkout handling. Real hover, alignment and copy/edit/checkout checks pass in both themes and widths.
- Onboarding support follow-up: Sponsor the Development is now a visible underlined checkout anchor with an external-link arrow and Polar explanation. A read-only preload call supplies its configured href; clicks retain shared main-process browser opening. Actual renderer checks verify the anchor and visibility in both themes and widths.
- Completed open-source/support transition: GPLv3 (`GPL-3.0-only`), optional Polar support from Settings/status bar/onboarding, full removal of access gates, trial/license managers, activation IPC and hardware fingerprinting. See [licensingSpec.md](licensingSpec.md).
- `POLAR_CHECKOUT_URL` is required. Missing/invalid runtime configuration aborts before services/windows with an explicit error log. Builds embed only the current support URL and fail if it is absent; they do not keep a stale generated URL.
- Verified 155/155 tests and isolated production support renderer checks in both themes at 700px/1200px. Legacy trial/license database values are inert and no user data is deleted.
- Phase 5 interface corrections: shared custom Quick Access dropdowns and design-aligned guided tour cards with highlights that track current layout geometry. See [rendererInterface.md](rendererInterface.md).
- Quick Access follow-up: parameters appear on hover, editing activates the owning action and returns focus to action navigation, and action order matches the sidebar through its shared ordering helper. Standalone offscreen regression coverage lives in `scripts/verify-quick-access.js`.
- Shortcut display follow-up: Quick Access, Settings and Add/Edit Action use the shared platform-aware formatter; Windows shows Ctrl and macOS distinguishes Cmd from Control while preserving the app's Control+Space default and raw accelerators. Verified 148/148 tests plus isolated renderer checks.
- Phase 1, Phase 2, & Phase 3 UI Migration: unified single-scroll sidebar (`ACTIONS` and `CHATS`), modern CSS design tokens matching Figma design, floating workspace controls (New Chat and Action Parameters), theme-adaptive Rocket SVG empty state, statusbar & message toolbar design SVG icons, and action parameter flyout popover.
- Special "Chat" action protection, fixed sidebar list ordering, and default startup selection.
- Auto-escalating web fetch flow with interactive Electron fallback browser when captchas, consent forms, login panels, or low content are encountered.
- Dedicated YouTube transcript fetch tool (`fetch_youtube_transcript`) automatically enabled whenever Web Fetch is activated.
- Keeping captcha/login/consent escalation inside embedded Electron windows by exempting web-fetch BrowserWindows from the app-wide external navigation guard.
- Expanding web fetch capabilities to automatically detect and extract PDF and image file URLs using OpenRouter multimodal vision.
- Verifying packaged macOS application functionality, including Keychain secure storage permissions and Accessibility assistive automation permissions.

**Last Updated**: October 25, 2026

## Active Task
- [x] Replace paid access with optional project support, retain `POLAR_CHECKOUT_URL`, and apply GPLv3. Earlier trial/license milestones below are historical and superseded by [licensingSpec.md](licensingSpec.md).
- [x] Phase 1: CSS Design Tokens & Theme Palettes (`src/renderer/styles.css`, `src/renderer/modals.css`).
- [x] Phase 2: Unified Sidebar Navigation (`src/renderer/index.html`, `src/renderer/styles.css`, `dom.js`, `main-window-*.js`).
- [x] Phase 3: Header Workspace Controls, Empty State, SVG Icons & Compact Mode Refinements (`src/renderer/index.html`, `styles.css`).
- [x] Phase 4: Composer & Reasoning Popover Redesign (`src/renderer/index.html`, `styles.css`, `main-window-*.js`).
- [x] Phase 5: Modals, Quick Access & Onboarding Tour Redesign (`src/renderer/modals/*`, `src/renderer/modules/modals/*`, `src/renderer/template-selector.*`, `src/renderer/modals.css`, `src/renderer/config/tour-steps.json`, `src/renderer/modules/main-window/ui-tour-runner.js`):
  - Part 1 (Core Modals):
    - Redesigned **Add / Edit Action Modal** (`template-modal.html`, `template-modal.js`, `dom.js`, `modals.css`) matching `Add_Action_Default.png` and `Add_Action_Custom.png` with authentic SVG header, 5 clean sections with dividers, full-width inputs and textarea, `.visually-hidden` hotkey input, bracket shortcut recorder box with `[ Not Set ]`, custom checkmark checkboxes (`#FFE6D5` Day / `#202434` Night with `#FF822E` borders and checkmark), custom dropdown chevron, and dynamic right-aligned submit button state.
    - Redesigned **Action Library Modal** (`catalog-modal.html`, `catalog-modal.js`, `modals.css`) matching `Library_D.png` and `Library_D (1).png` with library SVG icon, uppercase `LIBRARY`, search input + category dropdown pill, clean card list layout with category section titles, divider rules, right-aligned orange `Installed` labels, and outline `Install` action buttons.
    - Overhauled **Quick Access Modal** (`template-selector.html`, `template-selector.js`, `template-selector.css`) from carousel to vertical command palette matching `Quick Access-1..3.png` with header hint bar (`⇅ Navigate • Enter Run • Esc Close`), search bar with provider dropdown, Up/Down keyboard navigation, instant Enter execution, star toggling, and inline parameter dropdowns.
    - Redesigned **Settings Modal** (`settings-modal.html`, `settings-modal.js`) matching `Settings_All_Section.png` and `All_Settings.png`: 8 left nav items (`Shortcut`, `Startup`, `Theme`, `Provider Models`, `OpenRouter`, `Cloud Sync`, `License & Trial`, `History Cleanup`), dropped obsolete `LLM Parameters` and `Import/Export` sections, continuous scroll container with scroll-spy, OpenRouter OAuth + manual API key fallback, custom checkbox for launch at login, segmented theme switch (`Light | Dark`), and history cleanup presets.
  - Part 2 (Onboarding & Guided UI Tour):
    - Redesigned **Onboarding Setup Wizard** (`onboarding.html`, `modals.css`) matching `Step-1.png` through `Step-4_Def.png` with `PromptCatcher • Getting Started` header, 4-step bracket progress bar (`[1] OpenRouter ─── [2] Cloud Sync ─── [3] App Guide ─── [4] Trial & License`), inner card layout, authentic orange SVGs for 5 core capabilities, and clean navigation.
    - Updated **JSON Tour Steps** (`src/renderer/config/tour-steps.json`) and **Guided UI Tour Runner** (`ui-tour-runner.js`, `modals.css`) to match `Guide_Description-Step-1.png` through `Step-8.png` with orange title (`color: #FF822E; font-size: 20px`), step icons, vertical orange accent bar (`width: 2px`), step counter (`1 of 8`), and navigation controls (`‹ Back`, `Next ›`, `Done`).
  - Strict preservation of the main window (`src/renderer/index.html` and main-window controllers untouched).
  - Verified 100% test pass (140/140 unit tests) and 0 ESLint errors.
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
- [x] Phase 3: Header Workspace Controls, Empty State, SVG Icons & Compact Mode Refinements (`src/renderer/index.html`, `src/renderer/styles.css`, `main-window-renderer.js`, `main-window-controller.js`, `main-window-event-binder.js`, `ui-mode-controller.js`).
  - Relocated `#floatingNewChatBtn` and `#floatingActionParamsBtn` directly to the left of `#activeChatTitle` in the header bar, completely replacing the obsolete dashed corner-bracket icon (`#activeChatIcon`).
  - Styled header action tools with clean, transparent, borderless icon buttons without circular backgrounds, featuring subtle scale and accent hover states.
  - Centered chat message stream (`#chatMessages`) and prompt composer (`.panel-composer`) with `max-width: 760px` and `margin: 0 auto`, creating symmetrical margins without obstructions.
  - Re-anchored `#paramsPopover` directly beneath `#floatingActionParamsBtn` in the header as a clean dropdown card.
  - Removed obsolete `#reviewModeToggleBtn` ("Expand/Compact") in favor of standard window sizing and native titlebar window controls.
  - Relocated system status indicators (`#licenseStatusPill`, `#syncStatusPill`, `#connectStatusPill`) permanently to `.statusbar-right`, freeing header width and preventing header title truncation on compact windows.
  - Configured intelligent button state: `#floatingNewChatBtn` dims when already in fresh empty conversation; `#floatingActionParamsBtn` disables when the active action has no prompt parameters.
  - Replaced lightning bolt emoji in `#emptyState` with the design Rocket SVG (`ic_rocket.svg`) supporting theme-adaptive `--rocket-body` fill (`#2F334B` light / `#6B78C7` dark) and orange accent circle (`#FF822E`).
  - Replaced statusbar emojis with exact design SVGs: `ic_action-count.svg` for actions count and `ic_chat-count.svg` for chats count.
  - Replaced chat message toolbar emojis with exact design SVGs: `ic_chat-edit.svg` for edit mode, `ic_check.svg` for read mode / done, and `ic_chat-copy.svg` for copy.
  - Removed obsolete `#paramsBtn` from composer toolbar.
  - Verified 100% test pass (140/140 unit tests) and 0 ESLint errors.
- [x] Phase 4: Composer & Reasoning Popover Redesign (`src/renderer/index.html`, `src/renderer/styles.css`, `src/renderer/modules/main-window/main-window-renderer.js`, `main-window-controller.js`, `main-window-event-binder.js`, `main-window-state.js`).
  - Redesigned composer into an encapsulated floating-style rounded card (`#composerCard` inside `.panel-composer`) matching Figma specifications with surface background (`var(--bg-surface)`), subtle border, and warm orange focus highlight.
  - Placed attachment chips (`#detailAttachmentList`) directly inside the composer card above the input textarea for a clean, unified structure.
  - Implemented top input row with auto-resizing textarea (`#detailComposerInput`) and right-aligned inline actions: Voice mic button (`#detailMicBtn` with `ic_mic.svg` and pulsing red state) and Send/Stop button (`#detailSendBtn` with `ic_send-message_active.svg` and stop square icon).
  - Redesigned bottom toolbar:
    - Left tools: Direct file attach button (`#detailAddAttachmentBtn` with `ic_msg-comp_attach.svg`), direct screenshot capture button (`#screenshotBtn` with `ic_msg-comp_screenshot.svg`), Web Access toggle button (`#webAccessToggleBtn` with `ic_msg-comp_web.svg`), and Reasoning Effort pill button (`#reasoningEffortPillBtn` with brain icon SVG and level label).
    - Right tools: Selection review replace button (`#reviewReplaceBtn`) with green accent pill styling when visible in review mode.
  - Implemented 4-step discrete Reasoning Effort slider popover (`#reasoningEffortPopover`): `None (Off) • Low • Medium • High` with pointer drag-and-snap interaction that remains open on release (closing only on outside click/escape), highlighting solely the level text label in orange when active, and updating `chatReasoningEffort` for subsequent messages without rerunning active prompts.
    - Fixed Reasoning Brain SVG layering: Restored the complete 4-layer structure in `#reasoningEffortPillBtn` and `#reasoningThumb` (Layer 0: circular background `--reasoning-icon-bg`, Layer 1: dark silhouette `--reasoning-icon-brain`, Layer 2: bold white brain body fill `fill="white"`, Layer 3: ring border `--reasoning-icon-ring`), resolving the monotone/hollow appearance and restoring the authentic white brain on blue-grayish background matching `ic_reasoning.svg`.
  - Fixed reasoning level drag to "Off" across all actions by normalizing "Off" as `'none'` in `chatReasoningEffort`, preventing nullish fallback snapping back to action defaults.
  - Aligned Reasoning Effort popover model label with formatted human-readable names (`resolveModelLabel`), added an inline model/provider dropdown menu within the popover subtitle allowing seamless model switching, and synchronized selection with the menubar selector.
  - Replaced legacy hourglass emoji (`&#8987;`) during voice transcription processing with the Figma thinking SVG icon (`ic_send-m_thinking.svg`) featuring a rotating ring and orange center dot.
  - Aligned screenshot snip overlay buttons (`#confirmBtn` in warm orange `#ff822e` and `#cancelBtn` in sleek slate) with the Phase 1 design tokens.
  - Verified 100% test pass (140/140 unit tests) and 0 ESLint errors.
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
- **Open Source & Optional Support**: GPLv3 desktop app, no trial/activation/paid feature limits, optional Support the Project/Sponsor the Development flow via Polar. Current package version is 1.0.5.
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
