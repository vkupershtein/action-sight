# ActionSight

ActionSight is a Windows desktop app that applies reusable actions to selected text and streams responses from OpenRouter. It runs in the background, surfaces a lightweight modal workflow, and lets you review or replace text without leaving your current app.

## Features

- Global hotkey to capture selected text from any app.
- Action system with `{{input}}` and parameter placeholders like `{{Tone: Formal, Casual}}`.
- OpenRouter streaming via Vercel AI SDK with model selection (best free or provider based).
- Custom OpenAI-compatible endpoint support, so local servers (Ollama, LM Studio, llama.cpp) or any hosted provider that speaks the OpenAI API can be used.
- Response review modal with follow-ups and optional file attachments (images or PDFs).
- Optional web search mode per action.
- Interaction history with prompt and response details.
- Action library for fast starter actions.
- System tray integration and background operation.
- Local-first storage in SQLite.
- Free and open source, with optional project support through Polar.

## Requirements

- Windows 10/11.
- Node.js 18+ recommended (Electron 28 runtime).
- An eligible ChatGPT account for ChatGPT plan usage, an OpenRouter API key, or an OpenAI-compatible endpoint (local or hosted).
- Build tools for native modules (Visual Studio Build Tools + Python 3) for `better-sqlite3` and `win-automation`.

## Installation

1. Install dependencies:

```bash
npm install
```

2. Set `POLAR_CHECKOUT_URL` in your environment or a local `.env` file to your Polar support checkout URL:

```dotenv
POLAR_CHECKOUT_URL=https://polar.sh/checkout/your-support-checkout
```

This must be a valid HTTPS URL. The app logs an error and exits if it is missing or invalid. The preparation script embeds it into `build/polar-config.json` for installed apps; installer users do not need an environment variable. A runtime environment value overrides the embedded resource, including an explicitly empty value, which prevents startup. Builds require current configuration and do not reuse an old generated URL.

3. Run the app:

```bash
npm start
```

4. Development mode (DevTools enabled):

```bash
npm run dev
```

If native modules fail to load:

```bash
npx electron-rebuild
```

## Usage

### One-time setup

1. Open ActionSight from the system tray.
2. Open Settings and connect ChatGPT under **ChatGPT Plan**, add your OpenRouter API key (stored locally and encrypted), or configure a server under **Custom Endpoint**.
3. Pick a default model from the Model dropdown.
4. Create or customize actions.

### Connecting ChatGPT

In Settings, choose **ChatGPT Plan → Continue with ChatGPT**, complete sign-in and permission approval in your browser, then select a model from the **ChatGPT Plan** group. This open-source desktop flow registers during sign-in; you do not need to obtain an app client ID or secret yourself. See [OpenAI's registration documentation](https://developers.openai.com/siwc/token-sharing-open-source/sign-in).

Settings lets you continue with a saved account, add another account, cancel sign-in, or disconnect. Account registrations remain on this device after disconnect so later sign-ins can reuse them. Credentials use OS encryption and are excluded from cloud sync and data exports. If plan usage was not granted, reconnect to enable it. Voice transcription still requires a separately configured provider.

### Connecting a custom endpoint

In Settings, open **Custom Endpoint** and enter the base URL of a server that implements the OpenAI API (for example `http://localhost:11434/v1` for Ollama, or `http://localhost:1234/v1` for LM Studio). Use **Load Models** to list the models the server reports, or type a model name, then choose **Save & Use**.

An API key is optional: leave it empty for local servers, or enter the token a hosted provider requires (stored locally and encrypted). Requests go directly to that endpoint with no OpenRouter routing, failover, or web-search plugin. The selected model appears in the model dropdown under **Custom Endpoint**.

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

- Missing `POLAR_CHECKOUT_URL`: configure your Polar support checkout URL and rerun `npm start` or rebuild the installer. Startup logs `POLAR_CHECKOUT_URL is required; application startup aborted.` when no configuration is available.
- Missing API key: open Settings and save a key, then retry.
- Model not selected: choose a model in the main window.
- Hotkey not working: another app may own the same shortcut. Change it in Settings.
- Native module build errors: install Visual Studio Build Tools and Python 3, then run `npm install` and `npx electron-rebuild`.
- OpenRouter errors: check your key, model selection, and network connectivity.
- Custom endpoint errors: confirm the server is running, that the base URL includes the API prefix it expects (usually `/v1`), and that the model name matches what the server reports.

## CI Build (GitHub Actions)

This repo includes `.github/workflows/build-installer.yml` to:

1. build a Windows installer with Electron Forge,
2. bake the shared OpenRouter key during CI build (from secret),
3. upload the installer as a GitHub Actions artifact,
4. publish release assets to GitHub Releases on version tags.

Required GitHub repository secrets:

- `OPENROUTER_SHARED_API_KEY` -> shared fallback key baked at build time.
- `POLAR_CHECKOUT_URL` -> required Polar support checkout URL baked into the installer.

Workflow triggers:

- manual run (`workflow_dispatch`)
- push tags matching `v*` (for example `v2.3.1`, this creates/updates a GitHub Release with installer assets)

## Architecture

- Main process: global hotkey, clipboard automation, Vercel AI SDK OpenRouter integration, model resolution, database, workflow manager.
- Renderer: action management, history UI, settings, and modal views.
- Database: actions, settings, and interaction history (SQLite).

## Project history

ActionSight started as a WebView automation tool for ChatGPT and Gemini in 2025. In February 2026 it moved to OpenRouter API streaming for reliability, follow-ups, and attachments. In May 2026 the chat-completion path migrated to Vercel AI SDK with the OpenRouter community provider while OAuth and model-catalog endpoints remained direct OpenRouter API integrations.

## License

Copyright (c) 2026 Vladimir Kupershtein. Licensed under [GNU GPL version 3](LICENSE) (`GPL-3.0-only`). Distributed derivatives must preserve GPL rights and provide corresponding source under the license. Charging for GPL-compliant copies is allowed.

## Support the Project

ActionSight is free and open source. All app features are available without a trial, activation key, or paid plan. Choose **Support the Project** in the status bar, Settings, or the right side of an assistant message toolbar on hover, or **Sponsor the Development** during onboarding, to open the configured Polar checkout in your browser. Sponsorship is optional and does not change app access. OpenRouter usage remains subject to your provider's charges.
