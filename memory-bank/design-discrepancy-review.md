# ActionSight design discrepancy review

Updated November 20, 2026 after completing theme-switcher behavior and the desktop/Dock versus Windows tray icon split. This document tracks completed work and remaining verification limits. Original work-item letters and note numbers stay stable for cross-referencing.

Checked boxes mean implemented and verified. Unchecked boxes are remaining work; partial sections contain both.

Completed work items: **A, B, C, D, E, F, G, H, I, J, K, L, M and N**. The latest completed passes are **E** (theme-switcher behavior) and **N** (revised full desktop/Dock icon and blue/orange circular Windows tray icon). Global palette normalization and the verification limits below remain open.

## Implementation status

| Item | Original notes | Status | Remaining work |
| --- | --- | --- | --- |
| A. Header/footer | 1, 2, 8, 9 | Complete | Preserve during later layout changes. |
| B. Shadows | 3 | Complete | Reasoning panel treatment is also complete through H. |
| C. Dropdowns | 4, 24 | Complete | Native select popup internals remain platform-rendered. |
| G. Typography | 10, 22; overlaps 8 | Complete | Preserve text roles during component layout work. |
| D. Hover/scrollbars | 5 | Complete | General states and dedicated E variants complete. |
| F. Header tool spacing | 7 | Complete | Final refinement: 28x30px tool hit areas, 4px header gap and vertically centered sidebar toggle. |
| H. Composer/reasoning | 11–15 | Complete | Workspace layout and controls verified; four effort levels preserved. |
| I. History search | 16, 17 | Complete | Implemented motion timing is a refinement; prototype playback timing remains unverified. |
| J. Sidebar selection/tools | 18, 19 | Complete | Preserve persistent selection and nonoverlapping row tools. |
| K. New Action/Library | 20 | Complete | Both theme variants verified. |
| L. Settings entry icon | 21 | Complete | Original themed default/hover artwork, expanded/collapsed sizing and neutral label states verified. |
| E. Theme switcher | 6 | Complete | Original variants, shared colors and persistent click orientation verified. |
| N. Application icon | 25 | Complete | Revised desktop/Dock artwork and blue/orange circular Windows tray asset implemented; native macOS appearance remains unverified. |
| M. Settings modal | 23 | Complete | Preserve current providers/accounts, support, responsive controls and continuous scrolling. |

The completed pass uses a fixed 108x26px main model trigger and viewport-bounded 280px grouped menus for real model names. Header/footer typography is complete. Shared dropdown tokens, neutral hover outlines, selected states and narrow scrollbars are implemented across the main window, Quick Access and Settings model picker; native-select triggers use the neutral palette.

The second pass completes G/D: muted resting Action names and shortcuts, 13px reasoning/pagination/Settings-navigation text, 14px Settings entry text, neutral header/row/message controls and focus cues, and shared sidebar/chat scrollbars. Figma main scrollbar fills differ from mini dropdown scrollbars: light `#D4DCED` to `#CBD5E9`, dark `#58637B` to `#647089`, with a 14px track and nominal 8px thumb (3px transparent side insets). Existing 13px Action/Chat sizes and 9px chat metadata remain unchanged. Source cap-trimmed line boxes are implemented through existing flex centering, retaining the measured 19.5px Action line-height rather than copying Figma's 33.566px trimmed line-height into ordinary CSS text.

Second-pass verification: focused production renderer review in `.artifacts/review-typography-hover.cjs`, captures in `.artifacts/typography-hover/`, both themes at 700px/1440px, expanded/collapsed rails, long labels, empty/populated chats, pinned/selected/disabled/focus states, real painted scrollbar hover colors and wheel scrolling. Checked 100%/125% Electron zoom on the Windows 125% display scale; device-pixel rounding affects nominal border widths. Existing Figma styles, chrome/dropdowns, Quick Access and history/Settings checks pass. Isolated fixtures use no real accounts or network requests; hidden keyboard checks use Chromium focus emulation. Native macOS was not exercised.

Verification for that pass: 234/234 automated tests, targeted ESLint, existing Figma/Quick Access/history–Settings renderer checks, and focused production-renderer captures at 700px/1440px in both themes with expanded/collapsed sidebars. Captures are in `.artifacts/chrome-dropdowns/`; details are in [rendererInterface.md](rendererInterface.md). Checks use isolated sessions and mocked IPC. macOS titlebar visibility was simulated on Windows; native macOS was not exercised.

## Sources and evidence

- [Light prototype, 940:4](https://www.figma.com/design/XC1Sb9U3FMHW7pXkehI7jj/My-Project?node-id=940-4).
- [Dark prototype, 1178:3151](https://www.figma.com/design/XC1Sb9U3FMHW7pXkehI7jj/My-Project?node-id=1178-3151).
- Interactive component boards: light `942:626`, dark `1178:3152`. Individual component context/screenshots were retrieved for model select, composer input, theme switcher, reasoning panel/button, search input/button, Settings button, scrollbar, Action row, New Action, Library and microphone.
- Settings references: light `849:1003`, dark `912:1490`. Their tall frames document scroll content and alternative connection states, not a required 1645px-tall runtime dialog.
- Current implementation inspected in `src/renderer/styles.css`, `modals.css`, `parameter-dropdown.css`, `fonts.css`, `theme-assets.css`, `index.html`, Settings markup and main-window handlers.
- The initial review compared Figma context/screenshots against source rules. The completed first pass subsequently used actual production-renderer captures and interaction checks. Remaining components still require their own rendered comparison; prototype playback/timing measurement remains outstanding.

## Product constraints

- The designer-approved palette boards are authoritative: light [1178:3095](https://www.figma.com/design/XC1Sb9U3FMHW7pXkehI7jj/My-Project?node-id=1178-3095) and dark [1178:3117](https://www.figma.com/design/XC1Sb9U3FMHW7pXkehI7jj/My-Project?node-id=1178-3117). Component-specific verification does not establish app-wide palette compliance. See the audit below before further color work.
- Keep ActionSight naming and current real version. Do not restore PromptCatcher text or Figma's sample version.
- Preserve New Chat and Action Parameters in the top workspace header, as previously agreed. Transfer visual treatment without moving them back to the prototype's right-hand panel.
- Keep ChatGPT Plan, provider grouping/account controls, optional Project Support and guided setup. Do not restore licensing or remove newer features to copy older frames.
- Keep Default/Low/Medium/High reasoning behavior. The reference shows Minimal/Low/Medium/High/Deep; adding or mapping levels is a separate provider/product change.
- Use light and dark component variants. Do not copy light surface colors into dark mode.

## Work items in implementation order

### Palette compliance audit (November 18, 2026)

The user clarified that each theme must use its agreed palette board. A fresh read-only Figma inspection and renderer source audit confirms that the current app does **not** use only those colors. G/D completion describes scoped typography/general-state changes, not app-wide palette enforcement. This audit changed no application styles.

- Light swatches: `#2F334B`, `#647089`, `#9FABC6`, `#FFFFFF`, `#D4DCED`, `#E1E6F1`, `#F1F3F9`, `#F7F8F9`, `#7F8FB3`, `#CBD5E9`, `#FFE6D5`, `#FF822E`, `#F86807`, `#53C657`, `#EB4C4C`.
- Dark swatches: `#2F334B`, `#647089`, `#58637B`, `#272B3F`, `#242638`, `#51587A`, `#6B78C7`, `#394060`, `#353A50`, `#FFFFFF`, `#CBD5E9`, `#E1E6F1`, `#8993A9`, `#5D4849`, `#965C40`, `#F86807`, `#FF822E`, `#53C657`, `#EB4C4C`, `#FFE6D5`. Both groups also contain red annotation dots (`#FF2727`); these are separate from rectangular palette swatches.
- Confirmed source exceptions include shared accent hover `#FF944D` in both themes; green/red state tokens `#22C55E` / `#EF4444` plus dark `--green` / `--red` overrides `#4ADE80` / `#F87171`; Settings chrome `#ECEEF2` light / `#1E2130` dark; many other modal borders/surfaces; Quick Access borders/text/surfaces; dropdown scrollbar hover `#B3C1DD` light and `#7F8FB3` dark (the latter belongs to the light palette only); light reasoning icon ring `#EDF0F7`.
- Further normalization must cover main styles, modal styles, Quick Access, inline/injected styles and theme-specific assets. Resolve colors against the correct theme, not the union of both palettes. Treat translucent overlays, shadows, opacity, antialiasing and user content separately from solid UI color tokens; this source audit is sufficient to disprove exclusivity, not an exhaustive computed-color/asset inventory.

A–C are complete. Remaining sections follow the revised sequence below; partial sections explicitly separate completed work from pending work.

### A. Window chrome and header/footer geometry — notes 1, 2, 8, 9 — COMPLETE

- [x] Separate Windows title bar, workspace header and footer styling; light title bar/footer use `#E1E6F1`, dark use `#242638`.
- [x] Remove redundant title-bar, workspace-header and footer separator borders while retaining sidebar Settings and genuine modal-section dividers.
- [x] Set title bar to 31px, workspace header/sidebar tabs to 46px and footer to 22px; verify expanded/collapsed alignment.
- [x] Set footer counts to 12px medium and retain the 10px version label. Keep support/connection controls within compact bounds; compact support uses its heart with accessible label/tooltip.
- [x] Set workspace title/hotkey to 16px and ActionSight title-bar label to 13px regular.
- [x] Preserve native macOS framing. Custom-titlebar visibility was checked under a simulated platform state on Windows.

### B. Remove excessive elevation — note 3 — COMPLETE

- [x] Remove shadows from model/parameter dropdowns, composer, prompt preview, parameter flyout, attachment menu and Settings model picker.
- [x] Remove composer focus shadows and parameter-trigger open-state halos; retain drag feedback through an outline.
- [x] Keep unrelated modal shadows unchanged. The reasoning panel's separate subtle shadow treatment remains in H.

### C. Model and parameter dropdown design — notes 4, 24 — COMPLETE

- [x] Set main model trigger to a stable 108x26px, 6px corners and 14px semibold text, with label ellipsis, full-label tooltip and a fixed chevron slot.
- [x] Use original theme-specific 11x6px model chevrons and correct their orientation on opening.
- [x] Apply flat surfaces, neutral outlines, row dividers, selected/hover/focus treatment and shared narrow scrollbars.
- [x] Use viewport-bounded 280px grouped menus and bounded vertical scrolling for real model names, rather than copying Figma's short-label menu width literally.
- [x] Reuse dropdown tokens across main model/parameter controls, Quick Access, Settings model picker and modal native-select triggers. Native popup internals remain platform-rendered.
- [x] Preserve provider grouping/discovery and selection persistence; support main model menu arrows, Home/End, Enter/Space, Escape, outside dismissal and focus return.

### G. Typography consistency — notes 10, 22; complements note 8 — COMPLETE

- [x] Retain Inter and verify the loaded local 100–900 weight range and existing form-control inheritance. Both current code and Figma specify 13px semibold Action names and 13px regular Chat titles; a font-family replacement or blanket scaling is not justified.
- [x] Compare sidebar text color, line-height and apparent size under actual Windows 125% display scaling and 100%/125% Electron zoom; retain already matching Action/Chat sizes and flex-centered line boxes.
- [x] Correct footer counts to 12px, workspace title to 16px and header model trigger to 14px. Dropdown text was aligned in C.
- [x] Correct remaining roles: reasoning pill 13px semibold (H), Settings button 14px (L), Settings navigation 13px (M), and pagination 13px. Preserve 9px chat metadata and 12px shortcuts; shortcuts use `#9FABC6` light / `#8993A9` dark.
- [x] Match resting Action name color `#647089` light / `#CBD5E9` dark and primary text on hover/focus. Chat title colors remain independent.

### D. Neutral hover system and scrollbars — note 5 — COMPLETE

- [x] Apply neutral dropdown hover strokes: light `#CBD5E9` to `#9FABC6`, dark `#51587A` to `#647089`; retain visible dropdown selection and keyboard focus.
- [x] Match custom dropdown scrollbar palette, hover and narrow tracks.
- [x] Audit general neutral controls: header tools no longer scale or recolor orange on hover; row tools, context and message buttons share neutral text/fills. Footer status focus uses a neutral ring. Dedicated composer/search/tab/Settings-gear/theme variants remain in their named later phases.
- [x] Audit default, hover, open, selected, disabled and keyboard-focus states independently. Preserve existing row hover versus selection precedence, pinned stars, active message actions, disabled header opacity and orange brand/operational states.
- [x] Match sidebar/chat scrollbar palette, hover, width and track spacing using the source's 14px track with 3px side insets and approximately 8px thumb. Real pointer capture verifies the painted slate hover colors, with native wheel scrolling retained.
- [x] Add explicit neutral keyboard-focus rings to remaining sidebar/context/message/reasoning controls and Settings navigation; selected hover states retain visible feedback. Dedicated component geometry/artwork remains deferred.

### F. Workspace tool spacing — note 7 — COMPLETE

- [x] Increase space around New Chat and Action Parameters and between their group and the active title. Keep them in the header.
- [x] Fit their original icon proportions inside stable hit areas. Determine the final gap from a rendered compact/wide comparison because the prototype places these tools elsewhere and cannot supply a literal header gap.

### H. Composer and reasoning controls — notes 11, 12, 13, 14, 15 — COMPLETE

- [x] Remove composer resting/focus shadows and flatten the reasoning model dropdown through B/C. The reasoning panel itself is still pending.
- [x] Match the empty input's 74px height, 10px radius, 14px placeholder text and 1px light outline: `#E1E6F1` resting, `#CBD5E9` focused. Apply the requested subtle darkening on hover. Replace the remaining orange focus border with the source's neutral treatment; shadows are already removed.
- [x] Put the tool row below the outlined input, as in the reference. Current markup places it inside the same card with an extra horizontal divider. Keep attachments and textarea growth functional and retain the review Replace action.
- [x] Match neutral button hover backgrounds and authentic icons rather than relying on orange recoloring and scale. The microphone reference is a 32px hit area with a rounded slate hover background; recording remains a distinct operational state.
- [x] Correct the reasoning pill to a 26px-high, 6px-radius control with source default/hover/active fills. G has corrected its label to 13px semibold; it remains outlined and fully rounded.
- [x] Compare visible brain artwork, not only its SVG box: current pill uses 16px around a 32-unit viewBox; reference visible pill artwork is approximately 15.5px. Use the original asset at its natural proportions; the slider thumb is a separate, larger brain treatment.
- [x] Change reasoning panel from current 240px width/12px corners to the reference 194x102px baseline, with centered level and model text, light `#F1F3F9` fill/10px corners and dark `#51587A` fill/6px corners. Adapt height if real dynamic model text requires wrapping; preserve model switching and explain Default accessibly.
- [x] Match the reference's approximately 16px slider track and larger thumb rather than the current 24px track. Retain four functional steps until a separate reasoning-level change is authorized.
- [x] Anchor the panel to the reasoning button with a proposed 6–8px gap and viewport clamping. Current CSS anchors above the entire composer (`bottom: calc(100% + 8px); left: 12px`), causing the excessive distance. Flip only if the available space requires it and update on resizing/input growth.

### I. History search — notes 16, 17 — COMPLETE

- [x] Retain original local search artwork at natural dimensions (15px export canvas around the approximately 14.24x14.6px glyph), add original light/dark hover exports, and keep the trigger unfilled.
- [x] Keep the search icon mounted and move it from the right of CHATS to the left of the inline search field when activated. Preserve input focus, Escape/close, focus return and recent-history restoration.
- [x] Remove fill and border from the activated inline search wrapper, as explicitly requested. This is a deliberate refinement: Figma's standalone Search_Input sample still shows a subtle outline. Retain a neutral keyboard-focus underline without reintroducing the permanent box.
- [x] Provide reduced-motion behavior. The implemented 180ms ease transition is a refinement; exact prototype playback duration/easing remains unverified.

### J. Selected sidebar rows and row-tool spacing — notes 18, 19 — COMPLETE

- [x] Persist orange selected labels with theme-tinted fills (`#FFE6D5` light / `#5D4849` dark), including on hover/focus. Tool icons retain their original neutral/pinned artwork.
- [x] Preserve unselected Action versus Chat hover differences, pinned state and built-in Chat protection. The inspected Action component supplies default/hover variants, so persistent selection styling is a requested refinement, not a fully specified Figma state.
- [x] Remove the extra 14px tool inset, retain the row's 14px padding, and keep rows at 34px even when tools appear. Reserve a separate lower-right 10px delete hit area with original 6px artwork; verify tool/delete bounds and long-label truncation at narrow/wide sizes.

### K. New Action and Library hover — note 20 — COMPLETE

- [x] New Action: `#FF822E` and white text at rest, `#F86807` and `#FFE6D5` text on hover/keyboard focus in both themes. Scoped sidebar token leaves unrelated accent controls unchanged.
- [x] Library: `#FFE6D5` light / `#5D4849` dark hover fill with `#F86807` border/text. Keep 28px height, top-only rounded corners and aligned baselines; provide neutral keyboard-focus outlines on both tabs.

### L. Settings entry icon — note 21 — COMPLETE

- [x] Restore original themed default gear artwork. Entry now uses exact-sized Figma exports for both expanded and collapsed states; the earlier original `ic_settings-section.svg` restoration is superseded for this callsite.
- [x] Add original light/dark hover gear variants, also used for keyboard focus. Eight local exports cover theme, rail and interaction states without scaling or redrawing artwork.
- [x] Match expanded/collapsed geometry: approximately 18.309px expanded, distinct 26px collapsed exports, and a 4.272px icon/label gap. Natural asset dimensions are preserved.
- [x] Set Settings label to 14px semibold through G.
- [x] Match source label/hover treatment: light #647089 to #2F334B; dark #FFFFFF to #CBD5E9. Hover/focus keeps a transparent background with a neutral keyboard outline. Collapsed button retains an explicit Settings accessible name and tooltip. Exact prototype transition timing remains unverified.

Implementation/verification (November 19): Figma context/screenshots `953:131`, `1211:2048`, `1202:291`, `1211:1703`. Downloaded original default/hover exports for both themes and rail states as `assets/icons/{day,night}/ic_settings-entry*.svg`. Expanded hover exports use off-palette #F96806 in Figma; mapped only that fill to approved #F86807, preserving geometry. Focused production checks pass at 700px/1440px in both themes/rail states, including real pointer hover, keyboard focus, local decoding/natural sizing, neutral text, transparent backgrounds, focus outline and accessible name. Captures/computed styles: `.artifacts/settings-entry-audit/`, harness `.artifacts/audit-settings-entry.cjs`. Compact expanded light and collapsed dark captures visually inspected. CSS/markup-only pass; unit suite was not rerun. Native macOS and exact prototype timing remain unverified.

### E. Theme switcher — note 6 — COMPLETE

- [x] Use all four original 24px SVG exports from fresh context/screenshot `953:175`, with transparent backgrounds and no scale/fade treatment.
- [x] Use source orange `#FF822E` and blue `#6B78C7` in both themes. Orange rests left in light and right in dark; hover previews the opposite arrangement. The user explicitly requested the shared pair, so this component deliberately retains Figma's blue in light mode despite its absence from the light palette board.
- [x] Click persists the new theme and holds the preview orientation while the pointer remains over the control; leaving keeps the committed theme's default orientation. Leaving without clicking cancels the preview. Enter/Space, accessible labels/pressed state, saved-theme loading and rejected-save rollback are verified. No arbitrary motion timing is assigned; exact prototype playback timing remains unverified.

Implementation/verification (November 20): mounted `assets/icons/{day,night}/ic_theme-switcher{,-hover}.svg` exports retain their original colors and natural dimensions. Pointer entry stores a preview target; rendering the persisted theme commits that preview, preventing a second inversion while hovered. Pointer leave clears the preview. Removed unused old theme-half tokens and changed keyboard focus to the neutral ring. Corrected an adjacent misplaced listener closure that registered the legacy New Chat toolbar listener inside theme clicks. `scripts/verify-theme-switcher.js` passes both themes at 700px/1440px with expanded/collapsed rails, real pointer input, artwork-side comparison across click, hover cancellation, saved-theme loading, native Enter/Space input and save rejection. Captures in `.artifacts/theme-switcher/`; compact light/dark captures visually inspected. 234/234 unit tests and targeted ESLint pass. Fixtures use no real user settings/accounts or network services; native macOS and prototype timing remain unverified.

### N. Main application icon — note 25 — COMPLETE

- [x] User clarified the intended artwork: revised full speech-bubble icon at [2356:850](https://www.figma.com/design/XC1Sb9U3FMHW7pXkehI7jj/My-Project?node-id=2356-850), for desktop/app icons and the macOS Dock. This supersedes the earlier tentative title-bar interpretation.
- [x] Download the original SVG as `assets/icon.svg` and regenerate `icon.png`, `icon.ico` and `icon.icns`, retaining geometry, fills, transparency and aspect ratio on centered square canvases. Existing Forge app/installer icon references consume the updated containers. Explicit macOS `app.dock.setIcon` uses the full PNG in development and packaged runtime.
- [x] Windows tray uses separate `assets/tray.ico` derived from the existing blue/orange `top_left_blue.png` circular header mark, at standard and scaled sizes. It stays blue/orange in either theme, per the latest user preference (superseding the earlier black version). Title-bar assets and the empty-state rocket are unchanged.

Implementation/verification (November 20): `npm run generate:icons` uses Electron canvas rendering of original assets to build PNG-backed Windows ICO representations at 16/20/24/32/40/48/64/128/256px and macOS ICNS representations through 1024px Retina. `scripts/generate-icns.js` now refreshes an older ICNS when its PNG source is newer, rather than retaining stale artwork. `scripts/verify-app-icons.js` verifies native Windows ICO decoding, every embedded PNG size/transparency, ICNS signatures/element lengths and Retina representations, and the real tray setup function with an isolated Tray stub. Full and tray previews on light/dark backgrounds in `.artifacts/app-icons/preview.png` were visually inspected. 234/234 tests, targeted ESLint and whitespace checks pass. No live tray or real app/user data was launched; native macOS Dock/installer appearance and an installed Windows shortcut remain unverified. Rebuilding/reinstalling is required to update existing OS desktop shortcuts; shell icon caches can retain the prior image.

### M. Settings modal visual pass — note 23 — COMPLETE

- [x] Align provider model picker and native-select trigger styling through C, including flat menus, neutral outlines, typography and scroll behavior. Preserve this during the modal pass.
- [x] Rework the existing modal in place: 590px baseline, 164px navigation, 412px usable section column plus 14px scrollbar, 43px header and 14px section insets. Height is bounded to 88vh/760px with internal scrolling. Below 560px, navigation becomes a horizontal scroll strip.
- [x] Match light chrome `#E1E6F1`, light sections `#F7F8F9`, dark chrome `#242638`, dark sections `#353A50`, 10px corners and flat dividers. Scoped Settings tokens correct the earlier palette exceptions without changing other modal palettes.
- [x] Correct header/nav/text roles, 26px controls, original bracket/checkbox/header/chevron artwork, keyboard-accessible startup checkbox/theme segments, model row labels/ellipsis and neutral control states. Native select/date popup internals remain platform-rendered.
- [x] Keep continuous scrolling and scroll-spy, including the last section and reduced-motion navigation. Retain one Cloud Sync section with real status states, ChatGPT account controls, manual keys, guided setup and optional project support. Reconnect remains enabled on sync errors even when connected is still true. Cleanup labels now accurately say Last 30/90 days, preserving the existing recent-date filter and confirmation requirement.

## Revised sequence and acceptance

1. **Complete — foundation (A, B, C).** Header/footer, named shadow removal and dropdowns are implemented and verified. Avoid reopening this work unless a later change causes a regression.
2. **Complete — typography and general states (G, D).** Remaining text roles and general non-dropdown hover/focus/scrollbar tokens are implemented. Preserve them through the component-specific layout/artwork passes below.
3. **Complete — workspace (F, H).** Header-tool spacing, composer geometry/tool placement and reasoning panel sizing/anchoring are implemented. Preserve the final header refinement recorded below.
4. **Complete — sidebar (I, J, K, L).** History search, persistent selection, row-tool spacing, tab hover states and Settings entry variants/geometry are complete. Exact prototype transition timing remains a verification limit.
5. **Complete — theme and brand assets (E, N).** Theme-switcher behavior and desktop/Dock versus Windows tray artwork are implemented and verified within the recorded platform limits. Exact prototype timing and native macOS/installed-shell appearance remain unverified.
6. **Complete — Settings modal (M).** Geometry, section surfaces, controls, artwork, responsive scrolling and dynamic scroll-spy are implemented while preserving current providers/accounts, Project Support and real connection states.

After **each phase**, compare the affected production renderer at 1440x900 and a compact supported window in both themes. Check expanded/collapsed sidebars where relevant, long labels, hover/selection/focus, keyboard operation and viewport bounds. Reuse the existing isolated renderer checks and run checks appropriate to the changes; do not postpone validation until all phases are complete.

For workspace/sidebar changes, additionally exercise empty/populated chats, attachments and textarea growth, reasoning persistence, search close/Escape and stale-result protection. For Settings, exercise scrolling and connected/disconnected/error states. Retain checks for completed header/footer geometry, fixed dropdown widths and model persistence throughout.

## Remaining decisions and verification limits

- Exact motion timing/easing for theme/search still requires prototype playback verification.
- Header-tool gap needs a rendered compact/wide comparison because Figma places those controls elsewhere.
- Persistent orange sidebar selection is a requested refinement; the inspected Action component only specifies default/hover variants.
- Main-icon scope is resolved: revised full desktop/Dock artwork, existing blue/orange circular Windows tray mark, unchanged title-bar/rocket assets. Native macOS and installed-shell appearance remain unverified.
- The model-width decision is resolved for this pass: 108px trigger, 280px grouped menu, both verified at compact/wide sizes.
- Native select popup internals remain OS-rendered; native macOS runtime appearance has not been verified.

## Settings implementation (November 19, 2026)

M completed from fresh light `849:1003` / dark `912:1490` context/screenshots. Scoped Settings tokens follow the recorded theme palettes, original local assets replace approximate controls, and the 590px dialog retains all current product sections with adaptive internal scrolling. Its provider picker is 280px and supports existing persistence/wheel scrolling. Section resize observation keeps scroll-spy current as account/status details grow. Fixed modal stacking above the sidebar search icon and the disabled sync Reconnect error state. Cleanup labels now match the unchanged Last 30/90 days filter. The dark close export's #66728B fill is explicitly mapped to approved #647089 with geometry intact; the light theme's off-palette inactive theme color is mapped to #9FABC6.

Verification: 234/234 tests, targeted lint and existing Figma styles/history-Settings/ChatGPT Settings/support renderer checks pass. `.artifacts/review-settings.cjs` verifies both themes at 1440x900, 700x900, 700x500 and 480x600, including visible solid palette colors, local asset loading/natural geometry, scroll-spy after account expansion, connected/disconnected/error states, long labels, hover/focus, modal stacking, model bounds, keyboard startup/theme, shortcut saving, manual keys, support and cleanup confirmation. Captures in `.artifacts/settings-review/`; compact top/account views in both themes and the short dark sync-error view visually inspected. Isolated fixtures use no real accounts/data/provider calls. Native macOS, native popup interiors and live OAuth/sync remain unverified; other modal/global palette exceptions remain open.

## Sidebar implementation (November 19, 2026)

I/J/K completed against fresh Figma component context and screenshots: light/dark Search `1020:49` / `1211:1517`, Action rows `1092:339` / `1211:1652`, New Action `953:81` / `1211:2033`, and Library `953:80` / `1211:2028`. Default search artwork and transparent hover background were already correct. Added original hover SVGs, mounted icon movement and unboxed input with focus return/reduced motion. Persistent orange selection is the requested refinement; exact search prototype timing remains unverified. All changed solid colors belong to the corresponding recorded theme palette; unrelated global palette exceptions remain open.

Verification: 234/234 tests, targeted ESLint, existing Figma styles/history-Settings renderer checks and focused `.artifacts/review-sidebar.cjs` pass. Focused production checks exercise both themes at 700px/1440px, actual pointer hover, natural local asset geometry, animation, focus return, reduced motion, selected rows, rail collapse and long-label/tool/delete bounds. Captures in `.artifacts/sidebar-review/`; compact light/dark row and dark search captures visually inspected. Isolated fixtures use no real data/accounts or provider calls; native macOS remains unverified.

## Workspace implementation (November 18, 2026)

F/H workspace pass: header controls use 30px hit areas, 6px group gap and an extra 4px title inset. The input is a separate 74px minimum-height card with a 10px radius, neutral theme outlines and a toolbar below it. Empty attachments no longer reserve space; populated attachments and textarea growth expand the input. Neutral microphone/send/tool hover feedback preserves recording, stop, Web Access and Replace states. Pill uses original 16px brain exports, 26px height and 6px corners. Panel has a 194x102px baseline, centered text, theme fill/radius, a 16px track and 32px thumb. Default explanation remains available through accessible labels/tooltips. Four levels and model switching remain unchanged. Fixed positioning anchors the panel 8px above its button, clamps viewport bounds and flips below when needed; composer ResizeObserver and window resize update it. Slider supports arrows/Home/End and reports its value accessibly.

Verification: 234/234 automated tests, targeted ESLint, existing chrome/dropdown checks and `.artifacts/review-composer.cjs` pass. Focused checks exercise actual composer listeners, both themes at 700px/1440px, both rail states, separate toolbar, empty height, attachment/input growth, panel bounds and keyboard Default/High selection. Captures in `.artifacts/composer-review/`; dark compact capture visually inspected. Fixtures use isolated IPC without real accounts or inference. Native macOS, live microphone/capture and provider calls were not exercised. Changed solid workspace colors use the theme-specific palette; this pass does not establish global palette compliance. The earlier audit remains applicable to untouched surfaces.

Workspace refinement: per user feedback, header gaps are now 6px between tool hit areas and 4px extra before the title. Reasoning effort selection uses neutral label and slider fill colors at every level, including Default. This supersedes the historical orange non-default effort treatment.

Icon follow-up audit: [icon-rendering-audit.md](icon-rendering-audit.md) records confirmed local-export differences in Parameters, Settings, Search, microphone colors/state mapping and light theme orientation, with production/direct-file comparisons in both themes. Audit only; icon repairs remain pending.

Icon restoration implemented: Parameters/Settings/Search/theme switch now load original local day/night SVGs; microphone also selects original hover/recording/transcription assets. Verified both themes/widths and 234 tests. This completes artwork corrections identified by the local audit, not the full remaining I/L/E search motion, collapsed Settings variant or Figma theme-hover work. See [icon-rendering-audit.md](icon-rendering-audit.md).

Composer border correction (November 18, 2026): fresh Figma inspection confirms dark Message_Input-Dark `1211:3206` has no root strokes and its background `1211:3187` has a disabled #51587A stroke. Screenshot confirms the borderless resting state. Dark composer now reserves a transparent 1px border and reveals #51587A on hover/focus, without layout shift. Light variants `987:69` / `987:74` / `987:77` explicitly retain #E1E6F1 resting and #CBD5E9 focus strokes. The dark standalone component has no prototype reactions; hover/focus reveal is an implementation refinement, not a verified dark variant.


Header alignment refinement (November 18, 2026): vertically center sidebar collapse/expand control within the shared 46px header using top:50% and translateY(-50%), in both rail states. Tighten actual .active-chat-header gap from 8px to 4px and tool button widths from 30px to 28px, retaining 30px height and original icon dimensions. Removed unused .header-action-tools rules: that wrapper is absent from production markup, so its previous gap/margin refinements did not affect the displayed header. This supersedes earlier 6px tool-group gap/4px title-inset claims. User requested no browser verification; only source/whitespace checks performed, visual review left to the user.
