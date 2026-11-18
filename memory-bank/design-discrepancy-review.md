# ActionSight design discrepancy review

Updated November 18, 2026 after the header/footer, shadow and dropdown implementation pass. This document tracks completed work and the remaining design backlog. Original work-item letters and note numbers stay stable for cross-referencing.

Checked boxes mean implemented and verified in the first pass. Unchecked boxes are remaining work; partial sections contain both.

## Implementation status

| Item | Original notes | Status | Remaining work |
| --- | --- | --- | --- |
| A. Header/footer | 1, 2, 8, 9 | Complete | Preserve during later layout changes. |
| B. Shadows | 3 | Complete | Reasoning panel treatment belongs to H. |
| C. Dropdowns | 4, 24 | Complete | Native select popup internals remain platform-rendered. |
| G. Typography | 10, 22; overlaps 8 | Partial | Remaining sidebar, reasoning and Settings text roles. |
| D. Hover/scrollbars | 5 | Partial | Non-dropdown controls and sidebar/chat scrollbars. |
| F. Header tool spacing | 7 | Planned | Gaps and hit areas for New Chat/Parameters. |
| H. Composer/reasoning | 11–15 | Partial | Composer layout, focus treatment, controls and reasoning panel. |
| I. History search | 16, 17 | Planned | Glyph, transition and unboxed input. |
| J. Sidebar selection/tools | 18, 19 | Planned | Orange selection and tool spacing. |
| K. New Action/Library | 20 | Planned | Correct hover variants. |
| L. Settings entry icon | 21 | Planned | Gear variants and label treatment. |
| E. Theme switcher | 6 | Planned | Shared colors, swapped sides and hover variants. |
| N. Application icon | 25 | Needs reference confirmation | Identify the intended mark before replacing artwork. |
| M. Settings modal | 23 | Partial | Full modal visual pass; dropdown work is complete. |

The completed pass uses a fixed 108x26px main model trigger and viewport-bounded 280px grouped menus for real model names. Header/footer typography is complete. Shared dropdown tokens, neutral hover outlines, selected states and narrow scrollbars are implemented across the main window, Quick Access and Settings model picker; native-select triggers use the neutral palette.

Verification for that pass: 234/234 automated tests, targeted ESLint, existing Figma/Quick Access/history–Settings renderer checks, and focused production-renderer captures at 700px/1440px in both themes with expanded/collapsed sidebars. Captures are in `.artifacts/chrome-dropdowns/`; details are in [rendererInterface.md](rendererInterface.md). Checks use isolated sessions and mocked IPC. macOS titlebar visibility was simulated on Windows; native macOS was not exercised.

## Sources and evidence

- [Light prototype, 940:4](https://www.figma.com/design/XC1Sb9U3FMHW7pXkehI7jj/My-Project?node-id=940-4).
- [Dark prototype, 1178:3151](https://www.figma.com/design/XC1Sb9U3FMHW7pXkehI7jj/My-Project?node-id=1178-3151).
- Interactive component boards: light `942:626`, dark `1178:3152`. Individual component context/screenshots were retrieved for model select, composer input, theme switcher, reasoning panel/button, search input/button, Settings button, scrollbar, Action row, New Action, Library and microphone.
- Settings references: light `849:1003`, dark `912:1490`. Their tall frames document scroll content and alternative connection states, not a required 1645px-tall runtime dialog.
- Current implementation inspected in `src/renderer/styles.css`, `modals.css`, `parameter-dropdown.css`, `fonts.css`, `theme-assets.css`, `index.html`, Settings markup and main-window handlers.
- The initial review compared Figma context/screenshots against source rules. The completed first pass subsequently used actual production-renderer captures and interaction checks. Remaining components still require their own rendered comparison; prototype playback/timing measurement remains outstanding.

## Product constraints

- Keep ActionSight naming and current real version. Do not restore PromptCatcher text or Figma's sample version.
- Preserve New Chat and Action Parameters in the top workspace header, as previously agreed. Transfer visual treatment without moving them back to the prototype's right-hand panel.
- Keep ChatGPT Plan, provider grouping/account controls, optional Project Support and guided setup. Do not restore licensing or remove newer features to copy older frames.
- Keep Default/Low/Medium/High reasoning behavior. The reference shows Minimal/Low/Medium/High/Deep; adding or mapping levels is a separate provider/product change.
- Use light and dark component variants. Do not copy light surface colors into dark mode.

## Work items in implementation order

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

### G. Typography consistency — notes 10, 22; complements note 8 — PARTIAL

- [x] Retain Inter and verify the loaded local 100–900 weight range and existing form-control inheritance. Both current code and Figma specify 13px semibold Action names and 13px regular Chat titles; a font-family replacement or blanket scaling is not justified.
- [ ] Compare remaining sidebar text color, line-height and apparent size under actual zoom/device scaling before changing already matching font sizes.
- [x] Correct footer counts to 12px, workspace title to 16px and header model trigger to 14px. Dropdown text was aligned in C.
- [ ] Correct remaining roles: reasoning pill 13px (H), Settings button 14px (L) and Settings navigation 13px (M). Verify helper/meta text separately; several reference labels intentionally remain 9–12px.
- [ ] Match resting Action name color `#647089` in light mode and darker text on hover; current Action names inherit the darker primary sidebar color even at rest.

### D. Neutral hover system and scrollbars — note 5 — PARTIAL

- [x] Apply neutral dropdown hover strokes: light `#CBD5E9` to `#9FABC6`, dark `#51587A` to `#647089`; retain visible dropdown selection and keyboard focus.
- [x] Match custom dropdown scrollbar palette, hover and narrow tracks.
- [ ] Audit remaining neutral controls. The note's "C6 -> B3" is shorthand, not a complete color specification to apply globally.
- [ ] Audit default, hover, open, selected, disabled and keyboard-focus states independently. Orange remains appropriate for selected/action states and brand buttons.
- [ ] Match remaining scrollbar thumb palette, hover, width and track spacing in sidebar and chat. Current sidebar scrollbar is 5px; the reference has a 14px track with an approximately 8px thumb. Do not turn scrollbar hover orange.
- [ ] Verify keyboard focus and selected/hover precedence on the remaining controls; dropdown behavior is already covered.

### F. Workspace tool spacing — note 7 — PLANNED

- [ ] Increase space around New Chat and Action Parameters and between their group and the active title. Keep them in the header.
- [ ] Fit their original icon proportions inside stable hit areas. Determine the final gap from a rendered compact/wide comparison because the prototype places these tools elsewhere and cannot supply a literal header gap.

### H. Composer and reasoning controls — notes 11, 12, 13, 14, 15 — PARTIAL

- [x] Remove composer resting/focus shadows and flatten the reasoning model dropdown through B/C. The reasoning panel itself is still pending.
- [ ] Match the empty input's 74px height, 10px radius, 14px placeholder text and 1px light outline: `#E1E6F1` resting, `#CBD5E9` focused. Apply the requested subtle darkening on hover. Replace the remaining orange focus border with the source's neutral treatment; shadows are already removed.
- [ ] Put the tool row below the outlined input, as in the reference. Current markup places it inside the same card with an extra horizontal divider. Keep attachments and textarea growth functional and retain the review Replace action.
- [ ] Match neutral button hover backgrounds and authentic icons rather than relying on orange recoloring and scale. The microphone reference is a 32px hit area with a rounded slate hover background; recording remains a distinct operational state.
- [ ] Correct the reasoning pill to a 26px-high, 6px-radius control with 13px label, source default/hover/active fills. Current pill is outlined, fully rounded and uses 11px text.
- [ ] Compare visible brain artwork, not only its SVG box: current pill uses 16px around a 32-unit viewBox; reference visible pill artwork is approximately 15.5px. Use the original asset at its natural proportions; the slider thumb is a separate, larger brain treatment.
- [ ] Change reasoning panel from current 240px width/12px corners to the reference 194x102px baseline, with centered level and model text, light `#F1F3F9` fill/10px corners and dark `#51587A` fill/6px corners. Adapt height if real dynamic model text requires wrapping; preserve model switching and explain Default accessibly.
- [ ] Match the reference's approximately 16px slider track and larger thumb rather than the current 24px track. Retain four functional steps until a separate reasoning-level change is authorized.
- [ ] Anchor the panel to the reasoning button with a proposed 6–8px gap and viewport clamping. Current CSS anchors above the entire composer (`bottom: calc(100% + 8px); left: 12px`), causing the excessive distance. Flip only if the available space requires it and update on resizing/input growth.

### I. History search — notes 16, 17 — PLANNED

- [ ] Use the original approximately 14.24x14.6px search glyph and its darker hover variant; remove the current filled hover tile.
- [ ] Keep the search icon mounted and move it from the right of CHATS to the left of the inline search field when activated, rather than simply swapping hidden containers. Preserve focus, Escape/close and recent-history restoration.
- [ ] Remove fill and border from the activated inline search wrapper, as explicitly requested. This is a deliberate refinement: Figma's standalone Search_Input sample still shows a subtle outline. Retain a keyboard-focus cue without reintroducing the permanent box.
- [ ] Treat motion duration/easing as unverified until prototype playback is checked; provide reduced-motion behavior.

### J. Selected sidebar rows and row-tool spacing — notes 18, 19 — PLANNED

- [ ] Treat orange selection as a requested persistent state distinct from hover: use the established theme-specific orange-tinted row fill and orange selected label/accent, rather than applying saturated orange to every icon. Current selected rows use a slate highlight.
- [ ] Preserve Action versus Chat hover differences, pinned state and built-in Chat protection. The inspected Action component supplies default/hover variants, so exact persistent selection styling is an interpretation of the note, not a fully specified Figma state.
- [ ] Reduce the extra right inset of Action hover tools: current `.tool-item-actions` adds 14px inside an already padded row. Align the final tool near the reference right edge while reserving the small lower-right delete control. Verify no icon overlap or label collision in narrow mode.

### K. New Action and Library hover — note 20 — PLANNED

- [ ] New Action: use `#FF822E` at rest and darker `#F86807` on hover, with the source light text treatment. Current accent-hover is lighter `#FF944D`.
- [ ] Library: on light hover use `#FFE6D5` fill with `#F86807` border/text; use the corresponding dark source variant. Keep 28px height, top-only rounded corners and aligned baselines.

### L. Settings entry icon — note 21 — PLANNED

- [ ] Use original default/hover gear variants rather than a generic gear or color/scale-only approximation. Expanded reference gear is approximately 18.3px; collapsed rail uses a distinct 26px treatment.
- [ ] Match label transition from muted to primary and 14px semibold type. Verify both hover transition and the expanded/collapsed transition because "on transition" is ambiguous.

### E. Theme switcher — note 6 — PLANNED

- [ ] Replace current opacity/scale hover with the original four source variants: light default/hover and dark default/hover (`953:175`).
- [ ] Use the same orange/blue pair in both themes, with their positions swapped. Current tokens instead change the non-orange half from `#2F334B` to `#6B78C7` while leaving orange on the same side.
- [ ] Preserve persisted theme state and accessible labels; verify actual prototype transition behavior before assigning animation duration/easing.

### N. Main application icon — note 25 — NEEDS REFERENCE CONFIRMATION

- [ ] Working interpretation: the small application logo in the title bar, not the empty-state rocket. Figma shows approximately 17x18px artwork; current code uses 16x16px PNGs with a dark-mode override.
- [ ] Compare the current approved ActionSight mark against the source eye-logo geometry; correct sharpness, aspect ratio, baseline and theme rendering using approved assets. Do not automatically restore old branding, replace installer/tray icons, or alter the rocket based on this ambiguous note.
- [ ] If "main icon" means a different asset or a new ActionSight symbol, obtain that specific reference before replacing artwork. Spacing and sizing review can proceed meanwhile.

### M. Settings modal visual pass — note 23 — PARTIAL

- [x] Align provider model picker and native-select trigger styling through C, including flat menus, neutral outlines, typography and scroll behavior. Preserve this during the modal pass.
- [ ] Rework the existing modal in place: source baseline width 590px versus current maximum 760px; approximately 164px navigation, 412px content column, 43px header and 14px content insets. Use viewport-bounded height with internal scrolling, not the tall documentation frame height.
- [ ] Match light chrome `#E1E6F1`, light section surface `#F7F8F9`, dark chrome `#242638`, dark sections `#353A50`, source corner radii and flat dividers. Current surfaces include `#ECEEF2`/white and `#1E2130`/`#272B3E`.
- [ ] Correct header, nav, orange section headings, descriptions, compact button geometry, bracket shortcut recorder, startup checkbox, theme segments, provider/model row layout, connection status and cleanup controls. Preserve real status/error states and responsive wrapping.
- [ ] Keep the existing continuous scroll and scroll-spy behavior. Do not duplicate the three Cloud Sync examples as three actual sections; they illustrate connected/disconnected/error states. Keep current ChatGPT and Support sections styled consistently and retain all current functionality.

## Revised sequence and acceptance

1. **Complete — foundation (A, B, C).** Header/footer, named shadow removal and dropdowns are implemented and verified. Avoid reopening this work unless a later change causes a regression.
2. **Next — remaining typography and general states (G, D).** Establish the remaining text roles and non-dropdown hover/focus/scrollbar tokens before styling dependent components. Implement component-specific typography in H/L/M as those components are updated.
3. **Workspace — header spacing, composer and reasoning (F, H).** Resolve header-tool spacing, then composer geometry/tool placement and the reasoning panel's size, centering, slider and button anchoring.
4. **Sidebar — search, selection and actions (I, J, K, L).** Group these changes so search motion, selected/hover states, row-tool spacing, tab hovers and Settings entry treatment can be reviewed together.
5. **Theme and brand assets (E, N).** Match theme-switcher variants and verify motion timing. Review application-logo geometry; replace artwork only once the intended asset is identified. N must not block the other phases.
6. **Settings modal — remaining visual pass (M).** Use the established typography/state tokens and completed dropdown controls. Rework modal geometry, sections and controls while preserving ChatGPT, Project Support, real connection states and scroll-spy behavior.

After **each phase**, compare the affected production renderer at 1440x900 and a compact supported window in both themes. Check expanded/collapsed sidebars where relevant, long labels, hover/selection/focus, keyboard operation and viewport bounds. Reuse the existing isolated renderer checks and run checks appropriate to the changes; do not postpone validation until all phases are complete.

For workspace/sidebar changes, additionally exercise empty/populated chats, attachments and textarea growth, reasoning persistence, search close/Escape and stale-result protection. For Settings, exercise scrolling and connected/disconnected/error states. Retain checks for completed header/footer geometry, fixed dropdown widths and model persistence throughout.

## Remaining decisions and verification limits

- Exact motion timing/easing for theme/search still requires prototype playback verification.
- Header-tool gap needs a rendered compact/wide comparison because Figma places those controls elsewhere.
- Persistent orange sidebar selection is a requested refinement; the inspected Action component only specifies default/hover variants.
- "Main icon" still needs an unambiguous asset reference before artwork replacement.
- The model-width decision is resolved for this pass: 108px trigger, 280px grouped menu, both verified at compact/wide sizes.
- Native select popup internals remain OS-rendered; native macOS runtime appearance has not been verified.
