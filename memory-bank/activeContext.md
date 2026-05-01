# Active Context: PromptCatcher

## Current Work Focus

Template hotkey implementation and centralized global shortcut orchestration.

**Last Updated**: April 16, 2026

## Current State Summary

- OpenRouter API streaming replaces WebView automation.
- Global model selection with best-free and provider shortcuts.
- Response review window supports streaming, follow-ups, and file attachments.
- Templates support parameters, web search toggle, and optional image/PDF input.
- Interaction history is stored in SQLite and shown in the main window.
- Closed chats can be resumed from history with restored turn context in response review.
- Default template pinning can skip the template selector.
- Per-template global hotkeys can skip the template selector and execute directly.

## Recent Changes (February 2026)

- Added OpenRouter streaming client with abort support.
- Added model resolution helpers and caching for best-free and provider picks.
- Added API key storage via Electron safeStorage (Windows DPAPI).
- Added interaction history list + detail panel.
- Added attachment handling for image/PDF templates.

## Recent Changes (March 2026)

- Fixed first-turn prompt composition parity across Chat and non-Chat actions in the unified main renderer:
  - added explicit main-window session state marker `isInitialActionTurnPending` in `MainWindowState`,
  - first composer send now applies template prompt composition (`{{input}}` + parameters) whenever that marker is true, independent of `allowPreSendInput`/Chat mode,
  - marker lifecycle is now set to pending for new action chats and force-new-conversation entry, and set to not-pending for history/resume/background-started sessions and after initial-send dispatch,
  - follow-up turns remain raw user input and keep prior attachment/model/web-search behavior unchanged.

- Fixed template edit/add modal backdrop-dismiss behavior: outside close now requires pointer-down and click on the backdrop itself, preventing accidental modal close when text selection starts inside the prompt textarea and mouse release happens outside the dialog.

- Replaced the main-window tools-first split layout (tiles + detail) with a unified chat-centric interface aligned to Direction C mock C3 states (`empty` and `main chat`).
- Main window now launches directly into a single chat surface using the first available tool context by default; tile grid view paths were removed from renderer layout/state flow.
- Left sidebar now supports `Tools` and `History` tabs with session-persisted collapse state, tool-row inline actions (`pin`, `edit`), and footer actions (`New Tool`, `Library`).
- History tab now opens conversations directly in the unified chat surface while preserving per-conversation continuation metadata.
- Added a dynamic template context panel above chat with tool prompt preview + mode/shortcut tags, default-expanded empty state behavior, auto-collapse on first send/receive, and manual toggle override persisted for session.
- Added empty-state instructional caption in the chat area that is replaced immediately when messages exist.
- Main chat message rendering now defaults to sanitized markdown read mode for all messages, with per-message inline edit/read toggle and copy action in the transcript toolbar.
- Main composer now includes in-place controls for attachments, parameter popover (`{{Parameter: ...}}` parsing with per-template persistence), and per-session web-search toggle override.
- Sidebar/context/chat/composer styling in `src/renderer/styles.css` was rewritten to follow the mock layout and control placement model.

- Refactored main-window modal composition: removed onboarding/settings/template/catalog markup from `src/renderer/index.html`, moved each overlay into `src/renderer/modals/*.html` partial files, and added startup partial injection in `src/renderer/app.js` before modal listener initialization.
- Added a new main-process/preload bridge (`get-renderer-partial`) so the renderer loads whitelisted modal partial files through IPC instead of embedding modal HTML inline.
- Split renderer styling by surface ownership: `src/renderer/styles.css` now focuses on main workspace styling, while new `src/renderer/modals.css` owns modal/onboarding/provider-popover/notification styles under `.modal-root` scoping.
- Updated renderer notifications to render under `#modalRoot` so notification visuals stay inside the modal style boundary.
- Applied a targeted `src/renderer/styles.css` rollback for modal-layer UI (Settings/Template/Catalog/onboarding/notification) by restoring HEAD-equivalent modal selectors and missing theme tokens, while preserving the new tools-first main workspace layout (`.app-shell`, rail, tools/detail screens).
- Added a follow-up modal parity fix in `src/renderer/styles.css`: forced opaque white light-theme modal surfaces (instead of translucent gray) and reset checkbox input styles inside `.form-group` so Settings/Template checkbox rows render inline correctly again.
- Updated catalog prompt wording to use `Reply with:` guidance instead of `Output format:` for better weak-model compliance.
- Updated `Reply with:` guidance to remove numbered response instructions (`1)`, `2)`, etc.) and use non-numbered structure cues to reduce numbered outputs in model replies.
- Rewrote `Reply with:` bullet blocks into single sentence-style instructions across templates so prompts no longer nudge list formatting by default.
- Added a new `Requirements Spec Builder` template that converts high-level task text into structured requirements with a `{{Format: Traditional specification, User story}}` selector.
- Replaced hardcoded first-launch template inserts in `electron/database.js` with bundled catalog-driven seeding using `seedOnFirstLaunch`.
- First-launch template seeding now reads `allowPreSendInput`/`allow_pre_send_input` and `enableWebSearch`/`enable_web_search` from `src/renderer/config/prompt-templates.json`.
- Catalog entries now explicitly declare `allowPreSendInput` and `enableWebSearch` flags to keep library metadata aligned with DB schema fields.
- Template selector modal header now uses a wide search input instead of the static title, enabling Raycast-style quick filtering.
- Template selector now filters cards by case-insensitive partial template-name match as users type and shows a no-match empty state when needed.
- Template selector keyboard behavior now preserves text-caret movement for Left/Right arrows while the search input is focused, while Enter/Escape and Ctrl/Cmd+D actions continue to work on filtered selections.
- Template selector search now embeds a compact inline provider/model pill inside the input on the right side (capped to 20% width), replacing the need for a separate provider row.
- Template selector inline provider/model pill now synchronizes with the shared selected-model state used by the main-window model picker and params popover through the existing `set-selected-model` + `selected-model-changed` flow.
- Response review follow-up input now uses a single chat-style composer shell with embedded plus attachment and icon-only send controls.
- Response review modal now includes an explicit Edit/Read view toggle for the main response pane.
- Read mode now renders markdown (headings, emphasis, lists, inline/fenced code) in a sanitized non-editable view while Edit mode keeps raw markdown editable.
- Response review mode switching now preserves one raw response source of truth so toggling views never mutates response content.
- Deferred pre-send input is now transparent: when selected text exists, response review pre-fills it into the initial input field so users can edit exactly what will be sent.
- Deferred initial send composition now uses only the visible initial input field value (no hidden selected-text concatenation).
- Interaction history now stores conversation threads (`conversation_id`, `turn_index`) so follow-ups stay grouped under one chat.
- History UI now shows chat-level grouped entries with turn-by-turn detail.
- Added chat-level deletion so users can delete an entire conversation from history.
- Response review close action is now labeled "Close" and closing after a completed response keeps interaction status as `completed` instead of `cancelled`.
- Replaced separate image/PDF template toggles with one pre-send input mode (`allow_pre_send_input`).
- Initial requests in pre-send mode now compose input from selected text + typed text and support optional attachments.
- Follow-up requests now support optional attachments while keeping follow-up text unmodified.
- Added a template-card play action in the main window sidebar tools (`pin -> play -> edit -> delete`).
- Play now launches response review directly for the selected template in deferred pre-send mode and skips the template selector modal.
- Main-window play launches use empty initial input seed and disable Replace in response review (`allowReplace=0`) because no source app target is guaranteed.
- Hotkey runs with empty capture now also force deferred input mode across all templates so users can type prompt input before first send.
- Hotkey runs with empty capture now honor pinned default templates and skip template selector, opening response review directly in deferred mode.
- Added optional `template_hotkey` persistence in the templates table and renderer template model shape (`templateHotkey`).
- Added centralized shortcut orchestration in `electron/hotkey-manager.js` so all `globalShortcut` register/unregister logic lives in one place.
- Global hotkey updates now validate conflicts against all template hotkeys.
- Template add/edit now validates hotkey conflicts against main hotkey and other templates before save.
- Added template-modal hotkey record/clear UI and sidebar hotkey badge display.
- Settings modal hotkey hint now shows `Ctrl+Space` to match the real default global hotkey.
- Added DB-level default template-hotkey allocation for `CommandOrControl+1..5` when saving templates without explicit hotkeys.
- Added startup template-hotkey backfill that assigns free `CommandOrControl+1..5` hotkeys in DB sidebar order while skipping templates that already have hotkeys.
- OpenRouter HTTP error handling now normalizes API payloads to readable text (instead of raw JSON blobs) before surfacing errors to workflow/UI.
- Main-window LLM error notifications now map OpenRouter 402 credit/max-token failures and missing-key errors to human-readable guidance and attach a `Connect OpenRouter` action button.
- Model routing now uses OpenRouter routers instead of prewarmed concrete IDs: free selection uses `openrouter/free`, provider shortcuts use `openrouter/auto` with provider-scoped allowlists.
- Legacy stored `selected_model=openrouter/auto` is normalized to `openrouter/free` for backward compatibility.
- Interaction history continues to record the real executed model from streaming payload metadata, not router aliases.
- Added dynamic provider prewarming from OpenRouter `/v1/models` at app startup with in-memory routing maps for text and vision requests.
- Dynamic provider selection now filters out models with `pro`, `max`, `large`, or `audio` in `id`, `name`, or `canonical_slug` before pricing/recency ranking.
- Provider shortcut routing now prefers concrete model IDs (primary index `4`) and supplies OpenRouter fallback models (index `5`, or last available) via request `models`.
- Provider requests now detect image attachments and use provider-specific vision picks; when no prewarm pick exists, routing degrades to `openrouter/auto` plus provider allowlist.
- Free-model routing now uses startup prewarm from `/v1/models` instead of static `openrouter/free`.
- Free prewarm selection picks the largest `context_length` model as primary and second-largest as fallback, using `created` desc + `id` asc as tie-breakers.
- Free prewarm candidate filtering now treats models as free only when `pricing.completion` is numeric zero; if none exist, free routing falls back to `openrouter/free`.
- Added provider-specific model overrides in Settings with `Automatic` and `Specific` modes for free + provider routes.
- Added startup validation of stored provider override model IDs against the latest OpenRouter `/v1/models`; missing models now auto-reset to `Automatic`.
- Added startup provider model catalog hydration (max 30 newest models per provider and free category) and renderer IPC broadcasts for override/catalog state changes.
- Routing now prioritizes specific provider overrides when present, and otherwise preserves legacy automatic dynamic-prewarm behavior.
- Simplified Settings provider override controls: removed per-row `Automatic/Specific` dropdown and now use a single model popover with `Automatic` as the first selectable option.
- Added history detail `Resume Chat` action that reopens response review for a closed conversation.
- Added resumed-chat hydration in response review from persisted conversation turns (`conversation_id`) so follow-ups continue with restored message context.
- Added resume-specific workflow orchestration with `allowReplace=0` and restored turn/model state for next-turn continuity.
- Added conversation retrieval/resume IPC endpoints and DB query helper for ordered full-thread loading.
- Resume-from-history now hides the main window to tray while response review is open.
- Added centralized external-link guards for all Electron webContents so in-app link navigations/popups are denied and trusted `http/https` URLs open in the system browser.
- Response review Read mode now intercepts markdown link clicks and routes them through the secure external URL IPC bridge.
- Response review attachment controls are now always available across all chats (including templates without pre-send input, resumed chats, and missing-template fallback), while pre-send input rules continue to control only deferred initial-send behavior.
- Response review composer now includes a session-level web-search toggle button near model/parameter controls; it initializes from template `enable_web_search` only before the first deferred send, defaults to off for follow-up phases (including resumed chats), and resets to off after each completed turn while still allowing manual re-enable per send without persisting template changes.
- Response review composer now supports drag-and-drop file attachments (images/PDFs) with active drop-zone visual feedback, reusing the same attachment normalization path as file-picker uploads.
- Added hybrid history search (FTS5 primary + fuzzy fallback) through a dedicated main-process service module (`electron/history-search.js`) and new IPC endpoint `search-interactions`.
- Added interactions FTS infrastructure (`interactions_fts`) with sync triggers for insert/update/delete and DB helpers for FTS candidate search, recent fuzzy candidates, and multi-conversation hydration.
- Main-window history now includes a debounced search input; non-empty queries call `search-interactions` while empty query keeps the existing recent-history feed.
- Added history bulk delete controls in the Settings modal (`History Cleanup`) with presets (`7/30/90 days`) plus custom date range (`from`/`to`) support.
- Added mandatory bulk-delete preview + confirmation flow that shows matched chat count before destructive action.
- Added time-range history deletion IPC endpoints (`preview-delete-interactions-by-period`, `delete-interactions-by-period`).
- Added DB bulk-delete helpers that select conversations by latest activity timestamp and execute conversation-set deletion transactionally.
- Added local file-based app data import/export in Settings with selective scope (`templates`, `history`, `both`) and a single versioned JSON sync envelope (`format`, `version`, `metadata`, `data`).
- Added collision-aware history import (`conversation_id` + `turn_index`) with duplicate skipping, conflicting-turn detection, and collision summaries returned to UI.
- Added import/export IPC and native file dialog bridge (`pick-export-file`, `pick-import-file`, `export-app-data`, `import-app-data`) plus renderer history refresh event emission after successful history imports.
- Refactored app data transfer logic out of `electron/database.js` into dedicated `electron/app-data-transfer.js`; database now exposes SQL-focused query/insert primitives consumed by the transfer service.
- Added build-time SQLite/FTS guard script (`scripts/verify-sqlite-fts-build.js`) and workflow gate in `.github/workflows/build-installer.yml` before packaging.
- Pinned `better-sqlite3` to an exact version (`9.6.0`) to prevent dependency drift in release builds.
- Added background-only free-model health probing in main process (`electron/openrouter-free-probe.js`) with a default probe cap of 10 models and context-first healthy-model ranking.
- Free automatic routing (`openrouter/free` without free override) now prefers fresh probe winner results, then falls back to prewarm largest-context picks, then `openrouter/free`.
- Healthy free-model probe ranking now uses deterministic precedence: `context_length` desc, then latency asc, then `created` desc, then `id` asc.
- Added event-driven free-probe triggers: startup probe and reprobe on free-request failure/cancellation (no stale-age trigger).
- Added structured probe/routing logs with correlation IDs (`probe.start`, `probe.candidate.result` in debug, `probe.complete`, `probe.fallback`, `routing.free.selected`) while avoiding prompt/response content logging.
- Free probe candidate filtering now explicitly excludes OpenRouter router aliases (`openrouter/free`, `openrouter/auto`) so only concrete free model IDs are health-checked.
- Free auto routing now hydrates the last persisted probe winner at startup so early requests can use it before the new probe completes.
- Startup catalog refresh now invalidates cached free winners that no longer exist in OpenRouter `/v1/models`.
- Successful free probes now persist their winner model ID for reuse on the next app launch.
- Added per-template Screenshot mode persistence (`allow_screenshot_input`) and template modal wiring so Screenshot and Chat modes can be enabled independently.
- Added Windows snipping overlay flow (`electron/screenshot-capture.js` and `src/renderer/snip-overlay.*`) with adjustable rectangle selection (draw/move/resize), Enter-confirm, and Escape-cancel.
- Workflow template execution now runs screenshot capture before first send for screenshot-enabled templates, auto-attaches confirmed captures, and cancels run on snip cancel.
- Added response-review bootstrap IPC (`get-response-review-bootstrap`) so workflow-injected screenshots are hydrated into the same attachment chip UI used by file-picker uploads.
- Prompt template catalog loading now sanitizes template entries (required `id`/`name`/`prompt`, normalized booleans including `allowScreenshotInput`) before use/cache, preventing malformed remote/library entries from propagating.
- Catalog add-template flow now validates/normalizes library entries before invoking `add-template`, so invalid catalog records are safely rejected with user-visible feedback.
- Snipping overlay toolbar interactions are now isolated from canvas drag handlers (`.toolbar` click/mousedown propagation stopped + z-index layering), fixing non-clickable Confirm/Cancel buttons.
- Initial-send defer logic now treats captured screenshot attachments as sufficient input for non-chat templates, allowing immediate first send after snip confirmation when no text is captured.
- Response review deferred initial-send validation now allows `{{input}}` prompts to send when at least one attachment is present, so screenshot-only prompts no longer require typed text to enable Send.
- Added app-wide theme management with persisted `ui_theme` (`light`/`dark`), defaulting to `light` for both new and existing users.
- Added Settings `Appearance` control for theme switching and live renderer updates via IPC broadcast (`app-theme-changed`).
- Main window, template selector, and response review now load persisted theme at startup and react to runtime theme changes.
- Refactored main renderer, template selector, and response review stylesheets to theme-token CSS variables with light defaults and dark overrides.
- Reworked main-window IA into a tools-first workspace: left rail with Tools/History navigation, a tools palette default screen, and a dedicated inline tool-detail chat surface.
- Tool tiles now emphasize pin/hotkey metadata and open detail directly (run/edit tile buttons removed in favor of detail-first interaction).
- Added left-rail history list/search integration that opens past conversations directly in inline detail chat mode for continuation.
- Added detail edit drawer flow so template edits happen alongside chat context instead of replacing it.
- Added stream-targeted LLM routing (`streamTarget`) with main-window inline stream events (`main-response-update`, `main-response-complete`) while preserving modal review streaming path.
- Added settings deep-link support via `openSettingsModal({ section })`; top-level Connect Status now opens the OpenRouter settings section directly.
- UI recovery pass for tools-first workspace:
  - restored deterministic icon rendering in main window controls (removed `?` placeholders),
  - replaced non-closable side edit drawer with inline detail-panel edit mode (`Edit` / `Close Edit`, `Save`, `Cancel`),
  - restored rail history chat deletion action with existing conversation-delete IPC,
  - tightened tools-grid/container overflow rules to prevent right-edge clipping and preserve full tool visibility,
  - tuned main-window typography/composer styles back toward pre-regression baseline while preserving tools-first IA.
- Additional stabilization pass after visual QA:
  - fixed collapsed-rail layout so app-shell grid column shrinks with rail state (removes empty left gap),
  - updated detail/chat layout constraints (`minmax(0,1fr)` + message-list overflow) so long transcripts keep composer visible,
  - aligned main-window surface/tokens closer to response-review/template-selector visual language (gradient + glass surfaces).
- Simplified tool detail read mode:
  - removed inline detail editing/delete controls and now open the standard template edit modal from detail `Edit`,
  - detail summary now shows a 2-line prompt excerpt plus read-only mode badges (`Chat`, `Screenshot`, `Web Search`),
  - detail layout uses fixed content/composer rows so the composer remains visible regardless of left-rail collapsed state.
- Main-window detail layout polish:
  - enforced global `[hidden]` visibility semantics to prevent rail history panel bleed-through when `Tools` is active,
  - moved chat overflow scrolling to message list while keeping summary pane non-scrollable to avoid right-side empty scrollbar gutter,
  - enabled detail view container overflow scrolling as a fallback when vertical content exceeds viewport.
- History-tab composer/scroll behavior update:
  - clicking `History` now preserves/opens tool detail so the prompt composer remains available,
  - opening a history conversation now keeps the rail in `History` mode after detail hydration,
  - rail history containers now enforce bounded overflow (`min-height: 0` + list scroll) so long chat lists can scroll reliably.
- Left-rail interaction model simplified:
  - removed `Tools/History` rail mode switching; rail now always presents chat history only,
  - kept a single rail `Tools` button that only navigates to the main tools tiles screen,
  - removed renderer rail-mode state toggling logic (`setRailMode`) and related tab event paths.
- Layout correction after rail simplification:
  - history list container now uses strict flex-bounded scrolling so long chat histories scroll reliably,
  - detail workspace restored to fixed composer behavior (`detail-body` overflow hidden with scroll in content pane),
  - detail summary/chat pane now handles overflow while composer stays visible at the bottom.

## Recent Changes (April 2026)

- Added modal-only `Inline Action` support to the global shortcut selector:
  - selector now always includes a synthetic `Inline Action` card alongside filtered saved actions,
  - the selector search input now doubles as inline-instruction input for this card,
  - Enter/confirm on inline action now validates non-empty instruction text and blocks with inline feedback when empty.
- Extended selector-to-main IPC payload (`template-selected`) with optional execution metadata (`executionMode`, `inlineInstruction`) while preserving backward compatibility for template runs.
- Added workflow inline execution branch:
  - builds a transient non-persisted template model (`id=null`, `name='Inline Action'`) with an instruction-wrapper prompt that applies instruction text to `{{input}}`,
  - preserves existing defer behavior (`captured text -> immediate send`, `no captured text -> deferred initial send in review`),
  - passes inline execution metadata/template payload into review entry and background processing events so renderer can run follow-ups without a saved template id.
- Added main-renderer transient inline-template session state for review mode:
  - deferred and immediate inline runs now resolve selected tool context from `reviewInlineTemplate` instead of persisted template ids,
  - background processing supports inline execution payloads and keeps attachment/send pipeline unchanged.

- Main composer attach flow now opens an inline options popover (`File`, `Screenshot`) from `+ Attach` instead of opening the file picker immediately.
- Added renderer screenshot attach action wiring in main chat/review composer; confirmed captures are normalized through `AttachmentService` and appended as standard attachment chips.
- Added dedicated screenshot-capture IPC bridge (`capture-screenshot-attachment`) in main/preload so renderer can invoke the existing snipping overlay service on demand outside workflow pre-send capture.
- On-demand composer screenshot capture now temporarily hides the main app window before opening snipping overlay and restores/focuses the window after completion/cancel/error, preventing self-capture crops.
- Added `Model` as a synthetic parameter row in the main-window `Params` popover and wired it to immediate initial-prompt reruns (same chat/session) using existing rerun guards.
- Main model picker and params-popover model selection are now bidirectionally synchronized through shared renderer model-selection helpers plus a local `model-selection-updated` window event.
- Added project-level JavaScript IDE/lint baseline for VS Code: new `jsconfig.json` with `checkJs` enabled and scoped includes (`electron`, `src`, `scripts`), plus flat ESLint setup (`eslint.config.cjs`) and npm scripts (`lint`, `lint:fix`).
- Tuned JS IDE baseline to avoid TypeScript-style diagnostics in this JavaScript codebase: set `checkJs` to `false`, expanded `jsconfig.json` includes to load `*.d.ts`, and added renderer global declaration for `window.electronAPI`.
- Began `app.js` Stage A-C modularization rollout for main-window renderer:
  - reduced `src/renderer/app.js` to a thin composition root that instantiates and starts `MainWindowController`,
  - moved runtime implementation into `src/renderer/modules/main-window/main-window-controller.js` with instance-owned `MainWindowState`,
  - extracted send/stream/history/attachment logic into dedicated modules:
    - `request-session-service.js`
    - `stream-session-service.js`
    - `history-conversation-service.js`
    - `attachment-service.js`
  - unified main/review send entrypoints through `RequestSessionService`,
  - unified main/review stream update/complete/error handling through `StreamSessionService`,
  - routed conversation grouping/upsert/hydration and attachment normalization/build paths through dedicated services while preserving existing IPC contracts and UI behavior targets.
- Continued Stage D-E modularization for main-window renderer:
  - added `src/renderer/modules/main-window/ui-mode-controller.js` to centralize `main` / `review-compact` / `review-expanded` transitions, review-session flag lifecycle, sidebar/context session persistence, and mode-linked UI side effects,
  - added `src/renderer/modules/main-window/main-window-renderer.js` as an input-driven presenter layer for context/tool/history/chat/composer/render surfaces,
  - added `src/renderer/modules/main-window/main-window-event-binder.js` as one lifecycle owner for DOM + IPC subscriptions with guarded one-time binding and teardown support,
  - rewired `main-window-controller.js` to delegate mode transitions, rendering, and listener registration to the new modules while preserving existing send/stream/history workflows.

- Updated renderer-facing terminology from `Tool` / `Template` to `Action` across main window, selector, modal, catalog/library, onboarding, history empty states, and settings import/export copy; internal model/IPC/database keys remain template-based for backward compatibility.
- Restored attachment delivery after the review refactor by normalizing renderer attachment payloads (`image`/`pdf` + `dataUrl`) into OpenRouter content parts (`image_url`/`file`) in `electron/main.js` before routing and request dispatch.
- Review attachment hydration now accepts both renderer-local and OpenRouter-native attachment shapes, so screenshot-injected and deferred attachments remain visible in chips and are re-sent correctly.

- Replaced separate response-review BrowserWindow orchestration with one-window embedded review mode in the main renderer:
  - workflow now enters/exits review through main-window events (`enter-review-mode`, `exit-review-mode`) and routes review streaming deltas/completion via dedicated review events,
  - review layout now supports compact/expanded modes in the same window using a new IPC layout bridge (`set-review-window-layout` + `review-layout-updated`),
  - deprecated renderer dependency on `open-main-window`, `close-response-review`, and `get-response-review-bootstrap` for active review UX.
- Fixed non-deferred first-turn review streaming regression: workflow now enters review mode before dispatching `process-template-background` requests so first-turn deltas stream live in embedded review and initial user prompt state is preserved in transcript finalization.
- Hardened main-chat streaming render fallback so assistant deltas still render while streaming even if request-message hydration is temporarily absent.
- Added unified main-renderer review session state in `src/renderer/app.js` with three modes (`main`, `review-compact`, `review-expanded`) and no page/window switching.
- Embedded review UX now uses a top-bar `Expand/Compact` toggle, keeps top toolbar + status/footer visible, replaces review footer actions with a sticky `Replace` bar only, and removes `To App`/in-app `Close`.
- Composer send control is now dual-state across modes: normal send when idle and `Stop` during streaming (`cancel-response-streaming`) while preserving partial output.
- Embedded review now supports deferred initial sends, resume hydration, attachment drag-drop/file-picker flow, follow-ups, and review-target stream rendering directly in the main chat surface.

- Response review now defaults assistant transcript entries to Read mode even when Replace is enabled; auto-edit activation for the latest assistant message on open/stream-complete was removed, while explicit per-message edit toggles remain available.
- Streaming auto-follow now forces chat viewport to bottom in both chat surfaces when a new send starts and while assistant deltas stream:
  - main chat now scrolls the actual scroll container (`#chatContainer`) on send/start, stream updates, and stream completion,
  - response review now always follows bottom during active streaming and also snaps to bottom on stream completion, regardless of prior manual scroll position.
- `To App` redirection from response review is now conversation-aware:
  - review sends context payload (`conversationId`, fallback `templateId`/`templateName`) through `open-main-window`,
  - workflow emits a main-window redirect event (`open-conversation-in-main`) after restoring/focusing the main window,
  - main renderer consumes that event, opens the exact history conversation when available, keeps history context active, and focuses the composer,
  - when conversation restore fails, renderer falls back to the related tool chat and shows a notification.

- Fixed markdown list indentation parity across main chat and response review by restoring list spacing styles (`ul/ol` padding + nested list spacing) in `src/renderer/styles.css` and `src/renderer/response-review.css`.

- Converted response review from an always-on-top modal shell to a standalone desktop window:
  - native OS titlebar/chrome enabled (`frame: true`),
  - no always-on-top behavior and taskbar visibility enabled (`alwaysOnTop: false`, `skipTaskbar: false`),
  - resizable review window with minimum size constraints for side-by-side workflows,
  - OS close actions (`X` / `Alt+F4`) now route through the same workflow close path as the in-app `Close` button with guarded close handling to prevent recursion.

- Restyled Template Edit modal (`#templateModal`), Template Catalog modal (`#catalogModal`), and Template Selector window (`template-selector.css`) to Direction C mock-C visual language while preserving existing fields, actions, event handlers, and IPC contracts.
- Added scoped modal-layer styling for template/catalog surfaces in `src/renderer/modals.css` with explicit typography assignments, opaque layered dark/light surfaces, and bounded scroll containers (`min-height: 0` + intended `overflow-y` regions).
- Updated template selector theme tokens and component styling to remove translucent/glass treatments and use opaque layered surfaces for container/cards/inputs/buttons/selects in both themes, while keeping existing carousel/search/keyboard behavior unchanged.
- Refined Template Edit modal structure/style to match mock section rhythm more closely: split `Advanced Features` into dedicated `Hotkey` and `Features` groups in `src/renderer/modals/template-modal.html`, and tuned hotkey row container, compact action buttons, uppercase feature labels, checkbox sizing, and footer button proportions in `src/renderer/modals.css` without changing modal behavior.
- Added catalog modal parity pass for compact cards: switched renderer output in `src/renderer/modules/modals/catalog-modal.js` from full prompt blocks to one-line preview text + feature/category chips, and updated `#catalogModal` scoped styles in `src/renderer/modals.css` for Inter typography and tighter card/tag layout.
- Updated catalog install action semantics to match mock behavior: catalog cards now resolve installed-state against current tools (`name + prompt` identity) and render `Installed!` (disabled) for existing templates or `Install` (enabled) for new entries; list now re-renders on add and `templates-changed` events.
- Fixed catalog installed-state sync bug by moving installed detection to a live IPC-backed cache (`window.electronAPI.getTemplates()`) in `src/renderer/modules/modals/catalog-modal.js`; this avoids stale state-module reads and keeps `Installed!/Install` labels accurate when opening catalog and after template changes.
- Enforced unique template identity by name at DB save boundaries: `electron/database.js` now validates template-name availability (case-insensitive, trimmed) on add/update and throws explicit duplicate-name errors, preventing same-name tools across all save paths.
- Catalog installed-state identity now relies on template name only (normalized lowercase/trim) and `Installed!` is rendered as a non-button green status label in `#catalogModal` styling.

- Refactored response review modal to C3 chat-surface parity:
  - replaced single-response edit/read pane with transcript-style message rendering matching main chat (`template context panel + chat messages + C3 composer`),
  - removed review-only top response toolbar/header controls while preserving existing footer actions (`Replace`, `To App`, `Close`),
  - added per-message edit/read toggle and copy actions in the review transcript,
  - added default-edit behavior for the latest assistant message when Replace is allowed (on open and after each completed assistant turn), while replace-disabled sessions default all messages to read mode but keep edit controls available.
- Fixed response-review composer parity regressions after the C3 refactor: restored explicit Inter font in the input textarea, kept `Attach/Params/Web` visible together, replaced native model `<select>` with the main-chat custom pill/dropdown selector, and updated params behavior to keep the button visible with a `No parameters for this tool.` popover state when applicable.
- Fixed a response-review streaming regression after C3 refactor: when review opened with an empty initial response, transcript context is now seeded before streaming render so assistant output appears live and persists on completion.
- Restyled the Settings modal to Direction C mock style with a two-pane layout (left settings sidebar + right scrollable content), while preserving all existing settings sections and controls including Provider Models, Import / Export, and History Cleanup.
- Added settings sidebar navigation with smooth section scrolling and active-section sync while manually scrolling settings content; existing deep-link opens (`openSettingsModal({ section })`) now land inside the new sidebar flow.

- Main-window template context chips now resolve from tool feature metadata with explicit fallback behavior: tools with supported features render the full chip set (`Chat`, `Screenshot`, `Web Search`, `Shortcut`) with used chips highlighted and unused chips muted, while tools with no supported features render only `Basic`.
- Shortcut feature chips now follow the same active/inactive styling semantics as other feature chips, with active shortcut chips showing the formatted hotkey combination.
- Main-window empty chat guidance now renders the current global hotkey dynamically (same source as the top-right shortcut chip) instead of hardcoded `Ctrl+Space`.
- Added renderer listener for `hotkey-updated` so both the top-right hotkey chip and empty-state shortcut hint refresh immediately after settings hotkey save/reset.
- Added a main-window top-right theme switcher button in the menubar so users can toggle `light`/`dark` without opening Settings.
- Main-window theme switcher now reflects current theme state (`Light`/`Dark`) and persists updates through existing `set-app-theme` IPC flow.
- Main-window chat composer textarea (`#detailComposerInput`) now auto-expands while typing up to 10 visible lines, then switches to internal vertical scrolling without growing further.
- Main-window message edit mode textarea (`.chat-msg-editor`) now auto-expands while typing up to 10 visible lines and switches to internal vertical scrolling when content exceeds the cap.
- Main-window composer input shell now follows mock focus behavior with accent border highlight on `:focus-within`, and the composer textarea remains non-resizable (no native resize handle).
- Sidebar `New Tool` and `Library` footer actions now align to the C3 mock styling with transparent backgrounds, dotted outlines, and a library book-stack icon label.
- Params popover placement now anchors directly above `#paramsBtn` with horizontal centering to the trigger button and viewport clamping to prevent right-shift drift.
- Sidebar collapse/expand now preserves scroll offsets for both tool and history lists and the collapse handle no longer overlays the full sidebar height, preventing interference with list scrolling and scrollbar interaction.
- Sidebar collapse toggle is now embedded in the same row as `Tools/History` with an always-opaque surface and dedicated width so it remains visible and clickable without overlapping tab hit areas.
- Sidebar tools remain strict single-pin (`default_template_id`) to align with hotkey execution (`tryRunPinnedDefaultTemplate`), while still rendering the pinned default at the top of the list.
- Sidebar tool rows now render shortcut labels in a consistent right-aligned slot and only show labels for valid shortcut strings; the pinned default star remains visible even when another tool is selected.
- Sidebar tool-row actions now use the C3 mock SVG icon set for pin/edit; pin visibility is limited to hovered/active rows unless pinned, and shortcut labels stay at the far-right edge when present.
- Sidebar history rows now follow compact C3 metadata format (`timestamp · model`) and no longer render chat prompt/response snippet text in the rail list.

- Restored event-driven main-window history sync in `src/renderer/app.js` by subscribing to `interaction-created` and `interaction-updated` IPC events.
- Main-window history rail now performs local conversation-aware upserts and reorders chats by latest activity immediately when new turns are created or updated.
- Interaction event handling now preserves search correctness by refreshing query results when history search is active instead of applying local upserts.
- Hotkey-triggered runs now carry explicit conversation intent (`forceNewConversation` vs `reuseCurrentChat`) from main process into workflow/review payloads, preventing hidden/tray launches from reusing old chat threads while keeping visible-window launches on the currently opened chat.
- Review entry and background-run handlers now apply conversation intent before request dispatch, removing race-driven chat-state resets that previously caused transcript disappearance in the unified review interface.
- Restored immediate parameter-change reruns in the unified main renderer chat flow (`src/renderer/app.js`): changing a `Params` select after chat start now re-posts immediately using the original first-turn input seed with updated parameter values.
- Fixed parameter-rerun transcript consistency in unified chat (`src/renderer/app.js`): reruns now preserve existing `detailMessages` and append the new rerun turn instead of clearing the visible transcript, matching persisted history.
- Added first-input seed tracking for active chats in main renderer state, hydrated across new chats, review entry/background runs, and history/resume opens (from persisted first-turn `input_text` when present), with safe no-op error messaging when legacy chats lack reconstructable required input.
- Added first-turn attachment seed tracking for parameter reruns in `src/renderer/app.js`: reruns now replay preserved initial attachments instead of mutable composer attachments, and reruns now fail fast with explicit guidance when original attachment context is unavailable.
- Refined attachment caching strategy in `src/renderer/app.js` + `electron/main.js`: local file attachments are now stored as file-path references in renderer state and converted to data URLs only at send time through a dedicated IPC bridge (`resolve-attachment-file`), while screenshot/IPC-sourced attachments remain inline data URLs.
- Parameter reruns now resolve attachments only from preserved first-turn attachment entries (not live composer state), preventing accidental attachment drift across turns.
- Fixed transcript regression in unified chat finalization (`finalizeStreamedTurn`): stream completion now preserves existing `detailMessages` history and appends only the in-flight user turn plus assistant response, preventing first-turn disappearance on subsequent sends.
- Added follow-up send-state recovery in unified chat: when local `detailMessages` is unexpectedly empty but a `detailConversationId` exists, renderer now rehydrates turn history from persisted conversation data before composing the next send, preventing UI-only turn replacement while history remains correct.
- Fixed non-deferred hotkey background sends to always reserve explicit conversation metadata before dispatch: `handleProcessTemplateBackground` in `src/renderer/modules/main-window/main-window-controller.js` now uses `reserveNextTurnPayload()` and passes its `{ conversationId, turnIndex }` into `llm-request`, preventing tray-launched hotkey runs from appending into the previous chat when renderer state was intentionally cleared for a new conversation.
- Fixed single-chat history deletion state recovery in `src/renderer/modules/main-window/main-window-controller.js`: deleting the currently active conversation now detects activity by both `selectedHistoryConversationId` and `detailConversationId`, resets review-mode session state back to main mode when needed, and restores composer focus via `openToolAsNewChat`, preventing post-delete prompt input lock/uneditable behavior.
- Replaced renderer-native confirmation dialogs for destructive actions with main-process dialog IPC to avoid renderer input/focus lock after confirm/cancel: added `show-confirm-dialog` IPC (`electron/main.js` + `electron/preload.js`) and migrated history-chat delete + action delete flows (`src/renderer/modules/main-window/main-window-controller.js`, `src/renderer/modules/templates.js`) away from `window.confirm`; also replaced a legacy delete-error `alert` with in-app notification.
- Restored action deletion directly from the main-window sidebar tools list: added per-row delete controls in `main-window-renderer`, delegated `data-tool-delete-id` handling in `main-window-event-binder`, and implemented confirmed delete orchestration in `main-window-controller` (`handleDeleteTool`) with default-pin clearing, template/history refresh, and empty-state chat reset when no actions remain.

## Near-Term Notes

- Keep docs consistent with OpenRouter API flow.
- Track future work in progress.md (import/export, shortcuts, backend routing).
- Provider routing catalog now uses `x-ai` with UI label `Grok` (replacing prior Llama row).
- Settings sanitization now treats unknown `provider:*` model selections as invalid and resets them to `openrouter/free`; provider override maps are normalized to allowed keys only.
