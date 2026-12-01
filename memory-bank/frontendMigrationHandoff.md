# Frontend Migration Handoff: Preact + Zustand + Vite

- **Date:** 2026-12-01
- **Status:** Foundation + Proving Ground (**Model Catalog** store & **Quick Access**) complete; Main Window, Modals, and Snip Overlay remain to be migrated.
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

---

## Remaining Vanilla Frontend Inventory

| Surface | Files | Approx. Lines | Existing Verification Scripts |
| --- | --- | --- | --- |
| Main Window Model Selector | `src/renderer/modules/models.js` | 308 | `verify-figma-styles.js`, `verify-history-settings-ui.js` |
| Settings Modal | `src/renderer/modals/settings-modal.html`, `src/renderer/modules/modals/settings-modal.js` | 1,602 | `verify-chatgpt-auth-ui.js`, `verify-history-settings-ui.js`, `verify-project-support.js` |
| Add / Edit Action Modal | `src/renderer/modals/template-modal.html`, `src/renderer/modules/modals/template-modal.js` | 387 | `electron/__tests__/renderer-shortcuts.test.js` |
| Action Library Modal | `src/renderer/modals/catalog-modal.html`, `src/renderer/modules/modals/catalog-modal.js` | 341 | — |
| Onboarding Wizard | `src/renderer/modals/onboarding.html` + listeners in `main-window-event-binder.js` | ~250 | `verify-figma-styles.js`, `verify-project-support.js` |
| Main Window Core | `src/renderer/index.html`, `app.js`, `dom.js`, `main-window-controller.js` (2,892), `main-window-event-binder.js` (1,071), `main-window-renderer.js` (689), `main-window-state.js` (640), `request-session-service.js` (437), `history-conversation-service.js` (280), `ui-tour-runner.js` (277), `ui-mode-controller.js` (241), `attachment-service.js` (208), `stream-session-service.js` (127) | ~6,890 | `verify-figma-styles.js`, `verify-theme-switcher.js`, `verify-history-settings-ui.js`, `verify-project-support.js` |
| Snip Overlay | `src/renderer/snip-overlay.html`, `src/renderer/snip-overlay.js` | 391 | — |

---

## Recommended Incremental Migration Plan

Follow the **"replace, don't layer"** rule: delete superseded vanilla DOM modules and tests as each slice moves to Preact + Zustand. Keep all existing Figma-aligned CSS files (`styles.css`, `modals.css`, `parameter-dropdown.css`, `template-selector.css`, `fonts.css`, `theme-assets.css`) intact.

### Phase 1 — Modals & Shared Model Catalog
1. **Action Library Modal & Add/Edit Action Modal**:
   - Build Preact components (`CatalogModal.tsx`, `TemplateModal.tsx`) backed by focused `zustand/vanilla` stores (template CRUD, shortcut recording, catalog install state) with direct Node unit tests.
   - Mount them from `index.html` (or a shared modal root) and remove `catalog-modal.js`, `template-modal.js`, and their HTML partials.
2. **Settings Modal**:
   - Design a deep TypeScript **Settings Store** (`src/renderer/stores/settings-store.ts`, `zustand/vanilla` behind an injected IPC seam) owning Shortcut, Startup, Theme, Provider Model Overrides, OpenRouter OAuth/API key, ChatGPT Plan accounts, Cloud Sync status/actions, Support checkout, and History Cleanup preview/delete.
   - Reuse `ModelCatalogStore` for provider model selection.
   - Build `SettingsModal.tsx` (preserving continuous scroll, `ResizeObserver` scroll-spy, keyboard theme radio/checkbox support, and exact Figma tokens/DOM contracts).
   - Switch `verify-chatgpt-auth-ui.js`, `verify-history-settings-ui.js`, and `verify-project-support.js` to load `dist/renderer/index.html` as needed, then delete `settings-modal.js` and `settings-modal.html`.
3. **Onboarding Wizard**:
   - Migrate `onboarding.html` + its binder listeners to `OnboardingModal.tsx`.
   - Once all 4 modals are Preact components, remove `getRendererPartial` IPC and `src/renderer/modals/*.html`.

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
