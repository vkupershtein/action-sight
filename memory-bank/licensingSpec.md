# Licensing Specification: PromptCatcher & Polar.sh

## Overview
PromptCatcher uses **Polar.sh** as its Merchant of Record (MoR) to handle sales, payment processing, global VAT/sales tax, and license key generation without requiring a custom backend licensing server.

## Business & Pricing Model (Subscription & Lifetime Model)
1. **Subscription Options (Annual & Monthly)**:
   - **Annual Subscription**: Auto-renewable yearly plan.
   - **Monthly Subscription**: Auto-renewable monthly plan.
   - Grants continuous access to all application releases and updates during the active subscription period.
2. **Perpetual Lifetime License**:
   - One-time purchase granting lifetime access to all current and future releases (v1.x, v2.x, etc.).
3. **Polar Checkout Page**:
   - All purchase tiers (Annual, Monthly, Lifetime) are presented on a single central Polar.sh checkout / pricing page (`POLAR_CONFIG.checkoutUrl`).
   - The app UI features a single **"Get License"** button linking directly to the Polar checkout page.
4. **Device Seat Limit**: 1 license covers **2 desktop devices** max. Enforced online via Polar's License Key Machine Activation API (`/v1/customer-portal/license-keys/activate` with `label: machineFingerprint`).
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

### 2. Single-Listing Distribution & Updates
- **Microsoft Store**: Published as a single, permanent store listing. Add-ons (Subscriptions & Lifetime In-App Purchases) are managed directly within the single listing or via Polar key validation.
- **Direct Updates**: All active subscribers and perpetual lifetime license holders receive all updates continuously via `electron-updater` without major-version restrictions.

### 3. Expiration & Validation Strategy (`electron/license-manager.js`)
- **Online Re-Validation**: On app startup (and every 24 hours), the app validates the saved license key via Polar's `/v1/customer-portal/license-keys/validate` API endpoint.
- **Subscription Expiration Handling**: When a subscription lapses or fails payment, Polar's validation endpoint returns `status: "expired"` or `"revoked"`. The app updates the local state to `isLicensed: false` and prompts the user to renew.
- **Offline Grace Period**: When validated online, the app caches `expiresAt`. If offline when the subscription period ends, the app allows a 3-day grace period before marking `isLicensed: false`.
- **Perpetual Lifetime Keys**: Have `expiresAt: null` and remain active perpetually online and offline.

### 4. Data Storage & Security
- License key, activation ID, expiration date (`expiresAt`), and validation timestamp (`validatedAt`) are encrypted using Electron `safeStorage` (Windows DPAPI / macOS Keychain) and cached in the local SQLite `settings` table under `polar_license_data`.

