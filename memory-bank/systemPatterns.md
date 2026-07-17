# System Patterns: PromptCatcher

## Architecture Overview

PromptCatcher uses a standard Electron split between main and renderer processes.

```
+-----------------------------+
| Main Process (Node.js)      |
| - Window and tray control   |
| - Hotkey manager (global + per-template) |
| - Clipboard automation      |
| - OpenRouter streaming      |
| - Model resolution/cache    |
| - Database (SQLite)         |
| - Workflow orchestration    |
+--------------+--------------+
               |
               | IPC via preload.js
               v
+-----------------------------+
| Renderer Process (UI)       |
| - Templates + catalog UI    |
| - History and details        |
| - Settings and onboarding    |
| - Template selector modal    |
| - Embedded review modes in main window |
+-----------------------------+
```

## Key Components

### 1. Main Process (`electron/main.js`)

Responsibilities:

- Create and manage windows (main, template selector).
- Delegate all shortcut registration/validation/dispatch to `hotkey-manager`.
- Coordinate workflow state and modal lifecycle.
- Own the AI provider integration layer and model resolution.
- Store templates, settings, and interactions in SQLite.
- Attach global `webContents` external-link guards (`setWindowOpenHandler` + `will-navigate`) so trusted `http/https` links open via the OS browser and in-app navigation/popups are blocked.

### 1a. Hotkey Manager (`electron/hotkey-manager.js`)

- Owns all `globalShortcut` registration and unregistration.
- Registers one main global hotkey and optional per-template hotkeys.
- Validates hotkey conflicts before persistence (main vs template, template vs template).
- Routes shortcut triggers:
  - main shortcut -> pinned-default-or-selector workflow
  - template shortcut -> direct template execution (selector bypass)
- Supports suspend/resume for recording flows in renderer.

### 2. Workflow Manager (`electron/workflow-manager.js`)

- Orchestrates template-selector workflow plus embedded review-mode transitions in the main window.
- Starts background LLM requests and streams updates to main renderer surfaces (`main` and `review` targets).
- Handles cancellation and replace text actions while keeping a single-window lifecycle.
- Supports history-driven conversation resume that restores conversation metadata into embedded review mode.
- Creates interaction history entries and updates them during streaming.
- Hardens request execution by synthesizing a fallback single user message from `promptText` whenever an invocation arrives without an explicit `messages` array, keeping hotkey/background and typed UI request shapes functionally aligned.

### 3. Database (`electron/database.js`)

Tables:

```
templates:
  id, name, prompt, template_hotkey,
  allow_pre_send_input, allow_image_input, allow_pdf_input, enable_web_search,
  created_at, updated_at

settings:
  key, value, updated_at

interactions:
  id, conversation_id, turn_index,
  template_id, template_name, model,
  prompt_text, input_text, response_text,
  status, error, created_at, updated_at
```

- Assigns default template hotkeys from `CommandOrControl+1` to `CommandOrControl+5` when templates are saved without explicit hotkeys.
- Backfills missing default numeric template hotkeys on startup in DB order while reserving already-used template hotkeys and the main global hotkey if it overlaps.
- Maintains an `interactions_fts` virtual table (FTS5) with insert/update/delete triggers that mirror `interactions` rows for prompt/response search.
- Exposes dedicated search-oriented DB methods:
  - `searchInteractionsFts` for ranked FTS candidates
  - `getRecentInteractionCandidatesForSearch` for bounded fuzzy fallback candidate pools
  - `getInteractionsByConversationIds` for conversation hydration after ranking
- Exposes history-cleanup helpers for period-based bulk delete:
  - `getConversationIdsByLastActivityRange` (conversation match by latest turn timestamp)
  - `executeConversationBulkDelete` (transactional count + delete by conversation id set)
- Exposes SQL-focused app-data transfer primitives consumed by a dedicated transfer service:
  - export row queries for templates/interactions
  - import index queries for template and interaction dedupe/collision checks
  - import insert statements for templates/interactions
- Sync-enabled rows now follow a tombstone pattern:
  - `templates.sync_id` is the stable cross-device identity key,
  - `templates.deleted_at` / `interactions.deleted_at` hide rows from normal reads while preserving deletion propagation,
  - `last_modified_by` records the originating client id for synced writes.
- DB now exposes sync-specific snapshot helpers and a mutation-listener hook used by the sync engine to schedule background sync after local writes.

### 4. Clipboard Manager (`electron/clipboard.js`)

- Captures selected text via native Windows automation.
- Restores clipboard contents after capture.
- Pastes edited responses back into the source application.

### 4a. Screenshot Capture Service (`electron/screenshot-capture.js`)

- Uses Electron `desktopCapturer` for full-screen capture and opens a dedicated snipping overlay window.
- Snipping overlay supports draw, move, and corner-resize region adjustments before confirmation.
- Confirmed selections are normalized into image attachment payloads used by the existing OpenRouter attachment path.
- Cancellation short-circuits workflow execution for screenshot-enabled templates.

### 5. AI Provider Client (`electron/ai-provider-client.js`)

- Sends streaming chat completions through Vercel AI SDK.
- Exposes a non-stream completion helper for lightweight orchestration passes (decision/query generation).
- Uses OpenRouter community provider with preserved OpenRouter headers.
- Preserves prior request semantics (attachments, plugin flags, temperature, max tokens, fallback models).
- Normalizes provider errors into stable OpenRouter-flavored user-facing messages.
- When AI SDK wraps provider failures in generic no-output errors, the adapter unwraps nested `cause`, `data`, and `responseBody` fields to recover the concrete provider diagnostic for UI/history surfaces.
- For streaming requests, the adapter consumes AI SDK `fullStream` rather than `textStream` so provider-originated `error` parts can be captured before the SDK collapses the outcome into a generic no-output error.
- Transient stream-status UI (for example reasoning or web-search progress) must not overwrite accumulated assistant text in the adapter; placeholder emissions are side-channel UI updates only, and `error` parts must be handled before status placeholders.
- AI SDK v6 tool-enabled first-pass search gating relies on default single-step behavior; no explicit multi-step continuation is configured because tool-call termination is required before the second-pass OpenRouter web-plugin request.
- The provider adapter now injects current-date context on every request and converts accumulated system messages into the top-level AI SDK `system` field before execution, leaving only non-system turns in `messages`.

### 5a. Web Search Orchestrator (`electron/web-search-orchestrator.js`)

- Owns adaptive web-search gating for actions with `enable_web_search`.
- Exposes a single AI SDK tool (`prepare_web_search_context`) for first-pass gating without web plugin.
- Returns the model-provided search objective as the second-pass query payload when the tool is called.
- Defaults first-pass evaluation to the selected request model (`same_model`) unless settings explicitly choose provider-auto strategy.
- First pass runs via streaming; if no tool call occurs, first-pass streamed response is final; if tool call occurs, workflow clears in-flight output and runs a second streamed request with OpenRouter `web` plugin.
- Memoizes first-pass tool decision per request so fallback retries reuse the same search plan and rerun only second-pass model attempts.
- Augments second-pass request messages with generated query guidance and plugin `search_prompt`, merging the guidance into an existing system instruction when one exists.
- Falls back safely to no-search execution if orchestration fails.

### 6. Model Routing (`electron/main.js` + `electron/ai-provider-client.js` + `electron/global-settings-manager.js`)

- Resolves models using a clean, deterministic 3-level priority system:
  1. **User Settings**: If a specific model is set or there is an override for the provider/free selection in settings overrides, use it.
  2. **Global Default JSON**: Reads the default model for the selection from the downloaded/cached `global-settings.json` file.
  3. **Auto-router Fallback**: Routes to `openrouter/free` (for free models) or `openrouter/auto` with provider filtering and cost/quality tradeoff optimization (for paid models).
- Startup initialization downloads and caches the global settings JSON file from the configured URL, skipping download if none is set.
- Startup prewarm fetches the latest OpenRouter models catalog and updates the Settings model picker options.
- Startup validation checks stored override IDs against the catalog to discard stale overrides.

### 7. Renderer Modules (`src/renderer/modules/*`)

- Template CRUD and parameter handling.
- Model selector and history UI.
- Settings modal (hotkey, API key, LLM params, history cleanup by time range).
- Template catalog modal (local file and optional remote cache).
- Main-window renderer now follows a composition-root + controller pattern:
  - `src/renderer/app.js` is startup-only wiring.
  - `src/renderer/modules/main-window/main-window-controller.js` owns runtime orchestration.
  - `src/renderer/modules/main-window/main-window-state.js` owns instance runtime state.
  - `request-session-service.js` centralizes main/review send pipelines.
  - `stream-session-service.js` centralizes main/review streaming state transitions.
  - `history-conversation-service.js` centralizes conversation build/upsert/hydration utilities.
  - `attachment-service.js` centralizes attachment normalization/build/resolution.
  - `ui-mode-controller.js` centralizes mode/session transitions and review lifecycle side effects.
  - `main-window-renderer.js` owns view-model-driven DOM presentation for main-window surfaces.
  - `main-window-event-binder.js` owns DOM + IPC listener registration/teardown lifecycle.
- Main renderer boot now loads modal partial HTML blocks (`src/renderer/modals/*.html`) into a dedicated `#modalRoot` container before modal listeners initialize.
- Response review markdown Read mode intercepts anchor clicks and forwards URLs to main-process external opener IPC.
- History module now supports debounced live query input and uses `search-interactions` IPC for non-empty query search.
- Main-window shell now follows a tools-first workspace pattern:
  - left rail with one `Tools` navigation button and persistent history list/search (no rail mode switching)
  - tools palette grid as default landing surface
  - tool detail workspace with inline chat + read-only summary metadata before first send
  - detail `Edit` action delegates to the shared template modal flow (`openEditModal`) instead of inline editing
  - menubar left-side new-chat icon starts a fresh chat for the currently active action by reusing `openToolAsNewChat` (same behavior as sidebar action click)
- Model selection in renderer now uses shared selection helpers (`src/renderer/modules/models.js`) that update state + picker UI and emit a window-level synchronization event (`model-selection-updated`) consumed by other UI surfaces (for example params popover model row).
- Streaming transcript rendering now enforces deterministic bottom-follow behavior:
  - main chat scroll targeting uses `#chatContainer` (with `#chatMessages` fallback) instead of message-list-only scrolling,
  - response review auto-scrolls to bottom for every streaming render tick and on stream completion.
- Main-window sidebar tool ordering uses strict default-template pin semantics (`default_template_id`): the pinned default row is rendered first in `src/renderer/app.js`, and star toggles map directly to `get-default-template-id` / `set-default-template-id`.

### 8. History Search Service (`electron/history-search.js`)

- Owns history search orchestration as a dedicated module.
- Performs query normalization/tokenization, FTS query building, fuzzy fallback scoring, and score-based merge/ranking.
- Produces conversation-ranked matches and conversation-id-based hydration payloads for renderer consumption.

### 9. App Data Transfer Service (`electron/app-data-transfer.js`)

- Owns app-data export/import envelope logic, validation, and merge behavior.
- Uses `TemplateDatabase` query/insert methods for persistence.
- Enforces duplicate/collision handling rules during history import (`conversation_id` + `turn_index` key).

### 10. Sync Engine (`electron/sync-engine.js` + `electron/google-drive-sync-provider.js`)

- Sync is implemented as JSON snapshot sync in Google Drive `appDataFolder`, not raw SQLite file sync.
- `google-drive-sync-provider.js` owns Google OAuth PKCE, encrypted refresh-token storage, manifest/snapshot reads, and optimistic uploads.
- `sync-engine.js` owns:
  - sync status state,
  - one in-process sync mutex,
  - debounced scheduling from DB mutation events,
  - pull/merge/push flow with one revision-conflict retry,
  - boot/resume/manual/quit trigger behavior.
- Remote merges apply snapshot rows into the live DB without closing the shared SQLite handle, preserving long-lived services and IPC handlers.

## Workflow Flow

```
Select text -> hotkey
  -> default template? run now : open selector
  -> template selected
  -> invocation context decides chat routing:
     - if main window was hidden/tray, force a new conversation id
     - if main window was visible, reuse current opened chat context
  -> main window sends OpenRouter request
  -> main window enters embedded review mode
  -> streaming updates to review surface in main window
  -> user edits response
  -> replace text OR continue in expanded main layout
```

If a template enables pre-send input, embedded review mode opens first so typed input and optional attachments can be added before the initial request is sent.

If a chat is reopened from history, workflow opens embedded review mode with resume flags and the renderer hydrates prior turn messages from persisted interactions so follow-up sends continue the same chat thread.

If a template enables screenshot mode, workflow performs screenshot selection before initial send/deferred-input evaluation and injects the confirmed image into initial attachment state.

If a template enables web search, workflow now runs adaptive orchestration before model execution:
  - run first pass with AI SDK tool-calling and no web plugin,
  - if tool is not called, return first-pass response directly,
  - if tool is called, reuse the tool objective as the query and run second pass with plugin enabled.

## IPC Surface (high level)

- Templates: `get-templates`, `add-template`, `update-template`, `delete-template`.
- Renderer partial loading: `get-renderer-partial` (whitelisted modal partial HTML retrieval for main-window overlay composition).
- Settings: `get-hotkey`, `update-hotkey`, `get-llm-settings`, `set-llm-params`, `set-selected-model`, `get-provider-model-overrides`, `set-provider-model-override`, `get-provider-model-catalog`.
- Appearance: `get-app-theme`, `set-app-theme`, plus renderer broadcast event `app-theme-changed`.
- Provider override settings UI uses one popover picker per provider row; selecting `Automatic` clears the stored override (`null` IPC payload), and selecting a model persists that model id.
- Workflow: `template-selected`, `response-update`, `response-complete`, `replace-text-and-close`, `cancel-response-streaming`, `set-review-window-layout`.
- Embedded review lifecycle events: `enter-review-mode`, `exit-review-mode`, `review-response-update`, `review-response-complete`, `review-layout-updated`.
- `open-main-window`, `close-response-review`, and `get-response-review-bootstrap` remain available for backward compatibility but are deprecated for renderer usage.
- Main-window redirect event: `open-conversation-in-main` (workflow -> main renderer) requests opening a specific conversation with fallback context.
- LLM requests: `llm-request`, `get-openrouter-key-status`, `set-openrouter-api-key`.
- On-demand screenshot attach: `capture-screenshot-attachment` (renderer composer -> main snipping overlay -> normalized image attachment payload).
- LLM requests now support stream targeting metadata (`streamTarget`) so streaming updates can be routed to:
  - embedded review events (`review-response-update`, `review-response-complete`)
  - main-window inline chat events (`main-response-update`, `main-response-complete`)
- History: `get-interactions`, `get-interaction-conversation`, `resume-interaction-conversation`, `delete-interaction`, `delete-interaction-conversation`, plus update events.
- History bulk delete: `preview-delete-interactions-by-period`, `delete-interactions-by-period` for time-range chat cleanup using conversation last-activity timestamps.
- History search: `search-interactions` returns `{ query, interactions, matches }` where `matches` carries per-conversation score/snippet metadata.
- App data transfer: `pick-export-file`, `pick-import-file`, `export-app-data`, `import-app-data`.

## Theme Pattern

- Main process owns persisted app theme state (`ui_theme`) through a dedicated theme settings adapter (`electron/ui-theme-settings.js`).
- Startup initializes missing theme setting to `light`, ensuring both fresh installs and upgraded existing users converge to the same default.
- Renderer windows apply theme by setting `document.documentElement.dataset.theme` to `light` or `dark`.
- Main-window menubar now exposes a dedicated theme toggle control that calls `set-app-theme` directly and updates local button state from both immediate apply and `app-theme-changed` events.
- Theme changes are event-driven: `set-app-theme` persists then broadcasts `app-theme-changed` to all open windows for live updates.

## Settings Deep-Link Pattern

- Settings modal opener now accepts an optional section identifier (`openSettingsModal({ section })`).
- Section focus uses declarative `data-settings-section` markers in settings markup and scrolls to the relevant section on open.
- Settings modal layout now follows a two-pane pattern with `settings-nav` and `settings-content`; sidebar items use `data-settings-nav-target` and active nav state syncs to manual content scrolling.

## Critical Design Decisions

### WebView automation -> OpenRouter API (February 2026)

- Reason: improve reliability, reduce UI selector breakage, enable streaming, attachments, and follow-ups.
- Tradeoffs: requires API keys and may incur model costs.

### Native Windows automation

- Reason: reliable clipboard capture and paste with precise timing.
- Tradeoffs: Windows-only, requires build tools for native module compilation.

### Selector-modal + review-window workflow

- Reason: keep users in their current app with minimal context switching.
- Tradeoffs: more window coordination complexity.
