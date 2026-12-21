# Technical Context: ActionSight

## Technology Stack
- **Desktop Runtime**: Electron 28
- **Language**: JavaScript (CommonJS in `electron/`, ES modules in `src/renderer/`) with incremental TypeScript (`strict: true`, `jsx: "react-jsx"`, `jsxImportSource: "preact"`, `tsconfig.json` for repo-wide typechecking, `tsconfig.electron.json` emitting CommonJS to `dist/electron/`, `tsconfig.renderer-tests.json` compiling renderer store tests to `dist/renderer-tests/`, and shared IPC/domain types in `src/types/electron-api.d.ts`)
- **Frontend Stack**: Preact + Zustand (`zustand/vanilla` for framework-agnostic TypeScript stores + `useVanillaStore` Preact hook) + Vite multi-entry bundling (`vite.config.mjs`) outputting all three renderer windows (`index.html`, `template-selector.html`, `snip-overlay.html`) and static assets (including local KaTeX fonts/CSS and lazy-loaded Mermaid chunks) to `dist/renderer/` with `base: './'` and `assetsInlineLimit: 0`
- **Database**: SQLite via `better-sqlite3`
- **AI/LLM Client**: Vercel AI SDK v6 (`ai`) with `@openrouter/ai-sdk-provider`, `@ai-sdk/openai@^3`, `@ai-sdk/anthropic@^3`, `@ai-sdk/google@^3`, and `@ai-sdk/openai-compatible` (`specificationVersion: 'v3'`)
- **Rendered Web Extraction**: Hidden Electron `BrowserWindow` rendering plus in-process HTML-to-Markdown cleanup for safe web-page fetches, with embedded interactive auth/consent fallback on allowed public hosts
- **Cloud Sync**: Google Drive API (via direct Node `fetch` calls, no heavy Google Client SDK) and Google OAuth 2.0 PKCE
- **System Automation**: Native C++ addon (`win-automation`) on Windows; AppleScript execution on macOS
- **Logging**: `electron-log`

## Development Environment
- **Operating Systems**: Windows 10/11, macOS 10.15+ (Catalina and later)
- **Node.js**: Version 18–22 LTS (`engines.node: ">=18 <24"`, `.nvmrc` pinned to `22`) — Electron Forge's `extract-zip` hangs on Node 24+ (such as Node 26).
- **Build Requirements**: Visual Studio Build Tools + Python 3 (Windows) or Xcode Command Line Tools (macOS) for native `better-sqlite3` and `win-automation` compilation.

## Project Structure
```
prompt-catcher/
  electron/                 # Main process modules
    __tests__/              # Electron-run test suites
    main.js                 # App entry point
    database.js             # SQLite initialization & triggers
    ai-provider-client.js   # LLM integration client
    sync-engine.js          # Google Drive sync orchestrator
    workflow-manager.js     # Modal/Review state coordinator
    clipboard.js            # OS-specific copy/paste hooks
  src/renderer/             # UI codebase
    index.html              # Main entry layout
    app.js                  # Composition root
    styles.css              # Main design styles
    modules/                # Renderer sub-services
  win-automation-native/    # C++ Windows automation source
  memory-bank/              # Project design/state docs
```

## Build & Test Scripts
- `npm run generate:icons` -> Regenerates desktop/app `assets/icon.png`/`icon.ico`/`icon.icns` from the original revised Figma `assets/icon.svg`, plus Windows `assets/tray.ico` from the existing blue/orange circular `top_left_blue.png`. Runs a hidden Electron canvas renderer, retaining source fills/aspect ratio and transparent square padding. Generated assets are checked in; ordinary package builds do not need Figma access. Windows ICO includes 16–256px representations; macOS ICNS includes PNG representations through 1024px Retina.
- App/installer icon paths in Forge continue to consume `icon.ico`/`icon.icns`; Windows tray explicitly consumes `tray.ico`. macOS runtime sets the full PNG on `app.dock`; there is no macOS tray. `scripts/generate-icns.js` refreshes an older ICNS when its PNG source is newer. Native macOS/installed-shell appearance remains unverified from Windows.
- `node node_modules/electron/cli.js scripts/verify-app-icons.js` checks native Windows decoding, all container representations, transparency and production tray setup with an isolated stub; writes light/dark background previews under `.artifacts/app-icons/`.
- `npm start` -> Starts the application via `scripts/run-forge.js` -> `electron-forge` (automatically switching to an installed Node 22 binary when invoked under Node 24+).
- `npm run dev` -> Runs Electron locally in development mode.
- `npm run typecheck` -> Runs `tsc --noEmit` across `src/types/`, `electron/**/*.ts`, and `src/renderer/**/*.{ts,tsx}`.
- `npm run build:ts` -> Compiles `electron/**/*.ts` to `dist/electron/` and renderer store tests to `dist/renderer-tests/` (wired into `prestart`, `predev`, `pretest`, `prepackage`, and `premake`).
- `npm run build:renderer` -> Bundles all three renderer HTML views (`index.html`, `template-selector.html`, `snip-overlay.html`) and copies `config/tour-steps.json` into `dist/renderer/` via Vite (wired into `prestart`, `predev`, `prepackage`, and `premake`).
- `npm run test` -> Compiles TypeScript and runs `electron/__tests__/*.test.js`, `dist/electron/__tests__/*.test.js`, and `dist/renderer-tests/stores/__tests__/*.test.js` via Electron-as-Node (`ELECTRON_RUN_AS_NODE=1`).
- `npm run package` / `npm run make` -> Packages/compiles platform installers via `scripts/run-forge.js` (automatically switching to an installed Node 22 binary when invoked under unsupported Node versions such as Node 26).
- `npm run lint` / `npm run lint:fix` -> Runs ESLint checks.

---

## Project Support and Source License

- Source license: `GPL-3.0-only`, with official root `LICENSE`, package metadata and README copyright notice.
- Optional build/development configuration: `BUYMEACOFFEE_URL` in process environment or `.env`. `npm run prepare:support-config` embeds a validated HTTPS URL (or empty string if missing/invalid) in `build/support-config.json`; Forge includes it as an installer resource.
- Runtime loader: `electron/support-config.js`; environment overrides embedded resources. Missing, empty, or invalid configuration logs a warning (for invalid values) and leaves `supportUrl` empty without aborting startup. Preparation overwrites any stale URL.
- One `open-project-support` IPC handler opens the configured Buy Me a Coffee URL through the existing external-link adapter, or returns `"Project support link is currently unavailable."` for renderer toast notification. Four UI entry points (Status bar, Settings, Assistant message toolbar, Onboarding Step 5) use shared `modules/project-support.js` / `SettingsStore.openProjectSupport`; sponsorship does not affect access.
- Old licensing/trial managers and hardware fingerprinting are removed. Legacy local trial/license records remain unused.
- `node node_modules/electron/cli.js scripts/verify-project-support.js` verifies production support UI in hidden offscreen windows with isolated IPC and no network requests.

## Data Storage

### Database File
Stored in the Electron standard application data folder (`app.getPath('userData')`) as `prompts.db`.

### Database Schema

#### 1. `templates`
Stores prompt templates and their runtime flags/shortcuts.
```sql
CREATE TABLE templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sync_id TEXT,                         -- Stable GUID for cloud sync
  name TEXT NOT NULL,                   -- Unique template identifier
  prompt TEXT NOT NULL,                 -- Prompt text with placeholders
  template_hotkey TEXT DEFAULT NULL,    -- Global custom shortcut
  allow_pre_send_input INTEGER DEFAULT 0,
  allow_screenshot_input INTEGER DEFAULT 0,
  allow_image_input INTEGER DEFAULT 0,
  allow_pdf_input INTEGER DEFAULT 0,
  enable_web_search INTEGER DEFAULT 0,
  enable_web_fetch INTEGER DEFAULT 0,
  reasoning_effort TEXT DEFAULT NULL,   -- none, low, medium, high
  deleted_at DATETIME DEFAULT NULL,     -- Soft delete tombstone
  last_modified_by TEXT DEFAULT NULL,   -- Client tracking ID
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

#### 2. `settings`
Key-value store for configurations.
```sql
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```
*Key entries:* `global_hotkey`, `default_template_id`, `ui_theme`, `openrouter_api_key` (encrypted), `sync_enabled`, `sync_google_refresh_token` (encrypted).

#### 3. `interactions`
Logs conversation turns.
```sql
CREATE TABLE interactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id TEXT,                 -- Links turns in a thread
  turn_index INTEGER NOT NULL DEFAULT 1,
  template_id INTEGER,
  template_name TEXT,                   -- Reusable action name (e.g. 'Chat')
  title TEXT DEFAULT NULL,              -- AI-generated conversation title
  model TEXT NOT NULL,
  prompt_text TEXT NOT NULL,
  input_text TEXT,
  response_text TEXT,
  attachments_json TEXT DEFAULT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  error TEXT,
  deleted_at DATETIME DEFAULT NULL,     -- Soft delete tombstone
  last_modified_by TEXT DEFAULT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

---

## Security & OS Constraints
- **Key Encryption**: API keys and sync credentials are encrypted via Electron `safeStorage` (delegates to Windows DPAPI or macOS Keychain).
- **macOS Permissions**: Requires OS-level *Accessibility* permissions for clipboard simulation, and *Screen Recording* permissions for screenshot snip overlays.
- **Network Isolation**: Preload script enforces context isolation; renderer is sandboxed.
- **Web Fetch Stack & Fallback**: The web fetch tool has a dual hidden/visible structure:
  - Ephemeral hidden `BrowserWindow` for initial extraction.
  - Visible `BrowserWindow` with persistent session partition `persist:web-fetch-interactive` for user interaction when captcha, logins, consent walls, or other gated-access flows are hit.
- **Safety Policies**: Allowed only public `http` and `https` URLs. Restricts and blocks `localhost`, `.localhost`, private/loopback IP literal hosts. Revalidates every single top-level navigation and redirect against safety rules. Masks the User-Agent to prevent bot/automation blocking. Allows secure popup windows (as child windows sharing the session partition) dynamically guarded by safety checks. Caps extracted Markdown at 40,000 characters.
