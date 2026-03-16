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
| - Response review modal      |
+-----------------------------+
```

## Key Components

### 1. Main Process (`electron/main.js`)

Responsibilities:

- Create and manage windows (main, template selector, response review).
- Delegate all shortcut registration/validation/dispatch to `hotkey-manager`.
- Coordinate workflow state and modal lifecycle.
- Own the OpenRouter streaming client and model resolution.
- Store templates, settings, and interactions in SQLite.

### 1a. Hotkey Manager (`electron/hotkey-manager.js`)

- Owns all `globalShortcut` registration and unregistration.
- Registers one main global hotkey and optional per-template hotkeys.
- Validates hotkey conflicts before persistence (main vs template, template vs template).
- Routes shortcut triggers:
  - main shortcut -> pinned-default-or-selector workflow
  - template shortcut -> direct template execution (selector bypass)
- Supports suspend/resume for recording flows in renderer.

### 2. Workflow Manager (`electron/workflow-manager.js`)

- Orchestrates the modal workflow.
- Starts background LLM requests and streams updates to the response review modal.
- Handles cancellation, replace text action, and opening the main window.
- Creates interaction history entries and updates them during streaming.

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

### 4. Clipboard Manager (`electron/clipboard.js`)

- Captures selected text via native Windows automation.
- Restores clipboard contents after capture.
- Pastes edited responses back into the source application.

### 5. OpenRouter Client (`electron/openrouter-client.js`)

- Sends streaming chat completions to OpenRouter.
- Supports attachments, web search plugins, temperature, and max tokens.
- Parses SSE responses and yields deltas to the workflow manager.

### 6. Model Routing (`electron/main.js` + `electron/openrouter-client.js`)

- Uses OpenRouter routers directly instead of pre-resolving concrete models.
- Free selection maps to `openrouter/free`.
- Provider shortcuts map to `openrouter/auto` with provider-scoped allowlists.
- Streaming metadata still captures the concrete executed model for interaction history.

### 7. Renderer Modules (`src/renderer/modules/*`)

- Template CRUD and parameter handling.
- Model selector and history UI.
- Settings modal (hotkey, API key, LLM params).
- Template catalog modal (local file and optional remote cache).

## Workflow Flow

```
Select text -> hotkey
  -> default template? run now : open selector
  -> template selected
  -> main window sends OpenRouter request
  -> streaming updates to response review
  -> user edits response
  -> replace text OR open main window
```

If a template enables pre-send input, the response review window opens first so typed input and optional attachments can be added before the initial request is sent.

## IPC Surface (high level)

- Templates: `get-templates`, `add-template`, `update-template`, `delete-template`.
- Settings: `get-hotkey`, `update-hotkey`, `get-llm-settings`, `set-llm-params`, `set-selected-model`.
- Workflow: `template-selected`, `response-update`, `response-complete`, `replace-text-and-close`, `open-main-window`.
- LLM requests: `llm-request`, `get-openrouter-key-status`, `set-openrouter-api-key`.
- History: `get-interactions`, `delete-interaction`, plus update events.
- History: `get-interactions`, `delete-interaction`, `delete-interaction-conversation`, plus update events.

## Critical Design Decisions

### WebView automation -> OpenRouter API (February 2026)

- Reason: improve reliability, reduce UI selector breakage, enable streaming, attachments, and follow-ups.
- Tradeoffs: requires API keys and may incur model costs.

### Native Windows automation

- Reason: reliable clipboard capture and paste with precise timing.
- Tradeoffs: Windows-only, requires build tools for native module compilation.

### Modal-first workflow

- Reason: keep users in their current app with minimal context switching.
- Tradeoffs: more window coordination complexity.
