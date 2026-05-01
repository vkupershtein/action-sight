# Progress: PromptCatcher

## Current Status

Functional and stable on the OpenRouter API flow.

**Version**: 2.3.0
**Last Updated**: April 16, 2026

## Recent Milestones

### April 2026

- Replaced the provider catalog Llama route with Grok (`x-ai`) across renderer model options and provider-override rows.
- Updated OpenRouter settings sanitization to remove unknown provider override keys from persisted settings and to reset unknown `provider:*` selected-model values to `openrouter/free`.
- Added focused settings tests for provider sanitization and `x-ai` override acceptance (`electron/__tests__/openrouter-settings.test.js`).

- Fixed first-turn template-application regression for non-Chat actions in unified main renderer:
  - introduced explicit renderer state marker `isInitialActionTurnPending` to decouple first-turn detection from transcript-length heuristics,
  - updated main/review send pipelines (`request-session-service`) so first send always uses action-template prompt composition (`{{input}}` + parameter replacement) regardless of Chat mode,
  - wired marker transitions across new chat, force-new-conversation, history open/resume hydration, deferred review start, and background-started sessions to preserve follow-up semantics.

- Fixed accidental template edit/add modal dismiss while selecting prompt text:
  - template modal backdrop close now requires a true backdrop press+click gesture,
  - drag selection that starts inside textarea and releases outside no longer closes the modal.

- Restored notification severity styling in `src/renderer/modals.css`:
  - removed a light-theme override that forced all notifications to white backgrounds,
  - replaced notification color usage from unresolved `--pc-*` tokens to explicit light/dark-safe color values in the notification block,
  - restored opaque high-contrast severity backgrounds so `info`/`error`/`success` notifications render with clear filled surfaces instead of transparent/wrongly inherited backgrounds.

- Added modal-only inline-action execution to the global shortcut selector:
  - selector now includes a synthetic `Inline Action` card that is always present while saved actions still filter by name,
  - selector input now serves as both action search and inline instruction entry,
  - Enter/confirm on inline action now requires non-empty instruction text and shows in-modal validation feedback when empty.
- Added compact in-input provider/model selection to the global shortcut selector:
  - selector search input now embeds a right-aligned pill/dropdown for provider/model selection (max 20% width) instead of using a separate row control,
  - selector provider/model selection now persists via shared selected-model IPC and stays synchronized with main-window model picker and params-popover model selection.
- Extended selector execution IPC contract (`template-selected`) with optional metadata (`executionMode`, `inlineInstruction`) while preserving existing template-selection callers.
- Added workflow support for inline execution mode:
  - inline selections now build a transient non-persisted template payload (`template_id=null`, `template_name='Inline Action'`) with an instruction-wrapper prompt using `{{input}}`,
  - inline runs preserve existing defer rules (`captured input -> immediate request`, no capture -> deferred review initial send),
  - review/background workflow payloads now carry inline execution metadata/template data so renderer can continue inline chats without a saved template id.
- Added main renderer review-session support for transient inline templates (`reviewInlineTemplate`) so deferred inline sends and follow-ups use inline prompt context instead of persisted template ids.
- Fixed hotkey-triggered non-deferred background sends to always pass explicit reserved conversation metadata into `llm-request` (via `reserveNextTurnPayload()` in `src/renderer/modules/main-window/main-window-controller.js`), preventing tray-launched hotkey runs from appending into the last chat when a new conversation is intended.
- Fixed a main-window chat-composer regression after deleting one chat from history: active-conversation detection now checks both `selectedHistoryConversationId` and `detailConversationId`, and fallback chat reset now exits review session/mode and re-focuses `#detailComposerInput` through `openToolAsNewChat`, preventing the prompt input from becoming uneditable after deletion.
- Fixed renderer input lock triggered after destructive confirmation dialogs (including cancel path): migrated delete confirmations from renderer `window.confirm` to main-process `dialog.showMessageBox` via new IPC bridge (`show-confirm-dialog`), applied to both history chat deletion and action deletion flows; removed legacy `alert` in action delete error path in favor of in-app notification.
- Restored action deletion in the main-window sidebar tools list:
  - added a dedicated per-row delete control alongside pin/edit actions,
  - wired delegated click handling for `data-tool-delete-id` in `main-window-event-binder`,
  - added controller-level confirmed delete flow (`handleDeleteTool`) with pinned-default clearing, template/history refresh, and empty-state chat/session reset when the last action is removed.

- Added composer attach action chooser in the main renderer (`+ Attach` -> `File` or `Screenshot`) with popover open/close behavior (outside click, Escape, resize reposition).
- Added renderer screenshot attach handling through `AttachmentService` so confirmed snips are normalized and appended to existing attachment chips in both main and review chat modes.
- Added new main/preload screenshot IPC bridge (`capture-screenshot-attachment`) that reuses `ScreenshotCaptureService` snipping flow for on-demand attachment capture outside template workflow screenshot gating.
- Updated on-demand screenshot capture to hide the main window before snipping and restore/focus it afterward so captures do not include the app UI itself.
- Added model-selection parity between chat controls:
  - `Model` now appears inside the main-window params popover as a synthetic rerun-driving selector,
  - selecting model from the params popover now updates the global selected model and immediately reuses the existing initial-prompt rerun pipeline when rerun preconditions are met,
  - main header model picker and params popover stay synchronized in both directions using shared model-selection helpers and a renderer-local `model-selection-updated` event.
- Added baseline JavaScript tooling for editor diagnostics and linting:
  - introduced project `jsconfig.json` with `checkJs` for VS Code JS/TS language-service diagnostics,
  - introduced flat ESLint configuration (`eslint.config.cjs`) with renderer/main-process scoped globals and standard ignore paths,
  - added npm scripts `lint` and `lint:fix` in root `package.json`.
- Adjusted JavaScript IDE defaults to reduce false-positive TS diagnostics in a non-TypeScript codebase:
  - switched `jsconfig.json` `checkJs` to `false`,
  - added declaration-file include coverage (`**/*.d.ts`),
  - added renderer ambient declaration for `window.electronAPI` in `src/renderer/types/electron-api.d.ts`.
- Started Stage A-C modularization of renderer `app.js`:
  - `src/renderer/app.js` now acts as a thin startup/composition root for a new `MainWindowController`,
  - extracted instance-based renderer runtime state into `src/renderer/modules/main-window/main-window-state.js`,
  - added `RequestSessionService` for unified main/review send pipelines (`sendMainMessage`, `sendReviewInitialMessage`, `sendReviewFollowupMessage`, `rerunInitialWithParams`),
  - added `StreamSessionService` for unified main/review stream update/complete and LLM error reset behavior,
  - added `HistoryConversationService` for deterministic conversation build/upsert/hydration and first-turn seed recovery,
  - added `AttachmentService` for attachment normalization, cloning, file-ref resolution, and request-part building.
- Continued Stage D-E modularization of main-window renderer runtime:
  - added `src/renderer/modules/main-window/ui-mode-controller.js` for centralized UI mode/session transitions and review lifecycle state control,
  - added `src/renderer/modules/main-window/main-window-renderer.js` for input-driven presenter rendering with no in-render domain mutation,
  - added `src/renderer/modules/main-window/main-window-event-binder.js` for centralized DOM + IPC listener lifecycle ownership with teardown support,
  - rewired `main-window-controller.js` to delegate mode/session state transitions, rendering, and event wiring to the extracted modules.

- Updated user-facing terminology across renderer surfaces from `Tool`/`Template` to `Action` (main shell labels, selector copy, modal labels, catalog/library copy, onboarding text, history messages, and import/export summaries), while keeping internal `template*` and `tool*` identifiers unchanged for compatibility.
- Fixed attachment delivery regression after review-surface refactors by normalizing renderer attachment payloads (`image`/`pdf` + `dataUrl`) into OpenRouter payload parts (`image_url`/`file`) in main-process request handling.
- Updated review attachment hydration to accept both local attachment payloads and OpenRouter-native attachment parts so deferred first sends preserve screenshot/file chips and outgoing attachments.

- Implemented one-window embedded review architecture:
  - removed runtime dependency on a dedicated response-review BrowserWindow in workflow orchestration,
  - added main-window review entry/exit + stream events (`enter-review-mode`, `exit-review-mode`, `review-response-update`, `review-response-complete`),
  - added review layout IPC (`set-review-window-layout`) with compact/expanded synchronization event (`review-layout-updated`).
- Fixed embedded-review first-turn streaming/prompt regression for non-deferred runs:
  - workflow now enters review mode before firing renderer-side `process-template-background` requests,
  - first-turn user prompt is retained in pending transcript state and assistant deltas render incrementally,
  - renderer chat stream rendering now tolerates assistant-only pending deltas if request-message state is temporarily missing.
- Refactored main renderer to support unified chat UI modes (`main`, `review-compact`, `review-expanded`) inside `src/renderer/app.js`.
- Added embedded-review controls in main shell:
  - header `Expand/Compact` toggle,
  - sticky bottom `Replace` action bar (no `To App` and no in-app `Close`),
  - send button now switches to `Stop` during streaming and invokes `cancel-response-streaming`.
- Migrated review behaviors into main renderer state:
  - deferred first-send flow with captured-text prefill,
  - resumed conversation hydration from persisted turns,
  - review-target streaming update/completion rendering,
  - review-mode attachment handling (file picker + drag/drop) and follow-up requests.
- Preserved OS close behavior as tray-hide without forced stream cancellation to keep in-memory review sessions resumable on reopen.

- Implemented deterministic streaming auto-follow scrolling across both chat surfaces:
  - main-window chat now scrolls the real viewport container (`#chatContainer`) to bottom on send, stream updates, and stream completion,
  - response-review chat now follows bottom throughout active streaming and snaps to bottom on completion even when the user had scrolled up before sending.
- Updated response review default message behavior to read-first mode:
  - latest assistant messages now open in Read mode by default (no auto-enter edit on open or after stream completion),
  - message editing remains available only through explicit per-message edit toggle actions.
- Implemented resumable `To App` redirection from response review to main chat:
  - response review now sends redirect context payload on `open-main-window` (`conversationId`, fallback `templateId`/`templateName`),
  - main process/workflow now forwards a targeted renderer redirect event (`open-conversation-in-main`) after restoring/focusing the main window,
  - main renderer now reuses history conversation-open flow for direct chat hydration and composer focus,
  - missing/deleted chat fallback now opens the related tool chat context and shows a notification.

- Fixed markdown list indentation regression in both chat surfaces by adding explicit markdown list spacing rules to `src/renderer/styles.css` and `src/renderer/response-review.css` (`ul/ol` left padding, `li` spacing, nested list spacing).

- Converted response review from modal-like behavior to a standalone desktop window:
  - switched review window to native OS chrome and normal window stacking (`frame: true`, `alwaysOnTop: false`),
  - made response review visible in taskbar (`skipTaskbar: false`) and resizable with minimum dimensions,
  - aligned OS close controls (`X` / `Alt+F4`) with the existing in-app `Close` workflow path using guarded close handling to avoid recursive close loops,
  - updated review shell CSS to fill the full window client area instead of centered modal framing.

- Restyled the Template Edit and Template Catalog modals plus the Template Selector window to Direction C mock-C style while preserving existing behavior and IPC contracts.
- Added scoped modal CSS overrides under `.modal-root #templateModal` and `.modal-root #catalogModal` to enforce opaque layered surfaces, explicit typography, and preserved content scrolling in dark/light themes.
- Refreshed `src/renderer/template-selector.css` to an opaque mock-C token system (container/cards/inputs/buttons/selects/active states) without changing selector HTML structure or JS keyboard/mouse logic.
- Follow-up template modal parity pass: restructured the template modal `Advanced Features` section into explicit `Hotkey` and `Features` groups and tightened hotkey/checkbox/action-button styling to align with the compact mock presentation, while preserving all existing control IDs and handlers.
- Updated template catalog button logic to mock semantics: cards now show `Installed!` for templates already present in tools and `Install` for not-yet-installed templates, with installed buttons rendered disabled and catalog state refreshed after template changes.
- Fixed catalog installed-state labeling bug: replaced state-module template lookup with live `getTemplates` IPC cache refresh on catalog open, on install, and on `templates-changed`, so `Installed!/Install` button text now reflects current palette state reliably.
- Added template-name uniqueness enforcement in `electron/database.js` (case-insensitive + trimmed) for add/update operations so duplicate tool names are rejected app-wide.
- Updated catalog installed identity to name-only and changed installed action rendering from button to a green `Installed!` status label style.

- Refactored response review modal to match Direction C C3 chat surface:
  - replaced single-response textarea/read-view layout with transcript-style chat messages and C3 context/composer structure,
  - kept existing footer workflow actions (`Replace`, `To App`, `Close`) and existing IPC/query contracts,
  - removed review-specific top response toolbar/header controls,
  - added per-message transcript toolbar actions (edit/read toggle + copy) in review chat,
  - updated default review edit behavior: when `allowReplace=1`, newest assistant message auto-enters edit mode on open and after each completed assistant turn; when `allowReplace=0`, all messages default to read mode while edit controls remain available.
- Fixed response-review composer parity gaps introduced during C3 migration:
  - composer input now explicitly uses Inter typography,
  - toolbar now keeps `Attach`, `Params`, and `Web` buttons visible with model selection added after these controls,
  - model selection now uses the same custom pill/dropdown UI pattern as main chat (no native `<select>`),
  - params popover keeps working even when a tool has no placeholders and shows `No parameters for this tool.` instead of hiding the `Params` button.

- Updated template context feature-chip rendering in `src/renderer/app.js`:
  - tool feature support is now resolved from template metadata (explicit `supportedFeatures`/`supported_features` when present, with compatibility fallback to existing boolean fields and template hotkey),
  - tools with at least one supported feature now render the full chip set (`Chat`, `Screenshot`, `Web Search`, `Shortcut`) with active/inactive styling,
  - tools with no supported features now render only a `Basic` fallback chip,
  - shortcut chips now use active styling when a valid template hotkey is present.
- Updated main-window empty chat-state shortcut guidance to use the active global hotkey dynamically (rendered as keycaps) instead of a hardcoded `Ctrl+Space`.
- Added app-shell `hotkey-updated` event handling so shortcut changes from Settings immediately refresh both the top-right hotkey chip and the empty-state shortcut hint.
- Added a main-window menubar theme switcher (`Light`/`Dark`) so users can toggle color mode directly from top-right chat UI without opening Settings.
- Wired header theme switching to existing persisted appearance IPC (`set-app-theme`) and synchronized button state updates on runtime theme broadcasts.
- Added main-window composer autosize behavior for `#detailComposerInput`: the textarea grows automatically while typing up to 10 visible lines, then remains capped and enables vertical scrolling for overflow content.
- Added main-window message edit autosize behavior for `.chat-msg-editor`: edit-mode textareas now grow while typing up to 10 visible lines, then remain capped and enable vertical scrolling for overflow content.
- Updated main-window C3 composer visual parity:
  - enforced non-resizable composer textarea presentation and added focus border highlight on `.panel-composer-input-box:focus-within`,
  - aligned sidebar footer action button styling (`New Tool`, `Library`) to transparent dotted-outline treatment and added the library book-stack icon label.
- Fixed params popover anchoring in main chat so the overlay appears above and horizontally centered to the `Params` button instead of drifting to the right.
- Fixed sidebar collapse/expand scroll stability by preserving tool/history list scroll positions across state changes and reducing the collapse handle hit-area to a bounded vertical segment so it no longer blocks sidebar list scrolling.
- Updated sidebar collapse affordance visibility and placement: moved toggle into the `Tools/History` row and made its background always opaque while preserving non-overlapping tab click targets.
- Kept main-window sidebar pinning strict single-pin via `default_template_id` (matching `tryRunPinnedDefaultTemplate` in main process), and render the pinned default tool at the top of the list.
- Updated sidebar tool-row metadata rendering to show shortcut labels in a consistent right-aligned slot and only when shortcut values are valid display strings.
- Updated sidebar tool-row action visibility so pinned-star icons remain visible even when rows are not hovered or selected.
- Updated sidebar tool-row action visuals to match the C3 mock using inline SVG pin/edit icons and adjusted visibility behavior: pin is shown on hover/active and always when pinned, edit is shown only on hover/active.
- Updated sidebar history item rendering to remove chat text snippets and show compact metadata in C3 style (`timestamp · model`) while keeping row click and delete interactions unchanged.
- Restored main-window history real-time sync in `src/renderer/app.js` by wiring renderer subscriptions to `onInteractionCreated` and `onInteractionUpdated`.
- Added conversation-aware local history upsert logic in main renderer state (`conversation_id`, `turn_index`, interaction-id preference) so new chats and updates appear instantly without waiting for app restart.
- Added search-mode guard for event-driven history sync: active queries now trigger `refreshHistoryList(activeHistoryQuery)` instead of local upserts to keep search results consistent.
- Fixed unified review hotkey conversation reuse regression by threading explicit invocation intent through hotkey -> workflow -> renderer:
  - hidden/tray hotkey launches now force a new conversation every time,
  - visible main-window hotkey launches now reuse the currently opened chat context,
  - review enter/background handlers now apply the intent before request dispatch to avoid state-order races that could hide prior messages in the chat surface while history still contained them.
- Restored parameter-change auto-rerun parity after the unified review redesign:
  - changing `Params` after chat start now immediately re-dispatches the initial prompt with updated parameter values in both main chat and embedded review modes,
  - renderer now tracks one first-turn input seed per active chat and reuses it for reruns (`src/renderer/app.js`),
  - history/resume hydration now reads first-turn `input_text` as rerun seed when available and surfaces a safe user-visible error for legacy chats where required original input cannot be reconstructed.
- Fixed unified main-chat rerun transcript consistency in `src/renderer/app.js`: parameter reruns no longer clear `detailMessages` before send, so reruns append as new turns and stay aligned with conversation history.
- Fixed follow-up transcript loss regression in the unified renderer: `finalizeStreamedTurn` no longer replaces full chat history from `pendingRequestMessages` and now safely appends streamed turns to existing `detailMessages`, preventing earlier turns from disappearing after second sends.
- Added send-time conversation rehydration fallback for renderer state: when local transcript is empty but a conversation id exists, follow-up send paths now restore `detailMessages` from `getInteractionConversation` before composing request messages, resolving UI-only first-turn replacement while history already contains full turns.
- Fixed parameter-rerun attachment drift in `src/renderer/app.js`: rerun requests now prefer a preserved first-turn attachment snapshot and no longer depend on cleared/mutable composer attachment state.
- Implemented path-based local attachment caching with lazy send-time resolution:
  - renderer now stores local uploads as file references (path + metadata) instead of immediate data URLs,
  - added main/preload IPC bridge (`resolve-attachment-file`) that validates and converts referenced image/PDF files to data URLs only when a request is sent,
  - screenshot/IPC attachments remain inline data URLs and continue to work without filesystem paths.
- Parameter reruns now resolve attachments strictly from first-turn cached entries, so reruns no longer accidentally reuse live composer attachments.
- Implemented Settings modal redesign to Direction C mock style with:
  - in-modal sidebar navigation + scrollable settings content layout,
  - section nav click-to-scroll and active-item sync on manual content scroll,
  - preserved functionality for Hotkey, Startup, Appearance, OpenRouter, Provider Model Overrides, LLM Parameters, Import / Export, and History Cleanup.

### March 2026

- Implemented Direction C C3 main-window redesign as a unified chat-centric shell:
  - removed renderer split workspace (`tools palette` + separate detail pane) in favor of one persistent chat view,
  - app now defaults to first tool context on launch and opens in empty-chat state,
  - deprecated tile-view entry paths in main-window markup/state logic.
- Reworked sidebar IA to match mock behavior:
  - added `Tools`/`History` tabs in sidebar,
  - added tool-row inline actions (`pin default`, `edit`),
  - added tools footer actions (`+ New Tool`, `Library`),
  - persisted sidebar collapsed state across session.
- Added unified template context panel behavior in main chat:
  - displays prompt template preview + mode/shortcut tags,
  - default expanded in empty chat,
  - auto-collapses after first send/receive,
  - manual toggle state overrides auto behavior and persists for session.
- Added empty-state guidance caption between context panel and composer, auto-replaced by message transcript on first message.
- Added in-place transcript controls in main chat:
  - default message rendering is sanitized markdown read mode,
  - per-message edit/read toggle switches one message at a time to raw markdown textarea,
  - per-message copy action via clipboard IPC.
- Added in-place composer controls to match mock:
  - attachment button and chip list,
  - parameters popover using prompt parameter parsing with per-template persistence,
  - per-session web-search toggle override without mutating template settings.
- Updated `src/renderer/index.html`, `src/renderer/styles.css`, `src/renderer/app.js`, and `src/renderer/modules/dom.js` to support the redesigned structure and interactions.

- Refactored main renderer composition to decouple overlays from the main shell:
  - moved onboarding/settings/template/catalog modal markup out of `src/renderer/index.html` into dedicated partial files under `src/renderer/modals/`,
  - added renderer bootstrap partial injection (`loadModalPartials`) before modal module setup,
  - added whitelisted partial-loading IPC bridge (`get-renderer-partial`) in preload/main.
- Split main-window and overlay styling into separate files:
  - `src/renderer/styles.css` now contains main workspace styles,
  - new `src/renderer/modals.css` contains modal/onboarding/provider-popover/notification styles under `.modal-root` scope for cross-surface isolation.
- Updated notification rendering to mount under `#modalRoot`, keeping notification styling within the modal-layer stylesheet boundary.
- Applied a targeted rollback in `src/renderer/styles.css` to restore pre-redesign modal visuals (`Settings`, `Template`, `Catalog`, onboarding overlay, notifications) using HEAD-equivalent modal/form/settings/catalog selectors while keeping the new tools-first main-window layout unchanged.
- Added a parity hotfix for modal visuals in `src/renderer/styles.css`: light-theme modal containers are now opaque white again and checkbox rows in modal forms were fixed by resetting `.form-group input[type="checkbox"]` away from full-width input styling.
- Updated bundled prompt templates to replace `Output format:` clauses with `Reply with:` instructions for clearer model behavior.
- Removed numbered output scaffolding from `Reply with:` prompt instructions across the catalog so templates no longer bias model responses toward numbered lists.
- Replaced `Reply with:` bullet lists with sentence-form guidance across templates to reduce response list formatting and keep instructions conversational.
- Added a new `Requirements Spec Builder` template with a `{{Format: Traditional specification, User story}}` parameter to generate either classic requirement specs or user-story-based specs from free-text task descriptions.
- Replaced hardcoded startup templates with JSON-driven first-launch seeding from the bundled prompt catalog (`seedOnFirstLaunch`).
- Added explicit catalog template flags (`allowPreSendInput`, `enableWebSearch`) across the library and wired seeding to persist them into `allow_pre_send_input` and `enable_web_search`.
- Replaced the template selector title with a full-width search field for faster template lookup.
- Added live template filtering in the selector modal using case-insensitive partial matching on template names.
- Updated selector keyboard handling so Left/Right arrows keep native caret movement in the focused search field while Enter, Escape, and Ctrl/Cmd+D continue to operate on the current filtered selection.
- Redesigned the response review follow-up composer into a single chat-style input shell with in-composer controls (plus attachment button and icon-only send button).
- Added an Edit/Read mode toggle in the response review modal so users can switch between raw editable markdown and rendered read-only output.
- Added sanitized markdown rendering in response review Read mode, covering headings, bold/italic, ordered/unordered lists, inline code, and fenced code blocks.
- Unified response-view state in response review so streaming updates and manual edits share one raw text source and mode switches do not alter content.
- Updated deferred pre-send UX so captured selection is prefilled into the initial input box and becomes fully user-editable before first send.
- Removed hidden deferred initial input merge behavior; first deferred send now uses only the visible initial input content.
- Added conversation-threaded history persistence (`conversation_id`, `turn_index`).
- Grouped history UI by chat with turn-level detail rendering.
- Added conversation-level history deletion.
- Updated response review modal close labeling (`Cancel` -> `Close`) and close behavior so completed responses remain `completed` in history when review is closed.
- Added unified pre-send input template mode (`allow_pre_send_input`) with DB backfill from legacy image/PDF flags.
- Added per-template Screenshot mode (`allow_screenshot_input`) with template modal checkbox and DB persistence.
- Added Windows snipping overlay (`electron/screenshot-capture.js`, `src/renderer/snip-overlay.*`) with adjustable area selection and confirm/cancel controls.
- Hotkey/template runs for screenshot-enabled templates now execute snipping first, attach the screenshot automatically, and then either send immediately or defer to chat/pre-send flow based on existing rules.
- Added response-review bootstrap attachment hydration so workflow-injected screenshots appear as standard attachment chips before first send.
- Added catalog safety hardening: prompt-library loader now sanitizes template entries and normalizes `allowScreenshotInput` before merge/cache, and catalog add flow rejects invalid entries.
- Extended bundled prompt library metadata so every template now declares `allowScreenshotInput` explicitly (default false, screenshot bug-report template true).
- Fixed snipping overlay action controls: Confirm/Cancel buttons are now reliably clickable (toolbar event isolation + z-order corrections).
- Updated initial-send gating so screenshot-only runs can send without typed text: non-chat flows no longer defer when a screenshot attachment exists, and deferred `{{input}}` validation accepts attachment presence.
- Initial prompt composition now uses selected text + typed input and supports `{{input}}` replacement or append-at-end behavior.
- Follow-up sends now allow optional image/PDF attachments while requiring explicit follow-up text.
- Added sidebar template-card play button for direct per-template execution from the main window.
- Play flow now opens response review in deferred pre-send mode for all templates and bypasses template selector.
- Added response review launch flag `allowReplace`; play-origin sessions disable Replace while hotkey-origin sessions keep Replace enabled.
- Updated hotkey workflow: when no text is captured, initial send is deferred for every template and user input is collected from the prompt field before first request.
- Updated hotkey default-template path: empty-capture launches now also apply pinned default template resolution, skip selector when available, and still defer initial send until user input.
- Fixed response review close-button hit testing by moving drag region from container-wide to header-only, matching close-button behavior with other modals while keeping window dragging.
- Added optional per-template global hotkeys with direct execution path (skip selector) and deferred-input compatibility.
- Added centralized `HotkeyManager` that owns all `globalShortcut` registration, unregistering, conflict detection, and re-sync lifecycle.
- Added hotkey conflict enforcement in both directions: main hotkey vs template hotkeys and template hotkey vs main/other templates.
- Added template-modal hotkey record/clear controls and template-list hotkey badge rendering.
- Corrected the Settings hotkey hint to `Ctrl+Space` so UI guidance matches the actual default global shortcut.
- Added default template-hotkey auto-assignment (`CommandOrControl+1..5`) during template creation when no explicit template hotkey is provided.
- Added startup hotkey backfill that assigns remaining free `CommandOrControl+1..5` shortcuts in DB sidebar order while preserving existing template hotkeys.
- Normalized OpenRouter HTTP error formatting so API failures now surface readable messages rather than raw JSON payloads.
- Added user-friendly handling for OpenRouter credit failures (HTTP 402 and related budget text), including token-limit guidance and a `Connect OpenRouter` notification action.
- Replaced prewarmed best-model/provider resolution with router-based model selection: free requests now use `openrouter/free`, and provider shortcuts use `openrouter/auto` constrained by provider allowlists.
- Updated model selection defaults/options to treat legacy `openrouter/auto` as `openrouter/free` for backward compatibility.
- Preserved real-model history accuracy by keeping streaming model metadata propagation so interaction records store the actual executed model.
- Added startup dynamic provider prewarm from OpenRouter `/v1/models` with in-memory provider routing state for text and image-capable selection paths.
- Added provider model filtering to exclude `pro`, `max`, `large`, and `audio` variants before recency and price ranking.
- Added deterministic provider selection from top-10 newest models sorted by `pricing.completion`: primary index `4`, fallback index `5` (or last available).
- Added vision-aware provider routing using attachment modality detection, with automatic text-model fallback when no vision-capable picks are available.
- Added OpenRouter model fallback payload support by passing ordered fallback IDs through the `models` request field while preserving existing plugin behavior.
- Added runtime degradation path to `openrouter/auto` plus provider allowlist when startup prewarm has no usable provider picks.
- Replaced static `openrouter/free` routing with startup-prewarmed concrete free-model selection.
- Added free-model selection strategy based on maximum `context_length` (primary) and second-maximum `context_length` (fallback), with tie-breakers by `created` desc then `id`.
- Restricted free candidate pool to models where `pricing.completion` is numeric zero, with safe fallback back to `openrouter/free` when no eligible free picks are available.
- Added provider-level model override persistence (`provider_model_overrides`) with automatic-mode fallback semantics.
- Added Settings UI for provider model overrides (`Free Models`, `OpenAI`, `Anthropic`, `Gemini`, `Mistral`, `Llama`, `Qwen`) using a grid popover picker and `Automatic`/`Specific` mode control.
- Simplified provider override settings UX: each provider row now opens one popover that includes `Automatic` as the first option, removing the separate `Automatic`/`Specific` dropdown.
- Added startup override validation against the global OpenRouter model list, auto-clearing removed models back to automatic mode.
- Added OpenRouter model catalog IPC for Settings (`max 30 newest per provider`, `max 30 newest free`) plus live renderer update broadcasts.
- Updated routing precedence so explicit provider override IDs route directly, while automatic mode continues using dynamic prewarm and existing fallback paths.
- Added history `Resume Chat` action in main-window detail panel.
- Added conversation resume workflow path that restores `conversation_id`, `turn_index`, latest response, and last-used model in response review.
- Added response-review conversation hydration from persisted turns so follow-up prompts include prior user/assistant context after reopening a closed chat.
- Added ordered conversation retrieval API (`getInteractionsByConversationId`) plus IPC methods for conversation fetch/resume.
- Resume-from-history now hides the main window into tray while the response modal is active.
- Added centralized external-link navigation guards on Electron `webContents` so response hyperlinks open in the OS default browser and no in-app popup/window navigation is allowed.
- Added response-review markdown link click interception in Read mode to route links through the existing trusted `open-external-url` IPC flow.
- Updated response review composer so image/PDF attachment controls are always available for every chat turn, independent of template pre-send input mode.
- Added a response review session-level web-search toggle button near model/parameter controls, with template-default initialization only for first deferred sends and follow-up-default-off behavior (including reset to off after each completed turn) while still allowing manual per-send overrides.
- Added response review composer drag-and-drop support for image/PDF attachments with shared file-processing logic across drag-drop and file-picker flows, plus active drop-zone UI highlighting.
- Added main-process free-model health probe service (`electron/openrouter-free-probe.js`) that runs outside workflow/history and measures free-model health with context-first winner ranking.
- Added free probe candidate cap configuration with default `FREE_PROBE_MAX_MODELS=10`, plus `FREE_PROBE_TIMEOUT_MS` and optional `FREE_PROBE_VERBOSE_LOGS`.
- Updated `openrouter/free` automatic routing precedence: fresh probe winner -> prewarm largest-context primary/fallback -> `openrouter/free` router fallback.
- Added event-driven free probe triggers (startup, failure/cancellation reprobe) with structured correlation-aware logs and no prompt/response payload logging.
- Updated free probe candidate filtering to exclude OpenRouter router aliases (`openrouter/free`, `openrouter/auto`) so probing only targets concrete free models.
- Added startup hydration of persisted free probe winner so pre-probe requests can route to last known healthy free model.
- Added startup invalidation of cached free winner when latest OpenRouter model catalog no longer includes it.
- Added persistence of newly selected probe winner (`best_free_model_id`) after successful free probe runs.
- Updated healthy free-model probe ranking precedence to `context_length` desc, then latency asc, then `created` desc, then `id` asc.
- Added hybrid history search implementation with dedicated `electron/history-search.js` service combining FTS5 primary ranking and fuzzy fallback scoring.
- Added SQLite migration support for `interactions_fts` plus sync triggers for interaction insert/update/delete.
- Added main/renderer IPC bridge for history search (`search-interactions`) and debounced history search input in the main window.
- Added Settings modal `History Cleanup` controls with preset ranges (`7/30/90 days`) and a custom date-range mode (`from`/`to`).
- Added mandatory preview/confirmation flow for history bulk delete showing matched chat count before deletion.
- Added new main/preload IPC endpoints for period cleanup: `preview-delete-interactions-by-period` and `delete-interactions-by-period`.
- Added DB helpers to resolve chats by latest-activity timestamp and perform transactional conversation-set deletion with returned interaction/chat counts.
- Added Settings `Import / Export` controls with scope selection (`Templates`, `History`, `Templates + History`) and progress/result feedback.
- Added local file picker/export/import IPC endpoints: `pick-export-file`, `pick-import-file`, `export-app-data`, `import-app-data`.
- Added versioned local sync format export (`promptcatcher.sync`, version `1`) with envelope fields `format`, `version`, `exportedAt`, `appVersion`, `metadata`, and `data`.
- Added transactional import engine with strict payload validation and selective scope handling.
- Added template import dedupe by `name + prompt`.
- Added history import duplicate/collision handling keyed by `conversation_id + turn_index`:
  - same normalized content -> duplicate skipped
  - different normalized content -> collision skipped and reported
- Added `history-imported` refresh event so history UI rehydrates immediately after successful history imports.
- Refactored import/export orchestration into dedicated module `electron/app-data-transfer.js` so `electron/database.js` remains SQL-focused.
- Added build-time SQLite FTS verification script (`scripts/verify-sqlite-fts-build.js`) and release workflow gate to fail packaging when FTS5 prerequisites are missing.
- Pinned `better-sqlite3` to exact version `9.6.0` to keep release dependency resolution deterministic.
- Added app-wide light/dark theming with persisted `ui_theme` setting and default migration to `light` for all users.
- Added Settings `Appearance` section with immediate theme switching (`Light`/`Dark`) and main-process IPC broadcast for live cross-window updates.
- Refactored `src/renderer/styles.css`, `src/renderer/template-selector.css`, and `src/renderer/response-review.css` to token-based theme variables with light defaults and dark overrides.
- Added renderer theme utilities and startup theme hydration/subscription in main window, template selector, and response review windows.
- Refactored main window into a tools-first workspace layout with a collapsible left rail (`Tools` / `History`) and tools palette default landing view.
- Replaced tile run/edit controls with detail-first behavior: clicking a tile opens tool detail, where chat can start immediately and edits are handled in a side drawer.
- Added left-rail history list + search rendering and inline conversation continuation from history into tool-detail chat surface.
- Added inline main-window chat streaming flow backed by existing LLM orchestration/history persistence, with new targeted stream events (`main-response-update`, `main-response-complete`).
- Added stream-target metadata (`streamTarget`) to request routing so the same backend flow can stream either to response-review modal or main-window inline chat.
- Added settings deep-link support (`openSettingsModal({ section })`) and wired top-level Connect Status to open the OpenRouter settings section directly.
- Updated response-review footer wording from `Open History` to `To App` while preserving existing behavior.
- Stabilized post-redesign main-window UI after regression testing:
  - restored visible deterministic icons for rail toggle/settings/pin controls (removed placeholder `?` glyphs),
  - replaced tool-detail side edit drawer with inline description-area edit mode (`Save`/`Cancel`) to avoid stuck drawer behavior,
  - reintroduced conversation delete action in left-rail history list using existing conversation-delete IPC,
  - fixed tools grid responsiveness and overflow clipping so all tools remain reachable on common window sizes,
  - restored main-window tile/composer typography and input styling toward previous baseline while keeping tools-first IA.
- Simplified tool-detail editing model and summary view:
  - removed inline detail edit/delete controls and routed detail `Edit` to the shared template modal (`openEditModal`),
  - replaced disabled mode toggles with read-only metadata badges in detail summary,
  - clamped prompt preview to a 2-line excerpt in detail summary before first message,
  - hardened detail layout rows so composer remains visible in expanded and collapsed rail states.
- Fixed post-redesign detail/rail visibility regressions:
  - added explicit `[hidden]` CSS enforcement so `Tools` tab no longer shows the `History` panel content,
  - removed summary-pane scrollbar gutter artifact on the right side by disabling container scroll there,
  - preserved overflow handling by enabling scroll on detail chat messages and detail view container fallback.
- Improved history-mode usability in tools-first workspace:
  - `History` tab now keeps/opens detail view so prompt composer remains visible while browsing history,
  - history conversation open flow now preserves `History` rail selection,
  - rail history list scrolling was hardened with explicit bounded container overflow rules.
- Simplified left-rail behavior to history-only:
  - replaced dual rail tabs (`Tools`/`History`) with one `Tools` navigation button plus always-visible history list,
  - removed renderer rail-mode switching paths and history-tab orchestration logic,
  - retained `Tools` navigation entry point while keeping tool cards out of the rail.
- Fixed follow-up layout regressions from history-only rail:
  - restored independent rail history scrolling using bounded flex containers,
  - restored pinned prompt composer visibility in detail workspace by moving overflow back to the content pane above composer.

### February 2026

- Migrated to OpenRouter API streaming (removed WebView automation).
- Added OpenRouter API key storage via Electron safeStorage.
- Added model selector with best-free and provider shortcuts.
- Added interaction history list + detail view.
- Added attachment support for image/PDF templates.
- Added web search toggle per template.

### January 2026

- Default template pinning (skip selector).
- Prompt parameter placeholders and UI dropdowns.
- Shared debug logging for modal windows.
- Response review modal replaces loading spinner.
- Template catalog UI added.

## What Works

- Global hotkey capture and reliable clipboard automation.
- Workflow shell with template selector modal + standalone response review window.
- OpenRouter streaming requests with abort and retries.
- Model selection and provider resolution.
- Template CRUD and parameter placeholders.
- Optional image/PDF input and web search per template.
- Interaction history stored in SQLite.
- History conversations can be resumed after close with full follow-up context continuity.
- System tray integration and background operation.

## Known Gaps

- Automated coverage is still limited; free-model probe ranking now has dedicated unit tests.
- No hosted backend routing tier yet.

## Next Steps

1. Optional backend routing for free/paid tiers.
2. Cross-platform automation research.

## Historical Note

PromptCatcher used WebView automation for ChatGPT/Gemini during 2025. It was replaced in February 2026 by direct OpenRouter API calls for reliability and streaming.
