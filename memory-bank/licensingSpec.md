# Licensing Specification: PromptCatcher & Polar.sh

## Overview
PromptCatcher uses **Polar.sh** as its Merchant of Record (MoR) to handle sales, payment processing, global VAT/sales tax, and license key generation without requiring a custom backend licensing server.

## Business & Pricing Model (Major Version Licensing)
1. **Perpetual License**: Purchasing **PromptCatcher v1** grants lifetime usage of all **v1.x releases** (v1.1, v1.2, v1.9, etc.) for **FREE perpetually**.
2. **Major Version Upgrade**: When **v2.0** is released in the future, existing v1 license holders can upgrade to v2.0 for **50% of the standard license fee** by purchasing *PromptCatcher v2* via a Polar Checkout Link with a 50% discount parameter pre-applied (`?discount=V1UPGRADE50`). Existing users who do not upgrade keep running v1.x perpetually with zero disruption.
3. **Products on Polar**: One main product per major version (*PromptCatcher v1*, *PromptCatcher v2*) + 50% upgrade discount code.
4. **Device Seat Limit**: 1 license covers **2 desktop devices** max. Enforced online via Polar's License Key Machine Activation API (`/v1/license-keys/activate` with `limit_activations: 2`).
5. **Free Trial**: Zero-friction **14-day local time-based trial** initialized on first launch, stored in encrypted SQLite settings via Electron `safeStorage`.

## Development & Testing Environments
- **Sandbox Environment**: Tested against `https://sandbox-api.polar.sh/v1` and `https://sandbox.polar.sh` using Stripe test credit cards (`4242...`) and test license keys.
- **Production Environment**: Live integration against `https://api.polar.sh/v1`.
- **Environment Gating (`electron/license-config.js`)**: Dynamic API host selection via `process.env.NODE_ENV` / `process.env.POLAR_ENV`.

## Technical Architecture

### 1. Hardened Machine Fingerprinting (`electron/machine-id.js`)
- **Windows**: Queries `HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid` via registry.
- **macOS**: Queries `IOPlatformUUID` via `ioreg`.
- SHA-256 hashed to produce a stable machine fingerprint string that persists across app reinstalls on the same hardware.

### 2. Major Version Gating (`electron/auto-update-gater.js`)
- **Direct Downloads**: `electron-updater` checks `targetMajorVersion === currentMajorVersion`.
  - Same major version (e.g. v1.2 -> v1.3): Auto-downloads and updates freely.
  - Major version bump (e.g. v1.9 -> v2.0): Does NOT auto-download. Displays an unobtrusive upgrade banner in Settings offering 50% off v2.0 via `https://polar.sh/checkout/promptcatcher-v2?discount=V1UPGRADE50`.
- **Microsoft Store**: Published as major version store listings (e.g. *PromptCatcher v1* vs *PromptCatcher v2*). Windows Store updates all v1.x patches automatically without touching v1 users when v2 is released.

### 3. Data Storage & Security
- License key, activation ID, and `majorVersion` are encrypted using Electron `safeStorage` (Windows DPAPI / macOS Keychain) and cached in the local SQLite `settings` table.
- App validates against Polar API on activation, and runs fully offline thereafter.
