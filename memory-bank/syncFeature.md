# Sync Feature: Google Drive Snapshot Sync

## Scope

- Phase 1 sync covers templates and interaction history only.
- Device-local settings remain local: OpenRouter key, Google refresh token, hotkeys, launch-at-login, theme, default template pin, provider override settings.

## Core Model

- Templates now carry:
  - `sync_id`
  - `deleted_at`
  - `last_modified_by`
- Interactions now carry:
  - `deleted_at`
  - `last_modified_by`
- Deletes are soft deletes when sync is enabled.

## Sync Flow

- `google-drive-sync-provider.js` owns Google OAuth PKCE and Drive `appDataFolder` file IO.
- `sync-engine.js` owns status, debounced scheduling, pull/merge/push, optimistic revision conflict retry, and quit-time best-effort flush.
- Snapshot format is JSON-based:
  - `manifest.json`
  - `snapshot.json`

## Merge Rules

- Templates merge by `sync_id` (with fallback to matching existing local templates by normalized `name` if `sync_id` differs, preventing template duplication across devices).
- For template name-only conflicts during sync, the current device keeps its existing content fields (`prompt`, input/search toggles, reasoning effort, and other action settings) while the remote `sync_id` is linked for future dedupe.
- Missing or null remote `reasoning_effort` values from older snapshots are normalized to `none` during sync import.
- Catalog seed templates maintain deterministic `sync_id`s derived from catalog template IDs (`chat-basic`, `translation-service`, etc.).
- Interactions merge by `(conversation_id, turn_index)`. Synced interactions resolve local `template_id` by matching `template_name` to active local templates.
- Conflict policy is `updated_at` last-write-wins.
- Tombstones win over older live rows.
- Template hotkeys are local-only and are not part of remote snapshot state.

## UI/IPC

- Main process exposes:
  - `sync-get-status`
  - `sync-connect-google`
  - `sync-disconnect`
  - `sync-run-now`
- Main process broadcasts:
  - `sync-status-changed`
  - `sync-data-changed`
- Settings modal owns the Cloud Sync controls and the manual-sync overlay.

## Configuration Assumption

- Google OAuth client id and client secret are resolved from:
  - `PROMPTCATCHER_GOOGLE_CLIENT_ID` and `PROMPTCATCHER_GOOGLE_CLIENT_SECRET`
  - or local `.env` during dev/build prep
  - or optional `build/google-drive-oauth-config.json` (`clientId`/`googleClientId` and `clientSecret`/`googleClientSecret`)
- Packaged build preparation now embeds both `clientId` and `clientSecret` into `build/google-drive-oauth-config.json` when available from env or `.env`, and preserves any existing values in that file when no override is supplied.
- The settings Connect button is intentionally clickable even when config is missing so the user receives an explicit error instead of a silent disabled no-op.
