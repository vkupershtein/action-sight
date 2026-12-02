# Frontend Migration Handoff: Preact + Zustand + Vite

- **Date:** 2026-12-02
- **Status:** **Complete** — Foundation + Proving Ground (**Model Catalog** store & **Quick Access**) + **Phase 1 (All 4 Modals)** + **Phase 2 (Main Window Core & Guided Tour)** + **Phase 3 (Snip Overlay & Final Cleanup)** are all migrated to Preact + Zustand + Vite and verified end-to-end (including `npm run package`).
- **Stack:** **Preact** (`jsxImportSource: "preact"`) + **Zustand** (`zustand/vanilla` stores + `useVanillaStore` Preact hook) + **Vite** multi-entry build outputting to `dist/renderer/`.

---

## Completed Foundation

1. **Vite Multi-Entry Build (`vite.config.mjs`)**
   - Bundles all three production windows (`index.html`, `template-selector.html`, `snip-overlay.html`) into `dist/renderer/` with `base: './'` and `assetsInlineLimit: 0`.
   - Copies runtime-fetched `src/renderer/config/tour-steps.json` to `dist/renderer/config/tour-steps.json`.
   - Wired into `npm run build:renderer` and `prestart`, `predev`, `prepackage`, and `premake` in `package.json`.
   - Electron window loaders (`electron/main.js`, `electron/workflow-manager.js`, `electron/screenshot-capture.js`) all load from `dist/renderer/*.html` as the single canonical path across dev, tests, and ASAR packaging.
2. **TypeScript, JSX, ESLint, and Node Store Tests**
   - `tsconfig.json` includes `src/renderer/**/*.tsx` with `jsx: "react-jsx"` and `jsxImportSource: "preact"`.
   - `eslint.config.cjs` lints `.ts`, `.tsx`, and `.mjs` files.
   - `tsconfig.renderer-tests.json` compiles `src/renderer/stores/**/*.ts` to `dist/renderer-tests/` so `scripts/run-electron-tests.js` runs pure Node store tests as part of `npm test`.
3. **Deep TypeScript Model Catalog Store**
   - `src/renderer/stores/model-catalog-store.ts`: framework-agnostic `zustand/vanilla` store behind the injected `ModelCatalogApi` seam (ChatGPT Plan discovery with generation/account-switch guards, grouped ChatGPT + OpenRouter options, custom-current fallback, label resolution, persistence, and IPC sync).
   - `src/renderer/stores/use-store.ts`: thin `useVanillaStore` Preact hook.
   - `src/renderer/stores/__tests__/model-catalog-store.test.ts`: 5 direct Node unit tests (zero DOM).
4. **Quick Access Migrated to Preact**
   - `src/renderer/template-selector.html`, `src/renderer/template-selector.tsx`, `src/renderer/components/QuickAccessApp.tsx`, `src/renderer/components/ParameterDropdown.tsx`.
   - Deleted obsolete `src/renderer/template-selector.js`.
   - Verified via `node node_modules/electron/cli.js scripts/verify-quick-access.js` against `dist/renderer/template-selector.html` (including grouped models, keyboard navigation, hover parameter dropdowns, pinning, search filtering, and overflow scrolling).
5. **Phase 1 Complete — All 4 Modals Migrated to Preact + Zustand**
   - `src/renderer/stores/action-modals-store.ts` (+ 3 Node unit tests in `action-modals-store.test.ts`): owns Action Library catalog/filter/install state and Add/Edit Action draft/validation/Chat-protection/hotkey-recording state.
   - `src/renderer/stores/settings-store.ts` (+ 3 Node unit tests in `settings-store.test.ts`): shared by Settings and Onboarding; owns Shortcut, Startup, Theme, Provider Model Overrides, OpenRouter OAuth/manual key, ChatGPT Plan accounts, Cloud Sync, Project Support, History Cleanup, and Onboarding 4-step wizard + Guided Tour handoff.
   - `src/renderer/components/CatalogModal.tsx`, `TemplateModal.tsx`, `SettingsModal.tsx`, `OnboardingModal.tsx`, and `ModalsRoot.tsx` (single Preact tree mounted into `#modalRoot` with a typed imperative bridge for `MainWindowController`).
   - Deleted all superseded vanilla modal files (`src/renderer/modals/*.html`, `src/renderer/modules/modals/*.js`, `src/renderer/modules/hotkey.js`), removed `bindOnboardingListeners` from `main-window-event-binder.js`, and removed `getRendererPartial` / `get-renderer-partial` from `electron/main.js`, `electron/preload.js`, and `src/types/electron-api.d.ts`.
   - Migrated all 5 Main Window verification scripts (`verify-chatgpt-auth-ui.js`, `verify-history-settings-ui.js`, `verify-project-support.js`, `verify-figma-styles.js`, `verify-theme-switcher.js`) to load Vite-bundled `dist/renderer/index.html`; all 6 verify scripts + 235/235 automated tests pass on Windows.
6. **Phase 2 Complete — Main Window Deep Stores, Preact Workspace & Guided Tour**
   - `src/renderer/stores/workspace-utils.ts`, `src/renderer/stores/workspace-store.ts` (+ 3 Node unit tests), `src/renderer/stores/chat-session-store.ts` (+ 3 Node unit tests), and `src/renderer/stores/tour-geometry.ts`.
   - `src/renderer/main.tsx` + `MainWindowApp.tsx`, `Titlebar.tsx`, `Sidebar.tsx`, `WorkspaceHeader.tsx`, `ChatStream.tsx`, `ComposerArea.tsx`, `StatusBar.tsx`, and `GuidedTour.tsx` (unified Preact tree hosting workspace, header/reasoning model selectors wired to `ModelCatalogStore`, all 4 modals, and Guided Tour; exposes typed `window.__actionSightApp` and `window.__actionSightModals`).
   - Deleted all superseded vanilla files (`app.js`, `ModalsRoot.tsx`, `src/renderer/modules/main-window/*`, `dom.js`, `models.js`, `state.js`, `history.js`, `templates.js`, `theme-assets.js`, `preview-mock.html`) and updated `chatgpt-session-flow.test.js`, `ui-tour.test.js`, and all 4 Main Window verify scripts.
7. **Phase 3 Complete — Snip Overlay & Packaging Verification**
   - `src/renderer/stores/snip-geometry.ts` (+ 4 Node unit tests), `src/renderer/components/SnipOverlayApp.tsx`, `src/renderer/snip-overlay.tsx`, and updated `src/renderer/snip-overlay.html`; deleted `src/renderer/snip-overlay.js`.
   - Verified on Windows: `npm run typecheck`, `npm run build:ts`, `npm run build:renderer`, ESLint (0 errors across `src/`, `electron/`, and verify scripts), **244/244** automated tests, all **6/6** offscreen Electron verification scripts, and `npm run package` (win32-x64 ASAR).

---

## Remaining Vanilla Frontend Inventory

| Surface | Files | Approx. Lines | Existing Verification Scripts |
| --- | --- | --- | --- |
| Main Window Model Selector | `src/renderer/modules/models.js` | 308 | `verify-figma-styles.js`, `verify-history-settings-ui.js` |
| Main Window Core | `src/renderer/index.html`, `app.js`, `dom.js`, `main-window-controller.js` (~2,880), `main-window-event-binder.js` (~835), `main-window-renderer.js` (689), `main-window-state.js` (640), `request-session-service.js` (437), `history-conversation-service.js` (280), `ui-tour-runner.js` (277), `ui-mode-controller.js` (241), `attachment-service.js` (208), `stream-session-service.js` (127) | ~6,650 | `verify-figma-styles.js`, `verify-theme-switcher.js`, `verify-history-settings-ui.js`, `verify-project-support.js` |
| Snip Overlay | `src/renderer/snip-overlay.html`, `src/renderer/snip-overlay.js` | 391 | — |

---

## Recommended Incremental Migration Plan

Follow the **"replace, don't layer"** rule: delete superseded vanilla DOM modules and tests as each slice moves to Preact + Zustand. Keep all existing Figma-aligned CSS files (`styles.css`, `modals.css`, `parameter-dropdown.css`, `template-selector.css`, `fonts.css`, `theme-assets.css`) intact.

### Phase 1 — Modals & Shared Model Catalog (Complete)
- All 4 modals (`CatalogModal`, `TemplateModal`, `SettingsModal`, `OnboardingModal`) are Preact components mounted via `ModalsRoot.tsx`, backed by `action-modals-store.ts` and `settings-store.ts`. HTML partials and `getRendererPartial` IPC have been removed.

### Phase 2 — Main Window Deep Stores & Preact Workspace
1. **Build Deep `zustand/vanilla` Stores** (unit-tested in Node via `npm test`):
   - **Workspace Store** (`src/renderer/stores/workspace-store.ts`): templates, pinned default, sidebar ordering (`getOrderedToolsForSidebar`), unified scroll pagination, inline history search with `historyRequestId` stale-response protection, theme state, and sidebar rail collapse state.
   - **Chat & Review Session Store** (`src/renderer/stores/chat-session-store.ts`): active conversation turns, streaming updates/cancellation, review-mode enter/exit/replace lifecycle, reasoning effort (`none`/`low`/`medium`/`high`), Web Access toggle, attachments, voice recording state, and bottom-scroll lock.
   - Connect the header model selector and reasoning popover model picker directly to `ModelCatalogStore`, then delete `src/renderer/modules/models.js`.
2. **Migrate Main Window Views to Preact** (preserving `UITourRunner` target selectors and all CSS classes/IDs):
   - Custom Windows titlebar + Workspace Header (New Chat, Action Parameters flyout, Model Selector, Theme Switcher)
   - Unified Sidebar (`ACTIONS`, `CHATS`, inline search, row tools, pagination, Settings entry)
   - Chat Stream, Prompt Preview, Empty State, and Message Toolbars (Copy/Edit/Support)
   - Composer Card, Attachment Chips, Voice Mic, Web Access Toggle, Reasoning Effort Popover, and Status Bar
3. **Delete Superseded Vanilla Modules**:
   - Remove `dom.js`, `main-window-controller.js`, `main-window-event-binder.js`, `main-window-renderer.js`, `main-window-state.js`, `ui-mode-controller.js`, and `state.js` once replaced.
   - Verify with `verify-figma-styles.js`, `verify-theme-switcher.js`, `verify-history-settings-ui.js`, and `verify-project-support.js` against `dist/renderer/index.html`.

### Phase 3 — Snip Overlay & Final Cleanup
- Migrate `src/renderer/snip-overlay.js` (391 lines) to TypeScript/Preact if desired (canvas/pointer drag logic can stay in a small typed helper).
- Remove any leftover vanilla-only helpers and verify `npm run package` / ASAR loading end-to-end.

---

## Guardrails & Lessons Learned

- **Preserve root height chains:** Every Preact mount root (`#app`) must explicitly set `width: 100%; height: 100%;` when nested inside a `height: 100%; overflow: hidden;` window, otherwise internal flex scroll containers stop scrolling and `scrollIntoView` pushes headers off-screen.
- **Post-render DOM effects:**
  - Use `useLayoutEffect` for viewport-clamped dropdown positioning and focusing newly opened menu options (Chromium ignores `.focus()` while a menu still has `display: none`).
  - Use `useEffect` on selection index for `scrollIntoView({ block: 'nearest' })` so scrolling runs after Preact commits `.is-selected`.
- **Verification scripts (`scripts/verify-*.js`):**
  - The 5 Main Window scripts currently load `src/renderer/index.html` and dynamically `import('./modules/...')` without Vite. Do not make untouched vanilla modules under `src/renderer/modules/` import `.ts` or `zustand/vanilla` until the corresponding verify script(s) are updated to load `dist/renderer/index.html` (following the pattern in `scripts/verify-quick-access.js`).
  - Preact batches state updates in a microtask; tests that dispatch DOM events and immediately query the DOM need `await new Promise((r) => setTimeout(r, 0))` between action and assertion.
- **Project conventions (`AGENTS.md` & global rules):**
  - Read all `memory-bank/` files at session start; keep docs inside `memory-bank/` and `README.md`.
  - Every function must have a docstring; avoid inline comments; no `getattr`/`setattr`/`hasattr`; no speculative fallback chains; use exact `mp-codebase-design` vocabulary (`module`, `interface`, `implementation`, `depth`, `seam`, `adapter`, `leverage`, `locality`).
- **Verification baseline on macOS:**
  - `npm run typecheck`, `npm run build:ts`, `npm run build:renderer`, `npm run lint` (0 errors).
  - `npm test`: **226 / 229 pass** (the 3 failures are pre-existing macOS `/var` vs `/private/var` temp-path symlink assertions in `electron/__tests__/project-support.test.js:17`).
  - Running `npm test` (loopback `127.0.0.1`) and offscreen Electron `scripts/verify-*.js` requires running outside the network/Chromium sandbox on macOS.
