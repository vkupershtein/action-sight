# System Patterns: PromptCatcher

## Architecture Overview
PromptCatcher uses a standard Electron separation between main (Node.js/native) and renderer (Web UI) processes, communicating via preload IPC.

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
- Orchestrates IPC routing and security guards (external-link blocking, context isolation).

### 2. Hotkey Manager (`electron/hotkey-manager.js`)
- Handles `globalShortcut` registration and conflict checking.
- Maps the global hotkey (`Control+Space` / `Command+Space`) and per-template numeric shortcuts.
- Suspends/resumes shortcut capture when recording hotkeys in the settings UI.

### 3. Workflow Manager (`electron/workflow-manager.js`)
- Orchestrates workflow transitions between system tray, active selection capture, template running, and embedded review modes.
- Supports conversation resumes by restoring message arrays and template metadata.

### 4. Database (`electron/database.js`)
- Manages connection and tables (`templates`, `settings`, `interactions`). (See [techContext.md](file:///D:/Projects/PromptCatcher/prompt-catcher/memory-bank/techContext.md#data-storage) for full schemas).
- Operates FTS5 virtual indexing on key columns (`prompt_text`, `response_text`, `template_name`, `model`) via `BEFORE/AFTER UPDATE` split triggers to prevent recursive database corruption.
- Emits database mutation hooks to drive the background sync engine.

### 5. Clipboard & Screenshots
- **Clipboard Manager (`electron/clipboard.js`)**: Captures selected text via native C++ (`win-automation`) on Windows or AppleScript on macOS, restores clipboard, and pastes results back.
- **Screenshot Service (`electron/screenshot-capture.js`)**: Triggers snipping overlay via `desktopCapturer` and returns normalized image payloads to the renderer.

### 6. AI Provider Client (`electron/ai-provider-client.js`)
- Interfaces with Vercel AI SDK and `@openrouter/ai-sdk-provider` for completion streaming.
- Normalizes stream chunks (handling text, reasoning, and errors) and maps provider failures into descriptive errors.
- Isolates system messages to the SDK's top-level `system` option.

### 7. Web Search Orchestrator (`electron/web-search-orchestrator.js`)
- Manages adaptive search gating for web-enabled templates.
- Evaluates search relevance via a first-pass model call. If a search query is generated, executes a second-pass query with the OpenRouter `web` plugin.

### 8. Model Routing (`electron/global-settings-manager.js`)
- Resolves models through a 3-tier fallback chain:
  1. User settings/overrides.
  2. Downloaded/cached global configuration JSON.
  3. Hardcoded defaults (`openrouter/free` and `openrouter/auto`).

### 9. Sync Engine (`electron/sync-engine.js`)
- Connects to Google Drive (`appDataFolder`) using direct REST calls and OAuth PKCE.
- Replays chronological interaction event-logs (V2) to keep templates and conversation history synchronized across devices.
- Uses tombstones (`deleted_at`) for safe deletion propagation.

### 10. Renderer Architecture (`src/renderer/*`)
- Split into a composition root (`app.js`), controllers (`main-window-controller`), UI renderers, state containers, and services (history, attachments, streaming, requests).
- Enforces bottom-scroll locking on streaming tick updates.
- Theme state is persisted by the main process and applied via `document.documentElement.dataset.theme`.

---

## Workflow Execution Flow
```
Select Text -> Hotkey -> (Bypass to Pinned Default OR Open Template Selector)
  -> Check Pre-Send / Screenshot inputs -> Capture
  -> Send Request via AI SDK -> Enter Review Mode (Embedded Workspace)
  -> Stream response -> User edits / follow-ups
  -> Click "Replace" (Write to clipboard and simulate Paste) OR "Continue" (Move to main chat)
```

---

## High-Level IPC Channels
- **Templates**: `get-templates`, `add-template`, `update-template`, `delete-template`.
- **LLM / Key**: `llm-request`, `get-openrouter-key-status`, `set-openrouter-api-key`.
- **Settings / Theme**: `get-hotkey`, `update-hotkey`, `get-llm-settings`, `set-llm-params`, `get-app-theme`, `set-app-theme`.
- **Sync**: `get-sync-status`, `connect-sync`, `disconnect-sync`, `trigger-manual-sync`.
- **History & Search**: `get-interactions`, `search-interactions`, `delete-interactions-by-period`.

---

## Critical Design Decisions
- **Direct API Streaming**: Moved from WebView automation in early 2026 to ensure low latency and native attachment support.
- **Embedded Modal Design**: Moved from separate windows to a unified main-window workspace to simplify focus handling.
- **Event-Log Replication**: History sync uses event replays instead of copying the SQLite database file to avoid cross-device data loss.
