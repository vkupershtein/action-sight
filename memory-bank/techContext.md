# Technical Context: PromptCatcher

## Technology Stack

- Electron 28 (desktop runtime).
- JavaScript (ES6 modules, no TypeScript).
- SQLite via `better-sqlite3`.
- Vercel AI SDK v6 (`ai`) with OpenRouter provider (`@openrouter/ai-sdk-provider`) for chat streaming and tool-calling.
- Google Drive sync uses direct REST calls through Node `fetch` plus Google OAuth 2.0 PKCE; no additional Google SDK dependency is required.
- AI SDK v6 tool-calling control uses `stopWhen` / `stepCountIs(...)` for multi-step flows; PromptCatcher's adaptive web-search first pass intentionally stays on default single-step behavior.
- AI SDK emits a warning when `system` messages are passed inside `messages`; PromptCatcher now resolves this by mapping system content into the dedicated `system` option and setting non-system turns in `messages`.
- Direct OpenRouter HTTP remains for OAuth exchange and `/v1/models` catalog/prewarm endpoints.
- Native Windows automation via `win-automation` (C++ addon).
- Logging via `electron-log`.

## Development Environment

- Windows 10/11, macOS 10.15+ (Catalina and later).
- Node.js 18+ recommended (Electron 28 runtime).
- Visual Studio Build Tools + Python 3 (Windows) or Xcode Command Line Tools (macOS) for native module compilation.

## Project Structure

```
prompt-catcher/
  electron/
    main.js
    global-settings-manager.js
    preload.js
    workflow-manager.js
    ai-provider-client.js
    openrouter-dynamic-routing.js
    openrouter-models.js
    openrouter-settings.js
    database.js
    clipboard.js
    prompt-template-config.js
  src/renderer/
    index.html
    app.js
    styles.css
    template-selector.*
    response-review.*
    modules/
    config/
  memory-bank/
  win-automation-native/
```

## Scripts

- `npm start` -> `electron-forge start`
- `npm run dev` -> `electron . --dev`
- `npm run test` -> runs all `electron/__tests__/*.test.js` through the Electron binary with `ELECTRON_RUN_AS_NODE=1`, keeping native-module ABI aligned with the app runtime
- `npm run package` -> `electron-forge package`
- `npm run make` -> `electron-forge make`
- `npm run lint` -> `eslint .`
- `npm run lint:fix` -> `eslint . --fix`

If native modules fail to load:

```
 npx electron-rebuild
```

## Data Storage

### Database location

- Stored in Electron `userData` as `prompts.db`.

### Templates table

```
templates:
  id, name, prompt,
  allow_pre_send_input, allow_screenshot_input, allow_image_input, allow_pdf_input, enable_web_search,
  created_at, updated_at
```

### Settings keys (selected)

- `global_hotkey`
- `default_template_id`
- `ui_theme` (`light` or `dark`, default `light`)
- `openrouter_api_key` (encrypted)
- `selected_model`
- `provider_model_overrides`
- `openrouter_temperature`
- `openrouter_max_tokens`
- `sync_enabled`
- `sync_provider`
- `sync_client_id`
- `sync_google_refresh_token` (encrypted)
- `sync_last_sync_at`
- `sync_last_remote_revision`
- `sync_last_error`
- legacy model resolution cache keys remain in settings storage but routing now uses OpenRouter routers directly (`openrouter/free` and `openrouter/auto`)

### Interactions table

```
interactions:
  id, conversation_id, turn_index,
  template_id, template_name, model,
  prompt_text, input_text, response_text,
  status, error, created_at, updated_at
```

## Security Notes

- API keys are encrypted with Electron `safeStorage` (Windows DPAPI).
- Renderer has context isolation; privileged operations go through IPC.
- Attachments are read into memory and sent to OpenRouter as data URLs.

## Constraints

- Requires Accessibility permissions on macOS for programmatic copy/paste automation.
- Requires Screen Recording permissions on macOS for screenshots.
- Requires network connectivity for OpenRouter.
- Requires network connectivity and a configured Google OAuth client id for Drive sync.
- Native module compilation required for dev setup (better-sqlite3, and win-automation on Windows).

## Future Technical Considerations

- Optional hosted backend for free/paid tier routing.
- Developer code signing for macOS staging/production packaging.
