# Icon rendering audit

## Original SVG restoration (November 18, 2026)

Implemented the confirmed findings below. Parameters now loads the original day/night active and inactive exports, preserving all three outlined knobs, original fills and aspect ratio. Settings and Search load their original day/night exports directly. Theme switch loads the light/dark originals directly, correcting the light orientation; hover no longer scales or fades the mark and uses neutral control feedback. Local assets contain one theme-switch export per theme, so this does not claim verification of all four Figma hover variants.

Microphone initial markup and dynamic state renderer now use original themed image assets: idle at 18x21px; hover/keyboard focus at the original 32px canvas; recording with day ic_mic_rec / night ic_mic-rec; transcription with day ic_send-message_thinking / night ic_send-m_thinking. Existing recording/processing classes, accessible labels, disabled state and spinner behavior remain. Shared renderThemeIcon handles theme changes without rewriting paths or fills. Files with matching artwork elsewhere remain unchanged.

Verification: `.artifacts/verify-icon-fixes.cjs` passes original asset paths, image decoding, theme selection, Parameters active/disabled state, and microphone idle/real pointer hover/recording/transcription in both themes at 700px/1440px. Production captures in `.artifacts/icon-fixed-{theme}-{width}.png`; compact dark capture visually reviewed. 234/234 automated tests, targeted renderer ESLint and git diff --check pass. Isolated fixtures test renderer states without live microphone hardware, provider calls or user data.

November 18, 2026. Read-only application audit requested after the workspace design pass. No application code or assets changed during this audit.

## Scope and evidence

Scanned renderer HTML/JS SVG blocks and compared path strings and dimensions with local day/night SVG exports. Found 68 embedded SVG blocks: 21 belong to preview-mock.html, leaving 47 in other renderer files (including dynamic JS templates). This counts source blocks, not simultaneously visible icons or unique designs. Main index.html contains 20 embedded blocks. Exact path-string matches identify shared artwork; unmatched strings alone do not prove visual differences.

A hidden Electron harness loads production markup/controllers, reads computed path fills and dimensions, and compares six main-window icons with direct image loads of the corresponding day/night exports. Captures display both at three times their current display dimensions for inspection. Original exports are fitted into matching display boxes; this is an artwork/color comparison, not proof that runtime sizes match Figma. Fixtures use isolated IPC and no provider requests.

Local evidence: `.artifacts/icon-source-audit.json`, `.artifacts/icon-render-audit.json`, `.artifacts/review-icons.cjs`, `.artifacts/icons-light.png`, `.artifacts/icons-dark.png`. Run `node node_modules/electron/cli.js .artifacts/review-icons.cjs`. Both theme captures were visually inspected. These artifacts are local and ignored by git.

## Confirmed differences

| Icon | Current implementation | Difference from local original |
| --- | --- | --- |
| Header Parameters | index.html, floatingActionParamsBtn | Rewritten three-path artwork: middle/lower knobs are solid, while original active parameter exports have three orange outlined knobs and slate lines. Current top line is also orange. The computed slate color in dark mode differs from the original. |
| Sidebar Settings | index.html, settingsBtn | Generic stroked 24-unit gear, rather than the filled gear in ic_settings-section.svg. Visibly different silhouette/body. |
| History Search | index.html, sidebarHistorySearchBtn | Generic circle/line drawing in a 24-unit viewBox, rather than ic_search.svg. Light resting color and proportions differ. |
| Microphone | index.html and MainWindowRenderer.renderMicButton | Idle path geometry matches ic_mic.svg, but dark idle computed fill is #647089 while the night export uses #CBD5E9. Hover and recording reuse/recolor the idle drawing rather than selecting ic_mic-hover.svg and the theme-specific recording export. Recording-variant differences are source-confirmed; actual recording/hover playback was not captured in this audit. |
| Theme switch | index.html and root theme tokens | The source paths match a theme export, but token recoloring puts orange on the right in light mode while the original light export puts it on the left. Dark static colors/orientation match the dark export. Hover still uses generic opacity/scale treatment rather than variant artwork. |

Control cases: idle Send matches the original active export's three path strings, and the rendered side-by-side comparison shows matching artwork. Microphone geometry also matches: its dark discrepancy comes from color substitution. Collapse arrow, section icons, attachment, screenshot, Web Access and footer counters retain matching original path strings in the source comparison. Their complete rendered state sets were not audited.

Other drift risks: Quick Access stars use hand-authored paths and fixed colors; message Done uses a different path from ic_check.svg; message edit/copy icons scale 15-unit exports to 13px. Source comparison flags these for targeted review rather than proving each is wrong. The reasoning pill already loads original day/night images following the workspace pass; its slider thumb still embeds source-matching layered paths with theme tokens.

## Interpretation and recommended implementation

Inline SVG itself is not the defect. It exposes paths to inherited colors and CSS overrides, which can support animation or dynamic coloring, but copied/edited paths and replacing all fills with currentColor can lose the original design. The source does not establish why an earlier implementation chose embedding.

Prefer direct original SVG images for static/theme/state artwork through the existing renderThemeIcon helper and theme-icon CSS. Use explicit mappings for active/inactive, hover and recording variants, including inconsistent day/night filenames. Keep button layout, accessibility and state behavior independent of the image. Preserve inline SVG only where its internal shapes need dynamic behavior and verify the original geometry/layers. Loading a file alone will not fix wrong sizing or choosing the wrong state asset.

Fix priority: Parameters artwork; Settings/Search originals; microphone theme/state mapping; theme switch variants. These overlap the existing I/L/E design backlog. Replacing all SVG blocks blindly would also affect custom operational icons (such as Stop) and intentional branding. No global palette compliance or fresh Figma variant audit is claimed here; this comparison uses the original assets already stored in the repository.
