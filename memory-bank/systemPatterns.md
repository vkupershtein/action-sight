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
- **Provider Seam (`electron/ai-provider-adapters.ts`)**: Six concrete `ProviderAdapter` implementations (**OpenRouter**, **ChatGPT Plan**, **OpenAI-Compatible**, and the three **Direct BYOK** adapters **OpenAI**, **Anthropic**, **Google Gemini** via `electron/direct-byok-client.ts`) wrap `ai-provider-client.js`, `chatgpt-ai-provider.js`, `openai-compatible-client.ts`, and `direct-byok-client.ts`, keeping prefix checks (`chatgpt:`, `openai-compat:`, `openai:`, `anthropic:`, `google:`), strict billing isolation, provider reasoning/thinking parameter mapping, native web search + local tool fallback, and title-fallback rules behind the seam.
- Supports conversation resumes by restoring message arrays and template metadata. See [glossary.md](glossary.md).

### 4. Database (`electron/database.js`)
- Manages connection and tables (`templates`, `settings`, `interactions`). (See [techContext.md](file:///D:/Projects/PromptCatcher/prompt-catcher/memory-bank/techContext.md#data-storage) for full schemas).
- Operates FTS5 virtual indexing on key columns (`prompt_text`, `response_text`, `template_name`, `model`) via `BEFORE/AFTER UPDATE` split triggers to prevent recursive database corruption.
- Emits database mutation hooks to drive the background sync engine.

### 5. Clipboard, Screenshots & Attachments (`electron/clipboard.js`, `electron/screenshot-capture.js`, `electron/attachment-manager.ts`)
- **Clipboard Manager (`electron/clipboard.js`)**: Captures selected text via native C++ (`win-automation`) on Windows or AppleScript on macOS, restores clipboard, and pastes results back.
- **Screenshot Service (`electron/screenshot-capture.js`)**: Triggers snipping overlay via `desktopCapturer` and returns normalized image payloads to the renderer.
- **Attachment Manager (`electron/attachment-manager.ts`, `src/shared/attachments.ts`)**: Persists sent images, screenshots, and PDFs under `userData/attachments/<conversationId>/` with disambiguated filenames and lightweight `interactions.attachments_json` metadata in SQLite (no binary/base64 blobs in DB or Google Drive sync). Hydrates per-turn attachments across multi-turn conversations with explicit filename labels (`[Attached image: ...]`, `[Attached PDF: ...]`), routes PDFs via `ProviderAdapter.supportsNativePdf` (native `file` parts vs. `unpdf` local text extraction fallback for OpenAI-compatible/local endpoints), enforces an inline binary cap (6), and deletes attachment directories when conversations are deleted.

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

### 7 & 8. Web Access Manager (`electron/web-access-manager.ts`, `electron/web-html-extractor.ts`) & Web Search Providers (`electron/web-search-providers.ts`)
- Consolidates adaptive OpenRouter search planning (`getSearchOrchestrator()`), `fetch_web_page` / `fetch_youtube_transcript` tool creation (`createToolsForRequest()`), URL safety (SSRF/private-IP blocking), shared `BrowserWindow` hardening/UA-masking, media vision extraction, disk LRU caching (`WebFetchCache`), and the auto-escalating hidden → interactive browser flow into one deep TypeScript module behind injected `createBrowserWindow`, `fetchFn`, `settingsStore`, and `generateMediaCompletion` adapters.
- Keeps the model-facing tool description advertising embedded authentication/captcha/consent handling, uses a persistent `persist:web-fetch-interactive` partition for interactive escalation with a Shadow DOM manual capture toolbar and 5-minute timeout, and caps extracted Markdown at 40,000 characters.
- **Web Search Provider Manager (`electron/web-search-providers.ts`)** exposes the `SearchProvider` seam (DuckDuckGo, Tavily, Brave Search, Exa, SearXNG) with local-only encrypted credentials (`web_search_settings_v1`), priority routing in `AiExecutionEngine` (configured provider overrides native search; `Default` uses native search on capable adapters and DuckDuckGo `web_search` fallback on local/custom endpoints; `Disabled` keeps URL fetch tools active), and bounded `web_search` tool outputs (5 default / 8 max results, 400-char snippets, max 3 calls/turn).

### 9. OpenRouter Manager & Model Routing (`electron/openrouter-manager.ts`, `src/shared/openrouter-providers.ts`)
- Consolidates OpenRouter credentials (encrypted user key + shared key fallback), OAuth PKCE loopback flow, model selection, per-provider overrides, dynamic model catalog prewarming/pruning, and `global-settings.json` resolution (`reasoning_models`, `default_models`, `task_models`) into one deep TypeScript module behind explicit storage, `safeStorage`, HTTP, and browser adapters.
- Shares `PROVIDER_CATALOG` across backend validation and renderer menus from `src/shared/openrouter-providers.ts`.

### 10. Sync Engine (`electron/sync-engine.js`)
- Connects to Google Drive (`appDataFolder`) using direct REST calls and OAuth PKCE.
- Replays chronological interaction event-logs (V2) to keep templates and conversation history synchronized across devices.
- Uses tombstones (`deleted_at`) for safe deletion propagation.

### Project Support
- `electron/support-config.js` owns support URL resolution and validation (`BUYMEACOFFEE_URL` / `build/support-config.json`), shared with `scripts/embed-support-config.js`. No default URL or stale build URL fallback is allowed.
- Main startup loads `supportConfig` without aborting if `BUYMEACOFFEE_URL` is missing, empty, or invalid (logging a warning on invalid values).
- `open-project-support` IPC opens the configured Buy Me a Coffee URL via `openUrlInDefaultBrowser`, or returns `{ success: false, error: 'Project support link is currently unavailable.' }` when unconfigured so the renderer shows a toast notification. Read-only `get-support-url` supplies the onboarding anchor href; all entry points remain rendered and share `modules/project-support.js` / `SettingsStore.openProjectSupport`.
- App features have no license/trial gates or donor status. Settings, status bar, assistant message toolbar, and onboarding step 5 offer support independently of app use.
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
