# ActionSight design discrepancy review

Reviewed November 18, 2026. This is a proposed implementation backlog; no application code was changed.

## Implementation status

The subsequent authorized header/footer, shadow and dropdown pass is implemented. A, B and C are addressed, including dropdown-specific neutral hover/scrollbar styling. The main trigger uses the 108px reference width; grouped menus use a fixed, viewport-bounded 280px width for current real model names. Header/footer typography changes from A are included; general typography and the remaining components are deferred. See [rendererInterface.md](rendererInterface.md) for behavior, validation and screenshot locations. Native select popup internals remain platform-rendered; their app-visible triggers use the shared neutral palette.

## Sources and evidence

- [Light prototype, 940:4](https://www.figma.com/design/XC1Sb9U3FMHW7pXkehI7jj/My-Project?node-id=940-4).
- [Dark prototype, 1178:3151](https://www.figma.com/design/XC1Sb9U3FMHW7pXkehI7jj/My-Project?node-id=1178-3151).
- Interactive component boards: light `942:626`, dark `1178:3152`. Individual component context/screenshots were retrieved for model select, composer input, theme switcher, reasoning panel/button, search input/button, Settings button, scrollbar, Action row, New Action, Library and microphone.
- Settings references: light `849:1003`, dark `912:1490`. Their tall frames document scroll content and alternative connection states, not a required 1645px-tall runtime dialog.
- Current implementation inspected in `src/renderer/styles.css`, `modals.css`, `parameter-dropdown.css`, `fonts.css`, `theme-assets.css`, `index.html`, Settings markup and main-window handlers.
- Findings compare Figma context/screenshots against source rules. A fresh running-app screenshot comparison and prototype playback/timing measurement were not performed. Exact motion timing remains unverified.

## Product constraints

- Keep ActionSight naming and current real version. Do not restore PromptCatcher text or Figma's sample version.
- Preserve New Chat and Action Parameters in the top workspace header, as previously agreed. Transfer visual treatment without moving them back to the prototype's right-hand panel.
- Keep ChatGPT Plan, provider grouping/account controls, optional Project Support and guided setup. Do not restore licensing or remove newer features to copy older frames.
- Keep Default/Low/Medium/High reasoning behavior. The reference shows Minimal/Low/Medium/High/Deep; adding or mapping levels is a separate provider/product change.
- Use light and dark component variants. Do not copy light surface colors into dark mode.

## Proposed work items

### A. Window chrome and header/footer geometry — notes 1, 2, 8, 9

- Interpret "top title header" as the Windows OS-style title bar, distinct from the workspace header containing the active chat title.
- Set the light title bar and footer to `#E1E6F1`; the current title bar uses `#F5F6FA`, while the footer inherits white sidebar background. Give footer/chrome their own theme tokens.
- Remove the title bar's bottom border and footer's top border. Audit the workspace header's bottom rule separately; remove the redundant horizontal separator while retaining genuine sidebar Settings and Settings-section dividers.
- At the reference 1440x900 viewport: title bar is about 31px, workspace header 46px, footer 22px. Current CSS is 32px, 38px and 24px respectively. Therefore reduce title/footer slightly and increase workspace header; do not enlarge all three.
- Increase footer counts from 10px to 12px medium; retain the reference's smaller 10px version label. Fit current support/connection controls at compact widths.
- Change workspace title from 15px to 16px semibold. Title-bar brand text is approximately 13px regular in Figma, versus 12px semibold now.
- Preserve native macOS window framing. Synchronize the sidebar tabs with the workspace header's new height and verify expanded/collapsed alignment.

### B. Remove excessive elevation — note 3

- Remove shadows from model/parameter dropdowns, composer, and prompt preview, including composer focus shadows and parameter-trigger open-state halos.
- Scope this to the named surfaces rather than deleting every app shadow. The reasoning panel reference has only a very faint light-mode shadow; treat it in item H.

### C. Model and parameter dropdown design — notes 4, 24

- Give the header model trigger a stable width independent of the selected label, with ellipsis and a fixed chevron slot. Figma's sample is 108x26px, 6px radius and 14px semibold text; current `.model-pill` grows with content, uses 13px text and different padding.
- Use 108px as the reference baseline. Long current model names may justify a documented wider fixed width after compact-window review; do not size each selection differently.
- Match menu fill, 1px outline, row padding, selected/hover treatment, chevron and trigger/menu alignment. Figma's simple sample menu is 110px overall, but current grouped provider menus need enough width for real names.
- Keep provider headings, discovery, selected-model persistence and keyboard behavior. Reuse existing shared parameter-dropdown styling and tokens across main window and Quick Access where the same control appears; retain legitimate differences between model and parameter controls.

### D. Neutral hover system and scrollbars — note 5

- Replace orange hover strokes on neutral fields with the source's darker slate stroke. Model select specifically changes `#CBD5E9` to `#9FABC6`; the note's "C6 -> B3" is shorthand, not a complete color specification to apply globally.
- Audit default, hover, open, selected, disabled and keyboard-focus states independently. Orange remains appropriate for selected/action states and brand buttons.
- Match scrollbar thumb palette, hover, width and track spacing in sidebar, chat and menus. Current sidebar scrollbar is 5px; the reference has a 14px track with an approximately 8px thumb. Do not turn scrollbar hover orange.
- Retain visible keyboard focus and ensure hovering a selected item does not erase selection semantics.

### E. Theme switcher — note 6

- Replace current opacity/scale hover with the original four source variants: light default/hover and dark default/hover (`953:175`).
- Use the same orange/blue pair in both themes, with their positions swapped. Current tokens instead change the non-orange half from `#2F334B` to `#6B78C7` while leaving orange on the same side.
- Preserve persisted theme state and accessible labels; verify actual prototype transition behavior before assigning animation duration/easing.

### F. Workspace tool spacing — note 7

- Increase space around New Chat and Action Parameters and between their group and the active title. Keep them in the header.
- Fit their original icon proportions inside stable hit areas. Determine the final gap from a rendered compact/wide comparison because the prototype places these tools elsewhere and cannot supply a literal header gap.

### G. Typography consistency — notes 10, 22; complements note 8

- Keep Inter. Both current code and Figma specify 13px semibold Action names and 13px regular Chat titles; a font-family replacement or blanket scaling is not justified.
- Check actual font loading, variable weights, zoom/device scaling, text color and line-height in the renderer before changing already matching sizes. Current local Inter declares weights 100–900 and form controls inherit the font.
- Correct specific mismatches: footer counts 12px, workspace title 16px, header model trigger 14px, reasoning pill 13px, Settings button 14px and Settings navigation 13px. Verify helper/meta text separately; several reference labels intentionally remain 9–12px.
- Match resting Action name color `#647089` in light mode and darker text on hover; current Action names inherit the darker primary sidebar color even at rest.

### H. Composer and reasoning controls — notes 11, 12, 13, 14, 15

- Match the empty input's 74px height, 10px radius, 14px placeholder text and 1px light outline: `#E1E6F1` resting, `#CBD5E9` focused. Apply the requested subtle darkening on hover. Remove orange focus ring and heavy shadow.
- Put the tool row below the outlined input, as in the reference. Current markup places it inside the same card with an extra horizontal divider. Keep attachments and textarea growth functional and retain the review Replace action.
- Match neutral button hover backgrounds and authentic icons rather than relying on orange recoloring and scale. The microphone reference is a 32px hit area with a rounded slate hover background; recording remains a distinct operational state.
- Correct the reasoning pill to a 26px-high, 6px-radius control with 13px label, source default/hover/active fills. Current pill is outlined, fully rounded and uses 11px text.
- Compare visible brain artwork, not only its SVG box: current pill uses 16px around a 32-unit viewBox; reference visible pill artwork is approximately 15.5px. Use the original asset at its natural proportions; the slider thumb is a separate, larger brain treatment.
- Change reasoning panel from current 240px width/12px corners to the reference 194x102px baseline, with centered level and model text, light `#F1F3F9` fill/10px corners and dark `#51587A` fill/6px corners. Adapt height if real dynamic model text requires wrapping; preserve model switching and explain Default accessibly.
- Match the reference's approximately 16px slider track and larger thumb rather than the current 24px track. Retain four functional steps until a separate reasoning-level change is authorized.
- Anchor the panel to the reasoning button with a proposed 6–8px gap and viewport clamping. Current CSS anchors above the entire composer (`bottom: calc(100% + 8px); left: 12px`), causing the excessive distance. Flip only if the available space requires it and update on resizing/input growth.

### I. History search — notes 16, 17

- Use the original approximately 14.24x14.6px search glyph and its darker hover variant; remove the current filled hover tile.
- Keep the search icon mounted and move it from the right of CHATS to the left of the inline search field when activated, rather than simply swapping hidden containers. Preserve focus, Escape/close and recent-history restoration.
- Remove fill and border from the activated inline search wrapper, as explicitly requested. This is a deliberate refinement: Figma's standalone Search_Input sample still shows a subtle outline. Retain a keyboard-focus cue without reintroducing the permanent box.
- Treat motion duration/easing as unverified until prototype playback is checked; provide reduced-motion behavior.

### J. Selected sidebar rows and row-tool spacing — notes 18, 19

- Treat orange selection as a requested persistent state distinct from hover: use the established theme-specific orange-tinted row fill and orange selected label/accent, rather than applying saturated orange to every icon. Current selected rows use a slate highlight.
- Preserve Action versus Chat hover differences, pinned state and built-in Chat protection. The inspected Action component supplies default/hover variants, so exact persistent selection styling is an interpretation of the note, not a fully specified Figma state.
- Reduce the extra right inset of Action hover tools: current `.tool-item-actions` adds 14px inside an already padded row. Align the final tool near the reference right edge while reserving the small lower-right delete control. Verify no icon overlap or label collision in narrow mode.

### K. New Action and Library hover — note 20

- New Action: use `#FF822E` at rest and darker `#F86807` on hover, with the source light text treatment. Current accent-hover is lighter `#FF944D`.
- Library: on light hover use `#FFE6D5` fill with `#F86807` border/text; use the corresponding dark source variant. Keep 28px height, top-only rounded corners and aligned baselines.

### L. Settings entry icon — note 21

- Use original default/hover gear variants rather than a generic gear or color/scale-only approximation. Expanded reference gear is approximately 18.3px; collapsed rail uses a distinct 26px treatment.
- Match label transition from muted to primary and 14px semibold type. Verify both hover transition and the expanded/collapsed transition because "on transition" is ambiguous.

### M. Settings modal visual pass — note 23

- Rework the existing modal in place: source baseline width 590px versus current maximum 760px; approximately 164px navigation, 412px content column, 43px header and 14px content insets. Use viewport-bounded height with internal scrolling, not the tall documentation frame height.
- Match light chrome `#E1E6F1`, light section surface `#F7F8F9`, dark chrome `#242638`, dark sections `#353A50`, source corner radii and flat dividers. Current surfaces include `#ECEEF2`/white and `#1E2130`/`#272B3E`.
- Correct header, nav, orange section headings, descriptions, compact button geometry, bracket shortcut recorder, startup checkbox, theme segments, provider/model row, connection status and cleanup controls. Preserve real status/error states and responsive wrapping.
- Keep the existing continuous scroll and scroll-spy behavior. Do not duplicate the three Cloud Sync examples as three actual sections; they illustrate connected/disconnected/error states. Keep current ChatGPT and Support sections styled consistently and retain all current functionality.

### N. Main application icon — note 25

- Working interpretation: the small application logo in the title bar, not the empty-state rocket. Figma shows approximately 17x18px artwork; current code uses 16x16px PNGs with a dark-mode override.
- Compare the current approved ActionSight mark against the source eye-logo geometry; correct sharpness, aspect ratio, baseline and theme rendering using approved assets. Do not automatically restore old branding, replace installer/tray icons, or alter the rocket based on this ambiguous note.
- If "main icon" means a different asset or a new ActionSight symbol, obtain that specific reference before replacing artwork. Spacing and sizing review can proceed meanwhile.

## Implementation order and acceptance

1. Shared typography, neutral state tokens and window chrome (A, B, D, G).
2. Dropdowns, composer/reasoning, sidebar and icons (C, E, F, H–L, N).
3. Settings visual pass using the corrected shared tokens (M).
4. Compare real production renderer captures at 1440x900 and a compact supported window in both themes. Check expanded/collapsed sidebar, empty and populated chats, attachments, long model/title labels, menu scrolling, hover/selection/focus, open reasoning panel and Settings connection states.
5. Exercise search close/Escape and stale-result protection, keyboard dropdown selection, model persistence, reasoning persistence, theme switching and Settings scrolling. Reuse existing isolated renderer scripts; adjust visual expectations only when backed by this review. Run relevant existing tests after implementation.

Unresolved details are limited to precise motion timing, header-tool gap, any wider fixed width required for current model names, interpretation of persistent orange selection and the identity of "main icon". These do not block the confirmed visual corrections.
