# Project Support and Source License: PromptCatcher & Polar

## Current Model (October 25, 2026)

- PromptCatcher is free and open source under GNU GPL version 3 only (`GPL-3.0-only`). The official license text is in root `LICENSE`; package metadata and README agree.
- The author is Vladimir Kupershtein, as declared in package.json. README records the project copyright separately from the unmodified GPL license text.
- Distributed derivatives must preserve GPL rights and provide corresponding source. Paid GPL-compliant redistribution remains permitted; proprietary redistribution is not permitted under this license.
- Project support is voluntary. There are no trial periods, activation keys, device limits, subscription checks, supporter accounts, payment callbacks, or supporter-only features.
- User-facing copy uses **Support the Project** and **Sponsor the Development**.

## Support Configuration

- Keep the existing `POLAR_CHECKOUT_URL` environment variable. It must contain a valid HTTPS URL without embedded credentials; production and sandbox Polar checkout URLs both work directly.
- `electron/support-config.js` resolves and validates configuration. Explicit process environment takes precedence over embedded `checkoutUrl`, including an empty/whitespace override, which is treated as missing.
- `scripts/embed-polar-config.js` reads the process environment or local `.env` and embeds only `checkoutUrl` plus `generatedAt` in `build/polar-config.json`.
- Each build requires current configuration. It does not reuse an old generated URL. Failed preparation clears a stale generated checkout URL and exits with status 1.
- Forge already includes `polar-config.json` as an extra resource. Installed builds read it from `process.resourcesPath`; development reads the generated file under `build/`.
- Startup validates configuration before creating the database, services or windows. Missing URL logs `POLAR_CHECKOUT_URL is required; application startup aborted.` through electron-log and exits with status 1. Invalid URLs also fail clearly.
- The Windows installer workflow passes repository secret `POLAR_CHECKOUT_URL` into the build environment.
- Old `POLAR_ORGANIZATION_ID`, `POLAR_ENV`, API-base, checkout-base and licensing configuration are no longer consumed. Environment selection comes entirely from the configured checkout URL.

## Browser and Renderer Flow

- Settings replaces License & Trial with **Support the Project** and a **Sponsor the Development** action.
- Each assistant message also has a subtle right-aligned Support the Project action, revealed on message hover or keyboard focus alongside left-aligned copy/edit controls. It uses the same checkout handler; user/status messages have no support action.
- The status bar replaces the trial/license pill with **Support the Project**, which opens checkout directly.
- Onboarding retains four steps, with optional project support as step 4. The underlined Sponsor the Development link has an external-link arrow and explains that it opens Polar checkout. Support and Finish use equally prominent text actions; checkout does not finish or block onboarding. No recurring sponsorship reminders are added.
- Settings, status bar, onboarding and assistant message support actions use `modules/project-support.js`, preload `openProjectSupport`, and main-process IPC `open-project-support`. Onboarding also reads the validated URL through `get-support-checkout-url` to populate a real anchor; the main process still selects the checkout destination when clicked.
- The main process calls the existing external-link adapter to open the configured URL in the default browser. Browser failures return an error that the renderer displays; there is no payment state tracking.

## Existing Installations

- License and trial managers, hardware fingerprinting, license IPC, expired notices, renderer status events and all hotkey/chat/audio access gates are removed.
- Existing `trial_start_timestamp` and `polar_license_data` database values are left dormant. They cannot affect access, trigger validation, or be sent to Polar. No user data is deleted and no remote billing changes occur.
- Dependency license metadata for production packages was reviewed: permissive and dual-license options are present, with no declared incompatible production licenses found. Dependency licenses remain their own.
- `src/renderer/preview-mock.html` remains a historical design reference and is not used by production UI.

## Verification

- `electron/__tests__/project-support.test.js` covers required configuration, environment precedence, installed/development resource loading, malformed resources, stale build resources, main startup logging/exit, support browser errors and unrestricted hotkey/chat/audio execution with expired legacy records.
- `scripts/verify-project-support.js` uses hidden offscreen Electron windows, production HTML/CSS and mocked IPC to verify all three entry points, optional onboarding completion, copy, equal action prominence, and browser failure messages in both themes at 700px/1200px widths. It performs no actual checkout or network request.
- Final verification: 155/155 tests passed, targeted ESLint had no errors or warnings, and `git diff --check` passed. The final test run required escalation because the Windows sandbox blocked child processes with `spawn EPERM`.
- The existing local checkout configuration was successfully embedded and loaded without printing its value. Actual Polar payment and a complete installer build were not exercised.

- Onboarding link follow-up: the previous text button lacked an actual checkout href. Replaced it with a visible underlined anchor populated from the configured URL, retaining shared browser handling. The renderer regression failed before the fix and passed after it in both themes and widths.

- Assistant message follow-up verification: actual pointer hover reveals only the owning assistant toolbar, the support action aligns to its right edge, and copy/edit and checkout handlers remain independent in both themes at 700px/1200px.
