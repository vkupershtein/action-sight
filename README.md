# PromptCatcher

PromptCatcher is a Windows desktop app that applies reusable actions to selected text and streams responses from OpenRouter. It runs in the background, surfaces a lightweight modal workflow, and lets you review or replace text without leaving your current app.

## Features

- Global hotkey to capture selected text from any app.
- Action system with `{{input}}` and parameter placeholders like `{{Tone: Formal, Casual}}`.
- OpenRouter streaming via Vercel AI SDK with model selection (best free or provider based).
- Response review modal with follow-ups and optional file attachments (images or PDFs).
- Optional web search mode per action.
- Interaction history with prompt and response details.
- Action library for fast starter actions.
- System tray integration and background operation.
- Local-first storage in SQLite.

## Requirements

- Windows 10/11.
- Node.js 18+ recommended (Electron 28 runtime).
- OpenRouter API key.
- Build tools for native modules (Visual Studio Build Tools + Python 3) for `better-sqlite3` and `win-automation`.

## Installation

1. Install dependencies:

```bash
npm install
```

2. Run the app:

```bash
npm start
```

3. Development mode (DevTools enabled):

```bash
npm run dev
```

If native modules fail to load:

```bash
npx electron-rebuild
```

## Usage

### One-time setup

1. Open PromptCatcher from the system tray.
2. Open Settings and add your OpenRouter API key (stored locally and encrypted).
3. Pick a default model from the Model dropdown.
4. Create or customize actions.

### Everyday flow

1. Select text in any application.
2. Press the global hotkey.
3. Pick an action (or skip this if a default action is pinned).
4. Review the streamed response in the modal.
5. Replace the original text or open the main window to continue.

### Actions

- Use `{{input}}` to inject captured text.
- Use parameters like `{{Tone: Formal, Casual}}` for quick options.
- Enable image or PDF input when an action needs files.
- Enable web search mode when an action should use live context.

### Action library

A built-in catalog is available in the main window. You can also provide a remote catalog file via:

```
--prompt-template-url=https://...
```

## Troubleshooting

- Missing API key: open Settings and save a key, then retry.
- Model not selected: choose a model in the main window.
- Hotkey not working: another app may own the same shortcut. Change it in Settings.
- Native module build errors: install Visual Studio Build Tools and Python 3, then run `npm install` and `npx electron-rebuild`.
- OpenRouter errors: check your key, model selection, and network connectivity.

## CI Build (GitHub Actions)

This repo includes `.github/workflows/build-installer.yml` to:

1. build a Windows installer with Electron Forge,
2. bake the shared OpenRouter key during CI build (from secret),
3. upload the installer as a GitHub Actions artifact,
4. publish release assets to GitHub Releases on version tags.

Required GitHub repository secrets:

- `OPENROUTER_SHARED_API_KEY` -> shared fallback key baked at build time.

Workflow triggers:

- manual run (`workflow_dispatch`)
- push tags matching `v*` (for example `v2.3.1`, this creates/updates a GitHub Release with installer assets)

## Architecture

- Main process: global hotkey, clipboard automation, Vercel AI SDK OpenRouter integration, model resolution, database, workflow manager.
- Renderer: action management, history UI, settings, and modal views.
- Database: actions, settings, and interaction history (SQLite).

## Project history

PromptCatcher started as a WebView automation tool for ChatGPT and Gemini in 2025. In February 2026 it moved to OpenRouter API streaming for reliability, follow-ups, and attachments. In May 2026 the chat-completion path migrated to Vercel AI SDK with the OpenRouter community provider while OAuth and model-catalog endpoints remained direct OpenRouter API integrations.

## License

Proprietary
