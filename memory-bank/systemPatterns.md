# System Patterns: ActionSight

## Architecture Overview
ActionSight uses a standard Electron separation between main (Node.js/native) and renderer (Web UI) processes, communicating via preload IPC.

```
+-----------------------------------+
|       Main Process (Node.js)      |
|  - Lifecycle, Windows, OS Menu    |
|  - Database (SQLite & FTS5)       |
|  - Hotkey Manager & Clipboard     |
|  - Web Search & AI SDK Routing    |
|  - Sync Engine (Google Drive)     |
+-----------------+-----------------+
                  |
                  | IPC (preload.js)
                  v
+-----------------------------------+
|      Renderer Process (HTML/JS)   |
|  - Composition Root & Controllers |
|  - Templates & Parameters UI      |
|  - Threaded History View & Search |
|  - Settings & Connection Manager  |
+-----------------------------------+
```

## Key Components

### 1. Main Process (`electron/main.js`)
- Manages app lifecycle, tray, and window creation (main, template selector, snipping overlay).
- Orchestrates IPC routing, custom Windows titlebar frame handlers (`window-minimize`, `window-maximize`, `window-close`), and security guards (external-link blocking, context isolation).

### 2. Hotkey Manager (`electron/hotkey-manager.js`)
- Handles `globalShortcut` registration and conflict checking.
- Maps the global hotkey (`Control+Space` / `Command+Space`) and per-template numeric shortcuts.
- Suspends/resumes shortcut capture when recording hotkeys in the settings UI.

### 3. Workflow Manager (`electron/workflow-manager.js`) & AI Execution (`electron/ai-execution.ts`, `electron/ai-provider-adapters.ts`)
- **Workflow Manager** orchestrates desktop workflow transitions (template selector, active selection capture, review mode, paste-back) and SQLite interaction persistence/broadcasting, delegating all AI execution to **AI Execution**.
- **AI Execution (`AiExecutionEngine`)** is a deep TypeScript module owning model routing (`resolveRoute`), provider selection, credential resolution, streaming retries, multi-step search/fetch tool loops, citation formatting, provider-scoped cancellation (`abortActive`), and turn-1 Chat title generation (`generateChatTitle`), with zero SQLite or `BrowserWindow` dependencies.
- **Provider Seam (`electron/ai-provider-adapters.ts`)**: Two concrete `ProviderAdapter` implementations (**OpenRouter** and **ChatGPT Plan**) wrap `ai-provider-client.js` / `chatgpt-ai-provider.js`, keeping all `chatgpt:` prefix checks, billing isolation, search strategy, and title-fallback rules behind the seam.
- Supports conversation resumes by restoring message arrays and template metadata. See [glossary.md](glossary.md).

### 4. Database (`electron/database.js`)
- Manages connection and tables (`templates`, `settings`, `interactions`). (See [techContext.md](file:///D:/Projects/PromptCatcher/prompt-catcher/memory-bank/techContext.md#data-storage) for full schemas).
- Operates FTS5 virtual indexing on key columns (`prompt_text`, `response_text`, `template_name`, `model`) via `BEFORE/AFTER UPDATE` split triggers to prevent recursive database corruption.
- Emits database mutation hooks to drive the background sync engine.

### 5. Clipboard & Screenshots
- **Clipboard Manager (`electron/clipboard.js`)**: Captures selected text via native C++ (`win-automation`) on Windows or AppleScript on macOS, restores clipboard, and pastes results back.
- **Screenshot Service (`electron/screenshot-capture.js`)**: Triggers snipping overlay via `desktopCapturer` and returns normalized image payloads to the renderer.

### 6. AI Provider Client & ChatGPT Provider (`electron/ai-provider-client.js`, `electron/chatgpt-ai-provider.js`, `electron/chatgpt-account-manager.ts`)
- **ChatGPT Account Manager** (`electron/chatgpt-account-manager.ts`) consolidates host identity, atomic encrypted multi-account storage, OIDC/PKCE loopback sign-in, RS256 ID-token verification, serialized token rotation, revocation, and per-account model discovery behind injected storage, `safeStorage`, HTTP, and browser adapters. Reconnect uses the callback-issued client ID; inference requires verified identity and granted plan permission. Browser success follows validation/storage, and transient failures preserve renewable credentials. See [chatgptAuthentication.md](chatgptAuthentication.md).
- Interfaces with Vercel AI SDK v6, using `@openrouter/ai-sdk-provider` for OpenRouter models and custom `ChatGptLanguageModel` (LanguageModelV3) for `chatgpt:` models.
- Translates AI SDK prompts and tools to the OpenAI Responses API format (`POST https://api.openai.com/v1/responses`) with `store: false` and `stream: true`.
- Parses Responses SSE stream events (`output_text.delta`, `reasoning_text.delta`, `function_call`, `response.completed`, url annotations) into standard AI SDK stream parts, formatting source citations into clickable markdown links upon completion.
- Routes PDF/image media extraction through ChatGPT provider token when `chatgpt:` models are active, isolating provider credentials.
- Keeps provider billing isolated: ChatGPT requests use OAuth bearer tokens and never fail over to OpenRouter.
- Normalizes stream chunks (handling text, reasoning, and errors) and maps provider failures into descriptive errors.
- Isolates system messages to the SDK's top-level `system` option.
- Accepts request-scoped `tools`, `activeTools`, and `stopWhen` so workflow-level tool exposure can vary per pass.

### 7. Web Search Orchestrator (`electron/web-search-orchestrator.js`)
- Manages adaptive search gating for web-enabled templates.
- Evaluates search relevance via a first-pass model call. If a search query is generated, executes a second-pass query with the OpenRouter `web` plugin.

### 8. Web Fetch Stack (`electron/web-fetch-tool.js`, `electron/web-fetch-cache.js`, `electron/web-page-extractor.js`, `electron/interactive-web-capture-manager.js`, `electron/youtube-transcript-helper.js`)
- Exposes two AI SDK tools:
  1. `fetch_web_page`: Takes `{ url }` and returns a rich structured result payload (`status`, `blockedReason`, `markdown`, etc.) using the ephemeral/interactive browser extraction flow.
  2. `fetch_youtube_transcript`: Takes `{ urlOrId }` and retrieves transcripts for YouTube videos and Shorts using `YoutubeTranscriptHelper` (InnerTube player API with watch-page HTML parsing fallback) formatted as Markdown with timestamps.
- Both tools integrate with `WebFetchCache` to store extracted Markdown content locally under `userData/web-fetch-cache` with SHA-256 canonical URL hashing. Subsequent requests serve cached Markdown directly (`fromCache: true`), bypassing network requests. Features automatic LRU eviction based on file modification timestamp (`mtime`) when cache exceeds the max capacity (configurable via `WEB_FETCH_CACHE_SIZE` env var, defaulting to 50 files).
- The model-facing tool description for `fetch_web_page` must explicitly state that authentication/authorization, captcha, consent, and similar gates are handled by the host app through an embedded interactive browser rather than being treated as a hard stop.
- Implements an **Auto-Escalating Fetch State Machine** managed by the host app rather than the model:
  1. **Media Pre-Check**: Checks if the target URL resolves to a non-HTML media resource (PDF document or image via file extension or HTTP `Content-Type`). If detected, downloads the binary payload (capped at 20MB) and processes it directly via OpenRouter multimodal vision (`generateChatCompletion` with `type: 'file'` or `type: 'image'` attachment) into clean Markdown without spawning a browser window.
  2. **Hidden Pass**: For HTML pages, attempts fetching via a hidden, ephemeral `BrowserWindow` (`web-page-extractor.js`).
  3. **Page Classification**: Evaluates the rendered snapshot. If challenge signals (captcha, logins, cookie consent) or extremely low content (<400 chars) are detected, it classifies the page as `interactive_required`.
  4. **Interactive Pass**: Automatically escalates to a visible browser window (`interactive-web-capture-manager.js`) using a single shared persistent partition (`persist:web-fetch-interactive`) so cookies/login state persist. It retries capture after each settled top-level navigation and on a polling interval, resolving back to the model once usable content is obtained, or timing out after 5 minutes.
- Enforces strict web safety: revalidates every top-level navigation/redirect against localhost, private IP ranges, and non-web schemes, masks the User-Agent to avoid bot/automation blocks, and permits safe popup windows (as child windows sharing the partition) dynamically guarded by the same safety navigation checks to support OAuth/SSO login flows.
- Keeps the user informed in review mode with status updates (e.g. "Waiting for page interaction...").

### 9. OpenRouter Manager & Model Routing (`electron/openrouter-manager.ts`, `src/shared/openrouter-providers.ts`)
- Consolidates OpenRouter credentials (encrypted user key + shared key fallback), OAuth PKCE loopback flow, model selection, per-provider overrides, dynamic model catalog prewarming/pruning, and `global-settings.json` resolution (`reasoning_models`, `default_models`, `task_models`) into one deep TypeScript module behind explicit storage, `safeStorage`, HTTP, and browser adapters.
- Shares `PROVIDER_CATALOG` across backend validation and renderer menus from `src/shared/openrouter-providers.ts`.

### 10. Sync Engine (`electron/sync-engine.js`)
- Connects to Google Drive (`appDataFolder`) using direct REST calls and OAuth PKCE.
- Replays chronological interaction event-logs (V2) to keep templates and conversation history synchronized across devices.
- Uses tombstones (`deleted_at`) for safe deletion propagation.

### Project Support
- `electron/support-config.js` owns checkout URL resolution and validation, shared with the build embedding script. No default homepage URL or stale build URL fallback is allowed.
- Main startup validates the required URL before initializing storage or windows, logs configuration failures and exits with status 1.
- `open-project-support` IPC opens checkout; read-only `get-support-checkout-url` supplies the onboarding anchor href. The main process chooses the URL and uses `openUrlInDefaultBrowser`; renderer buttons share one error-handling adapter in `modules/project-support.js`.
- App features have no license/trial gates or donor status. Settings, status bar and optional onboarding step 4 offer support independently of app use.
- Detailed source licensing, upgrade and checkout behavior is recorded in [licensingSpec.md](licensingSpec.md).

### 11. Renderer Architecture (`src/renderer/*` -> `dist/renderer/*`)
- All three Electron renderer windows (`index.html`, `template-selector.html`, `snip-overlay.html`) are fully migrated to **Preact + Zustand (`zustand/vanilla`) + TypeScript**, bundled by Vite (`vite.config.mjs`) to `dist/renderer/`, and loaded via `loadFile('dist/renderer/...')` across dev, tests, and packaged ASAR builds.
- Deep framework-agnostic stores (all unit-tested directly in Node with zero DOM via `tsconfig.renderer-tests.json`):
  - **Model Catalog** (`src/renderer/stores/model-catalog-store.ts`): ChatGPT Plan discovery with stale-generation/account-switch guards, grouped ChatGPT + OpenRouter options, label resolution, persistence, and IPC sync.
  - **Workspace Store** (`src/renderer/stores/workspace-store.ts`): templates, pinned default, sidebar ordering/pagination, inline history search with `historyRequestId` guards, theme state with rollback, sidebar/context collapse, and status pills.
  - **Chat Session Store** (`src/renderer/stores/chat-session-store.ts`): active conversation turns, main/review streaming & cancellation, review-mode lifecycle, unified Web Access toggle, 4-level reasoning effort, attachments, voice guidance, and parameter rerun guards.
  - **Action Modals & Settings Stores** (`action-modals-store.ts`, `settings-store.ts`): Action Library, Add/Edit Action, Settings, and 4-step Onboarding wizard.
  - **Pure Geometry Helpers** (`tour-geometry.ts`, `snip-geometry.ts`, `workspace-utils.ts`): Guided Tour spotlight/tooltip math and Snip Overlay selection/crop geometry.
- **Main Window** (`src/renderer/main.tsx`, `MainWindowApp.tsx`, `Titlebar.tsx`, `Sidebar.tsx`, `WorkspaceHeader.tsx`, `ChatStream.tsx`, `ComposerArea.tsx`, `StatusBar.tsx`, `GuidedTour.tsx`, plus all 4 modals), **Quick Access** (`template-selector.tsx`, `QuickAccessApp.tsx`, `ParameterDropdown.tsx`), and **Snip Overlay** (`snip-overlay.tsx`, `SnipOverlayApp.tsx`) all preserve the Figma CSS files and DOM/ARIA contracts.
- Theme state is persisted by the main process and applied via `document.documentElement.dataset.theme`.

---

## Workflow Execution Flow
```
Select Text -> Hotkey -> (Bypass to Pinned Default OR Open Template Selector)
  -> Check Pre-Send / Screenshot inputs -> Capture
  -> Optional Web Search Planning Pass
  -> Send Final Request via AI SDK (Provider Web Search and/or fetch_web_page & fetch_youtube_transcript available as enabled)
  -> Enter Review Mode (Embedded Workspace)
  -> Stream response -> User edits / follow-ups
  -> Click "Replace" (Write to clipboard and simulate Paste) OR "Continue" (Move to main chat)
```

---

## High-Level IPC Channels
- **Templates**: `get-templates`, `add-template`, `update-template`, `delete-template`.
- **LLM / Key**: `llm-request`, `get-openrouter-key-status`, `set-openrouter-api-key`, `transcribe-audio`.
- **Settings / Theme**: `get-hotkey`, `update-hotkey`, `get-llm-settings`, `set-llm-params`, `get-app-theme`, `set-app-theme`.
- **Sync**: `get-sync-status`, `connect-sync`, `disconnect-sync`, `trigger-manual-sync`.
- **History & Search**: `get-interactions`, `get-conversations-metadata`, `get-conversations-count`, `search-interactions`, `delete-interactions-by-period`.

---

## Critical Design Decisions
- **Direct API Streaming**: Moved from WebView automation in early 2026 to ensure low latency and native attachment support.
- **Embedded Modal Design**: Moved from separate windows to a unified main-window workspace to simplify focus handling.
- **Event-Log Replication**: History sync uses event replays instead of copying the SQLite database file to avoid cross-device data loss.
- **Rendered-Page Extraction over Raw Fetch**: Webpage fetching happens through a hidden BrowserWindow so JS-rendered pages can settle before extraction; when access requires user interaction, the host app escalates into an embedded authenticated browser flow before returning sanitized Markdown instead of raw DOM.
