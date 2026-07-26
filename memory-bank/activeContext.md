# Active Context: PromptCatcher

## Current Work Focus

Maintaining stability and packaging capabilities after implementing full Windows & macOS cross-platform compatibility.

**Last Updated**: July 26, 2026

## Current Product State

- Global settings manager now skips the JSON fetch process entirely if no URL is configured (via user setting or packaged resource), allowing model resolution to fall back immediately to OpenRouter auto-router/free fallback routing.
- OpenRouter-backed streaming now runs through Vercel AI SDK in a dedicated main-process adapter.
- Web search is now adaptively orchestrated per request for web-enabled actions using AI SDK tool-calling: a first model call runs without OpenRouter web plugin and may call a single local search-context tool; if no tool call occurs, that first response is final. If tool call occurs, a second request runs with the deprecated OpenRouter `web` plugin using the generated query.
- Adaptive web-search first pass now defaults to the same selected request model (unless explicitly overridden via `openrouter_web_search_eval_strategy=provider_auto`), preserving first-pass behavior parity with normal non-web-plugin runs.
- Adaptive web-search planning is now memoized per request: the first-pass tool decision runs once, and fallback model retries only rerun the second-pass web-plugin request when search is required.
- AI SDK web-search gating intentionally stays single-step on the first pass: no explicit multi-step continuation is configured, so tool calls terminate the first pass and hand off to the second-pass OpenRouter web-plugin request.
- Second-pass search context now merges into existing system instructions when present, and runtime date injection is preserved unless a current-date system message already exists.
- The adaptive web-search tool currently returns the model-provided search objective directly as the second-pass query payload, keeping orchestration deliberately simple.
- Hotkey-driven background runs now send explicit request messages through the same execution path as typed UI sends, and workflow execution synthesizes a fallback user message from `promptText` when callers omit `messages`.
- Hotkey-driven background runs now correctly propagate reasoning effort parameter overrides and synchronize them with the renderer runtime state.
- Review-mode conversations now preserve the current web-search toggle state after the first response completes, so hotkey-started follow-ups keep the action's search behavior unless the user changes it.
- Runtime current-date context is now injected for every LLM request, including follow-up turns.
- AI SDK requests now move system instructions into the dedicated `system` option at the adapter boundary instead of leaving system messages inside `messages`, avoiding the SDK system-message warning and reducing prompt-injection risk.
- AI SDK/OpenRouter failures now prefer structured provider diagnostics over the SDK's generic `No output generated` wrapper, so user-visible errors surface concrete causes like unsupported image input or insufficient credits.
- Streaming error recovery now reads AI SDK `fullStream` instead of `textStream` in the adapter because `textStream` can surface a generic `AI_NoOutputGeneratedError` with no `cause`, while `fullStream` exposes explicit `error` parts that retain the provider failure object.
- Streaming status handling now treats reasoning/search messages as transient UI updates only; accumulated assistant text is preserved across mixed stream part types, and `error` parts are processed before any web-search placeholder state so provider failures cannot be masked.
- Reasoning-delta stream updates are now throttled to at most once per 250ms inside the provider client to prevent UI flicker and high-frequency layout calculations during rapid token generation.
- Main window is the single chat/review surface (`main`, `review-compact`, `review-expanded`).
- Actions support parameters (including action-level reasoning effort), optional web search, optional screenshot mode, and optional pre-send input.
- Interaction history is conversation-threaded (`conversation_id`, `turn_index`) with resume support.
- Global shortcuts are centralized and support per-action hotkeys. On macOS, global and template hotkey bugs are resolved by normalizing the default global hotkey from `Command+Space` (Spotlight conflict) to `Control+Space` (defaulting to the same physical shortcut on both platforms), defaulting template hotkeys to `Control+1` to `Control+5` on macOS to avoid browser tab conflicts, displaying `Cmd` instead of `Ctrl` on macOS, and separating `Command` and `Control` modifier key recording for Mac keyboards.
- Onboarding overlays are requested by the renderer after it registers its IPC event listeners, eliminating startup race conditions.
- Build/package scripts preserve pre-existing shared key and settings config files inside the `build/` folder if no environmental variable or `.env` file is present. Electron Forge makers in `forge.config.js` are dynamically filtered based on `process.platform` to prevent loading platform-specific maker dependencies (like `@electron-forge/maker-dmg` on Windows).
- Google Drive OAuth build embedding now preserves and writes both packaged `clientId` and packaged `clientSecret` in `build/google-drive-oauth-config.json`, keeping packaged sync credential resolution aligned with local env-based development runs.
- Main header now includes a toolbar new-chat icon button that starts a fresh chat for the active action using the same flow as selecting that action in the sidebar.
- Re-architected SQLite FTS5 triggers to use the official SQLite BEFORE/AFTER UPDATE split pattern and restricted their execution strictly to the indexed content columns (`prompt_text`, `response_text`, `template_name`, `model`). This avoids infinite recursive trigger execution and index corruption (`SQLITE_CORRUPT_VTAB`) when metadata columns like `status` or `updated_at` (via the timestamp auto-update trigger) are modified under rapid database write flows.
- Phase 1 Google Drive sync is now implemented as row-level JSON snapshot sync rather than raw SQLite file replication. Templates and interaction history sync across devices; local secrets and device-specific settings remain local-only.
- Sync-enabled deletes now use tombstones (`deleted_at`, `last_modified_by`) for templates and interactions so deletions propagate safely across devices.
- Manual sync now has a settings-surface Cloud Sync section and a lightweight blocking overlay; background sync remains non-blocking.
- Resolved cloud sync template duplication and history action resolution issues: catalog seed templates map deterministic `sync_id`s, remote template snapshot merges match existing templates by name if `sync_id` differs, database startup automatically deduplicates active templates with identical names, and synced interactions resolve local `template_id` while renderer and workflow controllers fall back to template name resolution and synthetic transient tool models for Inline Actions when restoring history conversations.
- Cloud sync template merge now treats missing/null `reasoning_effort` from older devices as `none`, repairs legacy local schemas that still mark `templates.reasoning_effort` as `NOT NULL`, and preserves current-device template content fields when a remote template only conflicts by name while still linking the remote `sync_id`.
- Cloud sync template merge now treats active remote same-name templates as replacements for deleted same-name remote rows during the same sync pass, making delete-then-recreate-on-another-device converge to one active template instead of an order-dependent delete.
- Same-name template conflicts with different `sync_id` now allow the winning remote template to replace local prompt/settings fields while keeping the local `template_hotkey`; remotely synced inserts still never import a hotkey and leave `template_hotkey` empty on the receiving device.
- Database timestamp handling for syncable rows now avoids ambiguous SQLite bare timestamps during normal app writes and trigger-driven updates:
  - local template/interaction inserts write explicit ISO-8601 UTC timestamps with `Z`,
  - timestamp auto-update triggers now write ISO UTC strings instead of `CURRENT_TIMESTAMP`'s bare `YYYY-MM-DD HH:MM:SS` format,
  - normalized template and interaction getters convert legacy bare SQLite timestamps back to UTC ISO before renderer/sync consumers use them.
- Sync observability is now stronger in the main process:
  - `electron/sync-engine.js` logs initialization state, boot scheduling decisions, mutation-trigger decisions, sync-run lifecycle, manifest/snapshot/event-segment processing, revision-conflict retry, and final error state.
  - `electron/google-drive-sync-provider.js` logs provider configuration visibility, connection status, OAuth/auth-token steps, Drive file lookup/download/write operations, and refresh-token storage/decryption state.
- Interaction-triggered background sync now schedules not only for `completed` turns but also for terminal `error` and `cancelled` interaction states, reducing cases where local history changes appear unsynced after non-successful runs.
- Interaction `template_id` repair on startup is now timestamp-neutral:
  - the `update_interactions_timestamp` trigger no longer fires for `template_id`-only maintenance updates,
  - startup `backfillInteractionTemplateIds()` now updates only rows whose `template_name` resolves to a live local template,
  - unresolved synced chats such as `Inline Action` remain resumable without being promoted in history ordering.
- Google Drive refresh-token failures with provider message `invalid_grant` are now treated as revoked/expired authorization:
  - the app clears the stored refresh token automatically,
  - sync moves to a reconnect-required state instead of repeatedly appearing connected with a permanently failing token refresh.
- Added a standalone PowerShell diagnostic utility at `scripts/download-google-drive-sync-files.ps1`:
  - reuses the repo's Google OAuth client id/secret from environment, `.env`, or `build/google-drive-oauth-config.json`,
  - runs a browser OAuth flow outside the Electron app,
  - lists hidden `appDataFolder` files and optionally downloads them locally for sync inspection.
- Added a standalone PowerShell cleanup utility at `scripts/delete-google-drive-sync-files.ps1`:
  - reuses the same Google OAuth config,
  - lists hidden `appDataFolder` sync files,
  - deletes them only after explicit `DELETE` confirmation unless `-Force` is used.

## Active Architecture Context

- `src/renderer/app.js` is a thin composition root.
- Main renderer behavior is split across:
  - `main-window-controller`
  - `main-window-state`
  - `request-session-service`
  - `stream-session-service`
  - `history-conversation-service`
  - `attachment-service`
  - `ui-mode-controller`
  - `main-window-renderer`
  - `main-window-event-binder`
- Main process owns workflow orchestration, model routing, hotkey registration, DB/FTS, and secure IPC bridges.
- Main process keeps direct OpenRouter HTTP only for OAuth and `/v1/models` catalog/prewarm endpoints.

## Current Priorities

1. Keep unified chat/review flow stable (no transcript loss, no mode desync).
2. Preserve attachment and parameter-rerun correctness across resumed/new chats.
3. Keep history search/delete/import-export behavior deterministic.
4. Continue reducing renderer complexity through small, SRP-safe refactors.
5. Stabilize sync behavior, extend coverage around merge/deletion propagation, and use the new sync logs to validate real startup/shutdown/background-trigger behavior.

## Known Risks To Watch

- Complex state transitions across review entry/exit and background hotkey runs.
- Conversation-intent mistakes that can append turns to the wrong chat.
- Regressions in attachment normalization between renderer and OpenRouter payloads.

## Short Next Steps

1. Expand regression coverage for multi-turn/review/hotkey edge cases.
2. Add targeted tests around conversation-intent + first-turn seed behavior.
3. Keep memory-bank updates concise and move deep specs to dedicated specs (such as the new [syncImprovements.md](file:///D:/Projects/PromptCatcher/prompt-catcher/memory-bank/syncImprovements.md) spec).
