# Renderer Interface: Phase 5 Follow-up

## Original SVG restoration (November 18, 2026)

Implemented the confirmed findings below. Parameters now loads the original day/night active and inactive exports, preserving all three outlined knobs, original fills and aspect ratio. Settings and Search load their original day/night exports directly. Theme switch loads the light/dark originals directly, correcting the light orientation; hover no longer scales or fades the mark and uses neutral control feedback. Local assets contain one theme-switch export per theme, so this does not claim verification of all four Figma hover variants.

Microphone initial markup and dynamic state renderer now use original themed image assets: idle at 18x21px; hover/keyboard focus at the original 32px canvas; recording with day ic_mic_rec / night ic_mic-rec; transcription with day ic_send-message_thinking / night ic_send-m_thinking. Existing recording/processing classes, accessible labels, disabled state and spinner behavior remain. Shared renderThemeIcon handles theme changes without rewriting paths or fills. Files with matching artwork elsewhere remain unchanged.

Verification: `.artifacts/verify-icon-fixes.cjs` passes original asset paths, image decoding, theme selection, Parameters active/disabled state, and microphone idle/real pointer hover/recording/transcription in both themes at 700px/1440px. Production captures in `.artifacts/icon-fixed-{theme}-{width}.png`; compact dark capture visually reviewed. 234/234 automated tests, targeted renderer ESLint and git diff --check pass. Isolated fixtures test renderer states without live microphone hardware, provider calls or user data.

## Workspace Spacing, Composer and Reasoning (November 18, 2026)

Completed the F/H workspace pass in [design-discrepancy-review.md](design-discrepancy-review.md): larger spaced header hit areas, separate neutral outlined 74px input and external toolbar, 26px reasoning button with original 16px brain artwork, centered 194px panel and 16px track/32px thumb. Panel follows its button with an 8px gap, viewport clamping/flip and resize/growth updates. Keyboard slider controls preserve Default/Low/Medium/High; accessible labels/tooltips retain effort explanations. Composer resize observation disconnects with binder teardown. Changed solid colors use the recorded theme palettes; untouched palette exceptions remain in the audit.

234/234 tests, targeted ESLint, chrome/dropdown regression and focused production composer review pass. Both themes at 700px/1440px and both rail states checked, including empty height, external toolbar, attachment/input growth, panel bounds and keyboard effort changes. Captures: `.artifacts/composer-review/`. Isolated fixtures; native macOS, live voice/capture and provider inference remain unverified.

## Typography and General Hover States (November 18, 2026)

- Second implementation pass from [design-discrepancy-review.md](design-discrepancy-review.md), completing G/D. Fresh Figma context/screenshots: light/dark Action rows `1092:339` / `1211:1652`, main scrollbars `1092:206` / `1178:6821`, pagination `1137:998`, Settings entry `953:131` and reasoning button `1162:542`. Read-only Plugin API inspection confirms exact main scrollbar fills, which differ from the mini dropdown palette.
- Keep 13px/600 Actions and 13px/400 Chats. Action labels rest at `#647089` light / `#CBD5E9` dark and become primary on hover/focus; shortcut text is `#9FABC6` / `#8993A9`. Preserve existing flex centering and 19.5px Action line-height: Figma's 33.566px source line-height uses cap trimming and must not be copied into ordinary untrimmed CSS text. Keep 9px history metadata and 12px shortcuts.
- Reasoning pill and pagination now use 13px semibold; Settings entry uses 14px semibold and Settings navigation 13px semibold. Component geometry, Settings entry color/gear variants and composer styling remain in their later phases.
- Root `--control-hover-text`, `--control-hover-bg` and `--control-focus-ring` tokens provide general neutral feedback. Header tools no longer scale/recolor orange on hover; row/message/context buttons use neutral states and retain pinned/active precedence. Sidebar/context/message/reasoning controls, footer status pills and Settings navigation have explicit neutral focus rings. Operational and brand states remain distinct.
- Sidebar/chat share a 14px scrollbar track, transparent 3px side insets, rounded nominal 8px thumb and no arrow buttons. Main scrollbar colors are `#D4DCED` to `#CBD5E9` light and `#58637B` to `#647089` dark; mini dropdown scrollbars retain their existing independent palette. Transparent borders must retain `background-clip: padding-box` during hover.
- `.artifacts/review-typography-hover.cjs` passes actual production markup at 700px/1440px in both themes, expanded/collapsed rails, long labels, empty/populated chats, text roles, pinned/selected/disabled/focus states, painted scrollbar hover colors and native wheel scrolling. Captures are in `.artifacts/typography-hover/`. Verified 100%/125% Electron zoom on Windows 125% display scale; account for device-pixel rounding when measuring borders. Hidden keyboard checks use Chromium focus emulation after loading the page.
- Existing Figma style, chrome/dropdown, Quick Access and history/Settings renderer regressions pass. Checks use isolated sessions and fixture IPC with no real accounts/network requests. Native macOS was not exercised; unit suite was not rerun for this CSS-only pass.

## Header, Footer and Flat Dropdowns (November 18, 2026)

- First implementation pass from [design-discrepancy-review.md](design-discrepancy-review.md), covering header/footer, dropdowns and shadows. Windows title bar is 31px, workspace header and sidebar tabs share 46px, footer is 22px. Light chrome/footer use `#E1E6F1`; dark use `#242638`. Redundant horizontal chrome/header/footer borders are removed. Native macOS framing remains unchanged.
- Title-bar ActionSight text is 13px regular, workspace title/hotkey 16px, footer counts 12px medium and version 10px. At compact widths the support action shows its heart with the existing accessible label/tooltip so counts and status controls do not collide.
- Header model trigger stays 108x26px regardless of model label; ellipsis and a full-label tooltip preserve compact layout. Open grouped menus are 280px wide, viewport bounded and vertically scrollable to accommodate current discovered/provider names rather than copying Figma's short sample labels literally.
- `parameter-dropdown.css` owns shared light/dark dropdown tokens for surfaces, neutral hover outlines, row dividers, text and narrow scrollbars. Main model/parameter menus, Quick Access, Settings provider picker and modal native-select triggers use them. Hover strokes are `#CBD5E9` to `#9FABC6` light and `#51587A` to `#647089` dark. Selected custom options use semibold text; hover and keyboard focus remain visible.
- Original model chevrons downloaded from Figma are `assets/icons/{day,night}/ic_model-chevron.svg`, each naturally 11x6px. Header uses the correct theme export and reverses orientation on opening. Existing parameter and Quick Access icons retain their own assets.
- Main model trigger/options are semantic buttons with listbox state; shared `setModelDropdownOpen` keeps visibility and `aria-expanded` synchronized. Arrow keys, Home/End, Enter/Space selection, Escape, outside click, persistence and focus return are supported. Model labels render with text nodes.
- Removed shadows from composer (including focus), prompt preview, model/parameter menus, parameter flyout, attachment menu and Settings provider picker. Composer drag feedback uses an inset outline. Reasoning panel/modal shadows and the rest of the deferred design backlog are unchanged.
- Focused hidden production-renderer review in `.artifacts/review-chrome-dropdowns.cjs` passes sizes, colors, borders, fixed width, local asset geometry, compact bounds, real pointer and keyboard selection/persistence, both themes, 700px/1440px and expanded/collapsed sidebars. Captures live in `.artifacts/chrome-dropdowns/`. macOS titlebar visibility was simulated on Windows; native macOS runtime was not exercised.
- Existing Figma style checks, Quick Access checks and history/Settings model-wheel checks pass. Full suite passes 234/234; targeted ESLint and whitespace checks pass. Renderer checks use isolated sessions/mocked IPC, no user data or live provider calls. Windows Chromium startup requires escalation.

The historical 38px shared header description below is superseded by this pass.

## Quick Access Model Catalog (October 28, 2026)

- The provider menu still assumed `getModelOptionsWithCurrent()` returned flat `{id, label}` options after the shared helper changed to `{group, items}` groups. This produced blank options with an undefined model ID and unresolved pill labels. This contract mismatch predates the visual alignment changes.
- Quick Access now iterates groups/items, renders nonselectable provider headings and real option buttons, and uses shared `resolveModelLabel`. It loads the shared discovered ChatGPT catalog before initial rendering and reloads it on ChatGPT status/account changes, keeping the main window and Quick Access on the same provider contract.
- `scripts/verify-quick-access.js` reproduced the empty-provider regression before the fix. It now checks OpenRouter choices, discovered plan-model names, valid IDs, mouse and keyboard model selection/persistence without running actions, sign-out/account refresh, custom current models, and all previous action/parameter interactions. Full suite passes 230/230, targeted ESLint and whitespace checks pass. Provider/account endpoints are isolated fixtures, not live service requests.

## Direct Figma Style Alignment (October 28, 2026)

- Source: [PROTOTYPE_Dark](https://www.figma.com/design/XC1Sb9U3FMHW7pXkehI7jj/My-Project?node-id=1178-3151). Direct design context and screenshots were retrieved for dark chat content (`1178:4510`), onboarding in both themes (`883:703`, `918:2660`, `890:601`, `918:2571`, `883:1164`, `918:2966`), dark Action states (`1211:1652`) and both Chat row variants (`1116:758`, `1211:1673`). The connected Starter account then reached its MCP call limit, so this is not a complete fresh audit of every modal/frame.
- Intentional deviations from the original design must remain: optional **Project Support** replaces licensing, AI Connection supports ChatGPT and OpenRouter, and New Chat/Action Parameters stay in the top header. The user explicitly confirmed these structural choices during this pass. Apply Figma visual properties without reverting product behavior or placement.
- `fonts.css` is shared by the main renderer and Quick Access. The local Inter font has a real `wght` axis of 100–900; the old 400-only face forced synthetic heavier text. Form controls inherit Inter instead of the browser's default font. `theme-assets.css` and `modules/theme-assets.js` select original Day/Night SVG exports without overriding their natural sizes.
- User messages use 18px corners on all four sides, 14px padding, a responsive 532px maximum width, no left accent border, and 14px/22px text. Dark user text is `#CBD5E9`, distinct from assistant body text `#E1E6F1`.
- Shared surfaces/text now follow the retrieved slate palette: dark sidebar and composer `#353A50`, primary heading white, secondary `#8993A9`; light primary text `#2F334B`. Actions and Chats have separate hover tokens rather than one shared wash. Dark Action hover is `#5D4849`; Chat hover is `#51587A` (light `#E1E6F1`). Sidebar rows retain the design's lower-right 10px corner; action names are 600 and chat titles 400.
- Hover/focus rules must follow selected-state rules, including enough specificity to beat dark Settings selection. Corrected selected-item precedence in sidebar rows, model and parameter menus, Settings navigation, and Quick Access. Keep keyboard focus feedback and hover tools visible together.
- Onboarding now uses the existing 16px original progress icons for upcoming/current/completed states, original wordmark and five feature icons, source card/footer colors, and compact 600-weight labels. Two missing originals were downloaded from returned Figma asset URLs: Day step 2 upcoming and Night step 3 current. Keep natural SVG sizes; do not replace these with text brackets or approximate inline drawings. The body scrolls within short windows while navigation/footer remain accessible.
- `scripts/verify-figma-styles.js` runs through Electron with isolated IPC fixtures. It reproduced 40 initial failures, then additional selected-menu hover failures, and passes after correction. It checks real pointer input, both selected/unselected states, all onboarding steps, decoded local SVGs/natural geometry, fonts, message corners/colors, bounds, and intentional structure at 700px/1440px in both themes. PNGs are local under `.artifacts/figma-styles/`.
- Verification: 230/230 automated tests and targeted ESLint pass. Existing support renderer checks also pass. No real user database, accounts, or network inference are used by the renderer checks; hidden Chromium startup requires sandbox escalation on Windows.

## History Search and Settings Model Scrolling (October 28, 2026)

- Inline history search dismissal previously called nonexistent `searchHistory`, clearing the input before throwing and leaving the sidebar filtered. Close and Escape now hide the search UI and call `refreshHistoryList('')` unconditionally, including when the field is already empty.
- Hide Chromium's native `::-webkit-search-cancel-button` specifically for `.chat-search-input-inline`. The existing custom close button is the single visible dismissal control for both empty and populated history searches; preserve the input's search semantics.
- Each history refresh increments the controller's `historyRequestId`. Count, search, metadata and pagination responses check this ID before mutating state; superseded failures are ignored too. Starting a refresh resets the pagination loading flag, while an older pagination request cannot clear a newer request's flag. This prevents delayed search results from restoring filters or appending stale conversations after dismissal.
- Settings provider model menus must open with `display: flex`, matching their column layout. The former inline `display: block` overrode CSS and let the inner list grow beyond the menu's 280px clipping boundary. Keep the header and option cards from shrinking and give the list `min-height: 0` so it scrolls within the available space.
- Regression command: `node node_modules/electron/cli.js scripts/verify-history-settings-ui.js`. It loads production HTML/CSS, navigation/controller and Settings listeners with isolated IPC fixtures, checks rendered chat rows after close/Escape/erasing and delayed search/pagination, and uses actual mouse-wheel/click events to reach and persist the 24th model. Verified in both themes at 700px/1200px. Initial checks reproduced both reported defects; a separate delayed-response regression failed before the request-ID guard.
- Verification: 230/230 existing tests and targeted ESLint pass. Hidden Electron UI checks require escalation on this Windows sandbox because Chromium IPC startup is blocked. No real user database, credentials or network requests are used.

## Default Reasoning Mode (October 25, 2026)

- Composer pill, popup title and zero-step slider tooltip display Default for both ChatGPT and OpenRouter. The description is `Default reasoning effort`; it no longer promises disabled reasoning. Explicit Low/Medium/High labels and interactions are unchanged.
- Preserve internal `none` as the explicit Default sentinel, allowing it to override an action's configured reasoning level. Empty/null/unset settings display Default too. ChatGPT omits explicit effort for this choice while retaining summaries; OpenRouter omits its reasoning parameter.
- Add/Edit Action has one `Default (let model decide)` option with value `none`, replacing the previous separate empty Default/None options. Existing empty/null settings select this option when editing, without a database migration.
- Verification: 230/230 automated tests pass, targeted ESLint passes, and an in-memory harness executes the actual `MainWindowRenderer.renderReasoningEffort` for both provider groups with legacy and unset effort values. No new screenshot or live subscriber verification was performed for this text change.

## Project Support (October 25, 2026)

- Assistant messages append `.msg-support-btn` to their existing hover toolbar. The assistant toolbar spans the message width; `margin-left: auto` places Support the Project on the right while existing edit/copy/time remain on the left. Its muted text underlines on hover. It appears with the toolbar on message hover or keyboard focus and reuses delegated `openProjectSupport` handling. User/status messages do not receive this action. Real pointer-hover verification checks hidden/visible states, right alignment, per-message visibility and all three action handlers across both themes and widths.

- The status bar now has static `#supportProjectPill` with Support the Project text and a heart glyph. There is no trial/license status poll, indicator or expiry event.
- Settings replaces the old licensing section with `[data-settings-section="support"]`, optional sponsorship copy and `#supportProjectBtn` (Sponsor the Development).
- Onboarding step 4 is Support the Project with `#onboardingSupportProjectBtn`. It is an underlined anchor with an external-link arrow, populated from the configured checkout URL through `getSupportCheckoutUrl`. It matches Finish prominence and opens checkout without dismissing onboarding; supporting text explicitly names the Polar checkout page.
- All buttons call shared `modules/project-support.js` through the single `open-project-support` IPC. Onboarding receives the validated URL only to populate its anchor href; browser opening still uses the main-process URL. The renderer does not track payment state. Failures produce a notification.
- Connection badges previously styled with the licensing-specific `.trial` class now use `.pending`; license-key CSS and DOM references are removed.
- `scripts/verify-project-support.js` uses production markup and real event listeners with isolated IPC to check all three buttons, onboarding completion, copy and browser failures in both themes at 700px/1200px. Full automated suite passes 155/155 tests.
- Historical licensing behavior elsewhere in the Memory Bank is superseded by [licensingSpec.md](licensingSpec.md).

## Main Header Alignment

- `.sidebar-header-tabs` and `.menubar` share a fixed 38px height, background and bottom border in `styles.css`. Both disable flex shrinking so their lower edges stay aligned.
- The sidebar has no right border, keeping the New Action/Library area and chat header visually continuous.
- The sidebar toggle keeps absolute positioning and the same bottom offset in both states; collapsed styling changes only its horizontal placement and width, preventing a vertical jump.
- Sidebar header tabs use two equal grid columns, a 20px left inset and a 12px gap, with 24px reserved on the right for the collapse arrow. This follows the preview's tab proportions while fitting both existing sidebar widths.
- Verified the production markup in offscreen Electron across light/dark themes, 700px/1200px widths, expanded/collapsed sidebars and simulated Windows/macOS titlebar layouts (16 combinations). Screenshot: `.artifacts/header-dark.png`. All 148 unit tests and `git diff --check` passed.

## Quick Access Dropdowns

- `src/renderer/parameter-dropdown.css` contains the shared `.param-dropdown-*` styles previously defined in `styles.css`. Both `styles.css` and `template-selector.css` import it; the main workspace keeps its existing appearance.
- Quick Access maps its `--ts-*` theme tokens to the shared dropdown tokens and renders parameter triggers and option buttons instead of native `<select>` elements.
- Menus use fixed viewport coordinates to escape the action list's scrolling clip, fit available space, and open above the trigger when necessary. Scrolling the list or resizing closes them.
- Only one provider or parameter menu opens at once. Arrow keys navigate options, Enter selects without running the action, and Escape closes the menu before closing Quick Access. Outside clicks dismiss menus.
- Each parameter update merges with the latest `getTemplateParams` result. Do not capture and reuse an old parameter object across multiple edits, as this overwrites selections in other controls.
- Parameter controls are built for every action and shown for selected, hovered, or keyboard-focused rows. Hover reveals controls without running or selecting the action; opening a parameter menu activates its owning row without rebuilding controls.
- Parameter selection and Escape dismissal return focus to the search field, allowing Up/Down to resume action navigation immediately. Explicitly focusing a parameter trigger still allows keyboard menu navigation. Clicking parameter labels does not execute the action.
- Quick Access uses the same `getOrderedToolsForSidebar` helper as the main sidebar: pinned action, built-in Chat, then remaining actions in their original saved order. Filtering preserves this order and retains the inline prompt entry when applicable.
- Arrow-key action navigation updates selection classes and ARIA state in place, preserving parameter controls and their values.

## Guided Tour

- Configuration remains in `src/renderer/config/tour-steps.json`. Targets now use `#toolsTabPanel`, `.sidebar-header-tabs-content`, `#templateContextBody` and the existing composer, chat and settings elements.
- Status and shortcut are separate regions because status indicators moved to the bottom status bar. Highlight `#hotkeyChip` and `.statusbar-right` separately rather than drawing a single rectangle across the workspace.
- `UITourRunner` attaches fixed layers directly to `document.body`. Its CSS must reference root design tokens; `--pc-*` tokens are scoped to `.modal-root` and are unavailable to these layers.
- Tour cards use exported Day/Night SVG icons, orange headings and accent bars, themed bodies and distinct footer surfaces. Missing Day step 6 and Night step 4 icons were derived from their opposite-theme SVGs using the established slate colors.
- `reveal-sidebar` and `expand-context` hooks use existing toggle buttons to reveal targets. The runner restores initial collapsed states and focus when stopping.
- Highlights measure target rectangles against the viewport and clipping ancestors. A requestAnimationFrame loop follows scrolling, panel transitions and resizing without rebuilding card contents. Stop cancels the loop and removes all layers.
- Tooltip placement measures actual card size, tries the opposite side when needed, and clamps to viewport margins. Missing or fully clipped targets do not receive fabricated highlights.
- The bundled JSON is the configuration source; failed configuration loading logs a warning and ends the tour through its completion callback.

## Shortcut Labels

- All shortcut presentation uses `formatHotkeyForDisplay` in `modules/utils.js`, including Quick Access rows, Settings loading/recording/save/reset, Add/Edit Action bracket labels and recording previews, and onboarding revisited from Settings.
- Windows displays `CommandOrControl`, `CmdOrCtrl` and `Control` as `Ctrl`. macOS displays Command modifiers as `Cmd` and explicit Control modifiers as `Control`; combined shortcuts preserve both modifiers.
- The formatter matches the existing `HotkeyManager.normalizeHotkey` exception: `CommandOrControl+Space` resolves to `Control+Space` on macOS. Other `CommandOrControl` combinations resolve to `Cmd` there.
- Formatting applies only to visible labels. Action modal hidden inputs and recorded state retain Electron accelerator strings. Global save/reset use the canonical `result.hotkey` returned by the main process for state, display and `hotkey-updated` events, keeping the macOS default consistent.

## Verification (October 25, 2026)

- `npm test`: 144 tests passed, including four added regressions for measured tooltip placement, clipping, multiple moving targets, and panel restoration/cleanup.
- Targeted ESLint passed for the selector, tour runner and tour tests; `git diff --check` passed.
- Local `.artifacts/verify-interface.cjs` uses hidden offscreen Electron windows with production HTML/CSS and mocked IPC. It checks all eight steps in both themes, target alignment, viewport bounds, status regions, resize alignment, custom menus, independent parameter persistence and keyboard behavior.
- Screenshots are stored locally in `.artifacts/tour-dark.png`, `.artifacts/quick-access-light.png` and `.artifacts/quick-access-dark.png`. These verify isolated renderer behavior; they do not exercise real account connections or action execution.
- The Windows sandbox blocks spawning test children with `EPERM`; full tests and the hidden Electron verification ran successfully with escalation.
- Follow-up Quick Access verification: `scripts/verify-quick-access.js` runs through Electron as a standalone entry point. It uses an isolated, nonpersistent browser session and mocked IPC, real mouse hover and keyboard input to check hover visibility, mouse/keyboard parameter changes, focus handoff, Enter execution, filtered ordering and unpin ordering. All checks passed; the full 144-test suite and targeted ESLint also passed after these changes.
- Shortcut follow-up: 148/148 tests passed, including four Windows/macOS formatting and accelerator recording regressions in `electron/__tests__/renderer-shortcuts.test.js`. Quick Access renderer verification now checks shortcut labels under simulated Windows/macOS platforms. Local `.artifacts/verify-shortcuts.cjs` also passed Settings load/record/save/reset and Add/Edit Action load/record/save checks for both platforms using actual modal markup and isolated IPC. macOS was simulated in the Windows Electron renderer; native macOS shortcut registration was not exercised.


Header alignment refinement (November 18, 2026): vertically center sidebar collapse/expand control within the shared 46px header using top:50% and translateY(-50%), in both rail states. Tighten actual .active-chat-header gap from 8px to 4px and tool button widths from 30px to 28px, retaining 30px height and original icon dimensions. Removed unused .header-action-tools rules: that wrapper is absent from production markup, so its previous gap/margin refinements did not affect the displayed header. This supersedes earlier 6px tool-group gap/4px title-inset claims. User requested no browser verification; only source/whitespace checks performed, visual review left to the user.
