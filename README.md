# ActionSight

ActionSight is a cross-platform desktop app for **Windows and macOS** that applies reusable actions to selected text and streams responses from your preferred AI providers. It runs in the background, surfaces a lightweight review workspace, and lets you refine or replace text without leaving your current app.

Download installers at [actionsight.app](https://actionsight.app) or from [GitHub Releases](../../releases).

## Features

- **Global Hotkey & Quick Access**: Capture selected text from any app (`Control+Space` by default) and run pinned or parameter-driven actions.
- **Reusable Actions & Protected Chat**: Create actions with `{{input}}`, custom parameter placeholders (like `{{Tone: Formal, Casual}}`), per-action hotkeys, and a built-in **Chat** action with automatic turn-1 title generation.
- **Multi-Provider AI Support**:
  - **ChatGPT Plan** (OAuth PKCE sign-in using your eligible ChatGPT subscription)
  - **OpenRouter** (OAuth or API key)
  - **Direct BYOK** (OpenAI, Anthropic, and Google Gemini API keys)
  - **OpenAI-Compatible & Local Endpoints** (Ollama, LM Studio, llama.cpp, Alibaba Cloud Model Studio, xAI Grok, DeepSeek, and custom endpoints)
- **Multimodal Attachments & Voice Input**: Attach images, screenshots (via snip overlay), and PDFs across multi-turn conversations, plus speech-to-text voice recording.
- **Unified Web Access**: Enable native provider web search or pluggable search providers (DuckDuckGo, Tavily, Brave Search, Exa, SearXNG), rendered webpage extraction (`fetch_web_page`), and YouTube transcript extraction (`fetch_youtube_transcript`).
- **Rich Markdown Rendering**: Offline KaTeX math, lazy-loaded Mermaid diagrams, and sandboxed HTML/SVG previews.
- **Local-First History & Cloud Sync**: SQLite + FTS5 full-text history search on-device, with optional Google Drive (`drive.appdata`) event-log cloud sync.
- **Open Source**: Licensed under GPLv3, with optional project support through Buy Me a Coffee.

## Requirements

- **OS**: Windows 10/11 or macOS 10.15+ (Catalina and later).
- **Node.js**: Version 18–22 LTS (`>=18 <24`, `.nvmrc` pinned to `22`) for building from source.
- **AI Provider**: A ChatGPT Plan account, OpenRouter/Direct BYOK API key, or a local/OpenAI-compatible endpoint.
- **Build Tools (from source)**: Visual Studio Build Tools + Python 3 on Windows (for `better-sqlite3` and `win-automation`), or Xcode Command Line Tools on macOS.

## Installation (From Source)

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

1. Open ActionSight from the system tray (Windows) or Dock/menu (macOS).
2. Open Settings and connect **ChatGPT Plan**, **OpenRouter**, **Direct BYOK** (OpenAI / Anthropic / Google Gemini), or a local **OpenAI-Compatible** endpoint (all keys are stored locally and encrypted via OS credential storage).
3. Pick a default model from the Model dropdown.
4. Create or customize actions, and optionally enable **Google Drive Cloud Sync** in Settings.

### Connecting ChatGPT

In Settings, choose **ChatGPT Plan → Continue with ChatGPT**, complete sign-in and permission approval in your browser, then select a model from the **ChatGPT Plan** group. This open-source desktop flow registers during sign-in; you do not need to obtain an app client ID or secret yourself. See [OpenAI's registration documentation](https://developers.openai.com/siwc/token-sharing-open-source/sign-in).

Settings lets you continue with a saved account, add another account, cancel sign-in, or disconnect. Account registrations remain on this device after disconnect so later sign-ins can reuse them. Credentials use OS encryption and are excluded from cloud sync and data exports. If plan usage was not granted, reconnect to enable it.

### Everyday flow

1. Select text in any application.
2. Press the global hotkey (`Control+Space`).
3. Pick an action (or skip this if a default action is pinned).
4. Review the streamed response in the workspace.
5. Replace the original text or continue chatting.

### Actions

- Use `{{input}}` to inject captured text.
- Use parameters like `{{Tone: Formal, Casual}}` for quick options.
- Enable image, screenshot, or PDF input when an action needs files.
- Enable **Web Access** when an action should use live search and page/YouTube extraction.

### Action library

A built-in catalog is available in the main window. You can also provide a remote catalog file via:

```
--prompt-template-url=https://...
```

## Troubleshooting

- **Missing API key**: open Settings and connect a provider or save an API key, then retry.
- **Model not selected**: choose a model in the main window.
- **Hotkey not working**: another app may own the same shortcut—change it in Settings. On macOS, grant **Accessibility** permission (and **Screen Recording** permission for screenshots) in System Settings.
- **Native module build errors**: install Visual Studio Build Tools and Python 3 (Windows) or Xcode Command Line Tools (macOS), then run `npm install` and `npx electron-rebuild`.


## Architecture

- **Main process**: global hotkey, clipboard automation, Vercel AI SDK multi-provider routing, web access & extraction, SQLite + FTS5 database, Google Drive sync engine, and workflow manager.
- **Renderer**: Preact + Zustand + Vite UI for the main workspace, Quick Access palette, snip overlay, history search, and settings.
- **Database**: actions, settings, and interaction history stored locally in SQLite.

## License

Copyright (c) 2026 Vladimir Kupershtein. Licensed under [GNU GPL version 3](LICENSE) (`GPL-3.0-only`). Distributed derivatives must preserve GPL rights and provide corresponding source under the license. Charging for GPL-compliant copies is allowed.

## Support the Project

ActionSight is free and open source. All app features are available without a trial, activation key, or paid plan. Choose **Support the Project** in the status bar, Settings, or the right side of an assistant message toolbar on hover, or **Sponsor the Development** during onboarding, to open the configured Buy Me a Coffee page in your browser (or see a notification if the link is not configured). Sponsorship is optional and does not change app access. API usage remains subject to your provider's charges.
