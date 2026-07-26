# Progress: PromptCatcher

## Current Status

Functional and stable with cross-platform compatibility for Windows and macOS.

**Version**: 3.2.0  
**Last Updated**: July 26, 2026

## Milestones Completed

0. Cross-platform compatibility (macOS & Windows)
- Bypassed Windows native automation C++ compilation on macOS.
- Refactored `ClipboardManager` with macOS AppleScript copy/paste and focus simulation.
- Conditionalized tray icon (Windows only), added standard macOS global app menus, and handled Dock reactivation.
- Created macOS `.icns` icon generator hook for pre-packaging.
- Added macOS DMG builder support via `@electron-forge/maker-dmg`.
- Resolved macOS global and template hotkey bugs: normalized default global hotkey from `Command+Space` (Spotlight conflict) to `Control+Space`, defaulted auto-assigned template hotkeys to `Control+1` to `Control+5` on macOS to prevent browser/app tab conflicts, updated UI formatting to display `Cmd` instead of `Ctrl` on macOS, and separated `Command` and `Control` modifier key recording for Mac keyboards.
- Fixed onboarding timing race condition by moving from main-process automatic triggers to a renderer-driven check after all module listeners are bound.
- Refactored key embedding scripts (`embed-openrouter-shared-key.js` and `embed-global-settings-config.js`) to preserve manually-configured JSON config files in the `build/` folder if no environmental variable or `.env` overrides are present.

1. Platform and core flow
- Migrated from WebView automation to OpenRouter streaming.
- Added encrypted OpenRouter key storage, model selection, and provider routing.
- Added conversation-threaded SQLite history with resume support.

2. Action system and execution UX
- Added action-level reasoning effort configuration parameters (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`) for OpenRouter.
- Integrated reasoning effort select dropdown in the template modal.
- Exposed reasoning effort overrides in the prompt composer toolbar's params popover.
- Appended reasoning effort payloads to all outbound LLM requests via Vercel AI SDK.
- Added action parameters and default pinning.
- Added per-action global hotkeys with centralized conflict-aware registration.
- Added optional pre-send input, screenshot capture, and attachment support.

3. Main-window UX architecture
- Replaced split multi-window review flow with one-window embedded review modes.
- Unified transcript rendering/edit/read flows across chat and review contexts.
- Added conversation-aware history open/resume and routing from review back to main chat.

4. Data and settings operations
- Added history search (FTS + fuzzy fallback).
- Added history cleanup by time period with preview/confirmation.
- Added app data import/export with versioned envelope and collision handling.

5. Routing and reliability
- Added dynamic provider prewarm and provider override settings.
- Added free-model health probing with persisted winner reuse and fallback chain.
- Hardened error mapping and external-link safety behavior.

6. Maintainability
- Modularized renderer app runtime into controller/service/state/binder layers.
- Added baseline linting/editor config for JavaScript project consistency.
- Implemented Phase 1 Google Drive sync foundation:
  - Added row-level JSON snapshot sync for templates and interaction history.
  - Added Google OAuth PKCE + Drive `appDataFolder` provider.
  - Added sync engine with boot/manual/resume/debounced background triggers.
  - Added tombstone-based soft deletes for sync-enabled template/history deletion propagation.
  - Added settings UI and IPC for Cloud Sync status/connect/disconnect/manual sync.
- Implemented Version 2 Google Drive sync with event-log interaction history syncing:
  - Added interaction event export (`exportInteractionEventsSince`) and idempotent replay (`applyInteractionEvents`) in `TemplateDatabase` ([electron/database.js](file:///D:/Projects/PromptCatcher/prompt-catcher/electron/database.js)).
  - Preserved original timestamps during replays and bypassed local sync-triggers using context-aware event suppression.
  - Implemented event log segment downloading, chronological replay, and sequential uploading with automatic 1 MB size rollover in `SyncEngine` ([electron/sync-engine.js](file:///D:/Projects/PromptCatcher/prompt-catcher/electron/sync-engine.js)).
  - Implemented version 1 to version 2 legacy format migration, ignoring legacy remote interaction history to protect database integrity.
  - Handled large backlog local catch-ups by automatically segmenting mutations into batched chunks.
  - Added comprehensive unit tests in `database-sync.test.js` and `sync-engine.test.js` to verify event logging, segmenting, timestamp preservation, and migration.

- Throttled reasoning-delta updates during LLM response streaming:
  - Added a 250ms update throttle inside `consumeFullStream` ([ai-provider-client.js](file:///D:/Projects/PromptCatcher/prompt-catcher/electron/ai-provider-client.js)) to limit the frequency of transient thinking updates.
  - Reduces UI flicker, jitter, and layout recalculation overhead, providing a smoother user experience when using models with rapid reasoning output rates.
  - Added targeted test case `consumeFullStream throttles reasoning-delta updates to at least 250ms apart` in [ai-provider-client.test.js](file:///D:/Projects/PromptCatcher/prompt-catcher/electron/__tests__/ai-provider-client.test.js).

- Fixed build/make process failure on Windows:
  - Dynamically filtered the `makers` array in [forge.config.js](file:///D:/Projects/PromptCatcher/prompt-catcher/forge.config.js) based on `process.platform`.
  - This prevents Electron Forge from attempting to load or require platform-specific maker modules (such as `@electron-forge/maker-dmg` on Windows) that are either not installed or not supported on the host OS.
- Fixed hotkey-driven workflow reasoning effort propagation:
  - Propagated template-defined `reasoningEffort` during background template-run requests initiated via hotkeys.
  - Synchronized `chatReasoningEffort` and `chatWebSearchEnabled` state in the renderer during background execution.
- Fixed SQLite database corruption issue (`database disk image is malformed`):
  - Refactored FTS5 virtual table triggers in [electron/database.js](file:///Users/vladimirkupershtein/ness/prompt-catcher/electron/database.js) to conform to the official SQLite FTS5 external content sync pattern.
  - Split the legacy single `AFTER UPDATE` trigger into a `BEFORE UPDATE` trigger (`interactions_fts_bu`) that handles deleting from the index and an `AFTER UPDATE` trigger (`interactions_fts_au`) that handles inserting into the index.
  - Restricted FTS update triggers to fire only on changes to actual indexed columns (`prompt_text`, `response_text`, `template_name`, `model`), preventing recursive trigger firing and index corruption (`SQLITE_CORRUPT_VTAB`) when metadata columns like `status` or `updated_at` (via `update_interactions_timestamp` trigger) are modified.
  - This prevents state mismatches between the FTS5 index and the primary `interactions` table, eliminating database malformed errors during rapid write bursts (e.g., streaming LLM tokens).
- Fixed ESLint error in renderer main-window controller where `REASONING_EFFORT_PARAM_NAME` was undefined.
- Fixed ESLint `no-prototype-builtins` violations in `ai-provider-client.test.js` by replacing direct `hasOwnProperty` calls on object instances with the `in` operator.
- Removed hardcoded default fallback URL for global settings. The downloader now skips the fetch process when no settings URL is configured (either in the DB or packaged build resource), allowing model routing to fall back directly to OpenRouter auto-router/free models.
- Fixed two adapter streaming regressions introduced during transient status rendering updates:
  - web-search placeholder handling no longer swallows AI SDK `error` parts before they are normalized into user-facing provider failures,
  - mixed `fullStream` event sequences no longer clear previously accumulated assistant text when reasoning or metadata parts appear between text deltas.
- Fixed generic user-facing LLM failure notifications masking provider causes:
  - AI SDK adapter now prefers structured `AI_APICallError` data/response bodies and nested `cause` payloads over generic `AI_NoOutputGeneratedError` text,
  - user-visible workflow errors now surface actionable provider reasons such as unsupported image input or insufficient credits.
- Fixed a stricter streaming edge case where the generic AI SDK wrapper arrived without `cause`:
  - adapter streaming now consumes AI SDK `fullStream` and captures `error` parts directly instead of relying on `textStream`,
  - this preserves the underlying provider error even when `textStream` would otherwise end in `AI_NoOutputGeneratedError` with `cause: null`.
- Fixed hotkey/review follow-up web-search state regression:
  - review-stream completion no longer forcibly clears the renderer `chatWebSearchEnabled` flag,
  - hotkey-started review conversations now preserve action-level web search across follow-up turns unless the user toggles it off manually.
- Fixed web-search hotkey background execution failure (`AI_InvalidPromptError: messages must not be empty`):
  - hotkey-triggered background review requests now include the same `messages` payload shape used by typed UI sends,
  - workflow LLM execution now derives a fallback user message from `promptText` before adaptive web-search first-pass evaluation, preventing empty-message requests when older callers omit `messages`.
- Implemented adaptive web-search orchestration for web-enabled actions with true AI SDK tool-calling:
  - first pass runs without web plugin and can return final response directly when no tool call is made,
  - one tool call path generates context-aware query from up to last five conversation messages,
  - second pass enables OpenRouter `web` plugin only when tool call indicates search is needed.
- Fixed adaptive web-search parity and retry behavior:
  - first-pass evaluation now defaults to the same selected model (not `openrouter/auto`) unless explicitly configured otherwise,
  - web-search gating decision now runs once per request and is reused across fallback candidate retries,
  - the second-pass query now reuses the first-pass tool objective directly, keeping orchestration deterministic and simpler to maintain.
- Corrected AI SDK tool-calling control for adaptive web search:
  - removed unsupported `maxSteps` wiring from the AI SDK v6 adapter and kept the first pass on default single-step behavior so a tool call cleanly ends pass one,
  - preserved runtime date injection even when non-date system messages exist,
  - merged second-pass search-query guidance into existing system instructions instead of always prepending a new highest-priority system message.
- Hardened adapter request construction:
  - current-date context is now injected on every LLM request rather than only on first turns,
  - AI SDK provider calls now aggregate system instructions into the top-level `system` option and send non-system turns via `messages`, eliminating the SDK warning about system messages inside `messages`.
- Upgraded AI stack to latest stable packages:
  - `ai` -> `6.0.194`,
  - `@openrouter/ai-sdk-provider` -> `2.9.0`,
  - `zod` -> `4.4.3`.
- Added OpenRouter plugin customization support in provider adapter (`webPluginOptions`) and non-stream completion helper for orchestration passes.
- Added unit tests for orchestration utilities and plugin option mapping behavior.
- Fixed Windows packaged runtime startup crash (`Cannot find module 'zod/v3'`) by pinning `zod` as a direct production dependency, ensuring installer builds include the required module path.
- Migrated chat-completion integration from direct OpenRouter client to Vercel AI SDK + OpenRouter provider through a single main-process adapter.
- Fixed attachment payload compatibility after the AI SDK migration by translating legacy OpenRouter-style message parts (`image_url`, `file.file_data`) into AI SDK CoreMessage parts (`image`, `file.data` + `mimeType`) in the provider adapter.
- Restored runtime date context injection with first-turn scope: the provider adapter now prepends a current UTC date/time system message only for turn `1` of a conversation (not on follow-ups), and avoids duplicating when a system message already exists.
- Updated free-model probe requests to use the same SDK adapter while keeping OAuth and model-catalog prewarm endpoints on direct OpenRouter HTTP.
- Added adapter-focused unit tests for message normalization, plugin mapping, and HTTP error normalization parity.
- Fixed first-turn prompt composition consistency for non-chat action flows.
- Fixed background/hotkey conversation-intent handling to avoid wrong-thread appends.
- Fixed post-delete composer/input lock regressions via dialog/flow updates.
- Restored action deletion and history/event sync behavior in the main window.
- Added a main-header new-chat toolbar button that starts a new chat for the active action, equivalent to clicking that action in the sidebar.
- Fixed cloud sync template duplication and "The original action no longer exists for this chat" error: catalog templates now preserve deterministic `sync_id`s, remote template snapshot merges match local templates by name when `sync_id` differs, database startup automatically deduplicates active templates with duplicate names, and synced interactions resolve local `template_id` while renderer and workflow controllers fall back to template name lookup and synthetic transient tool models for Inline Actions when restoring history conversations.
- Fixed packaged Google Drive OAuth config embedding:
  - `scripts/embed-google-drive-oauth-config.js` now embeds both `PROMPTCATCHER_GOOGLE_CLIENT_ID` and `PROMPTCATCHER_GOOGLE_CLIENT_SECRET` into `build/google-drive-oauth-config.json`.
  - Existing packaged OAuth config values are preserved when no env or `.env` override is supplied, matching the behavior already used for other build-time embedded config resources.
- Fixed cloud sync rejection for older template rows without reasoning effort:
  - sync template normalization now converts missing or null `reasoning_effort` values to `none` before insert/update so older device snapshots do not fail legacy local schemas,
  - database startup now repairs legacy `templates.reasoning_effort` definitions that were created as `NOT NULL`,
  - when sync deduplicates templates by matching an existing local row on `name`, current-device template content fields remain authoritative while the remote `sync_id` is linked to prevent duplicate actions.
- Improved sync diagnostics and trigger coverage:
  - added explicit main-process sync logs for engine initialization, boot scheduling, background mutation scheduling, quit flush, sync-run lifecycle, remote manifest/snapshot processing, event-segment upload/download, and failure paths,
  - added Google Drive provider logs for configuration visibility, OAuth/access-token steps, Drive file lookup/read/write operations, and refresh-token storage/decryption state,
  - widened interaction-triggered background sync scheduling to include terminal `error` and `cancelled` interaction states in addition to `completed`,
  - verified the sync-related changes with an elevated test run on July 26, 2026 after the default sandbox blocked the Electron test runner with `spawn EPERM`.
- Fixed template sync replacement semantics on July 26, 2026:
  - same-name conflicts across devices now let the winning remote template replace local prompt/settings fields while preserving the local hotkey,
  - delete-then-recreate cases from another device now ignore deleted remote same-name rows when an active remote replacement exists in the same snapshot,
  - remote template inserts continue to leave `template_hotkey` empty instead of copying device-specific shortcuts,
  - verified with the Electron-backed test suite via `npm test`.
- Fixed UTC timestamp drift on July 26, 2026:
  - local template and interaction writes now persist ISO UTC timestamps with `Z` instead of relying on ambiguous SQLite defaults/triggers,
  - timestamp update triggers for `settings`, `templates`, and `interactions` now emit ISO UTC strings,
  - template and interaction getters now normalize legacy bare SQLite timestamps back to UTC ISO before app consumers parse them,
  - added regression tests covering local template timestamp writes and bare SQLite timestamp normalization,
  - verified with the Electron-backed test suite via `npm test`.
- Fixed history-order corruption from startup interaction template-id repair on July 26, 2026:
  - `update_interactions_timestamp` now ignores `template_id`-only maintenance updates so local relinking/backfill does not change chat activity time,
  - `backfillInteractionTemplateIds()` now updates only rows whose `template_name` resolves to an active local template, avoiding no-op touches on unresolved synced chats such as `Inline Action`,
  - added regression tests covering preserved `updated_at` during same-name backfill and untouched unresolved Inline Action rows,
  - verified with the Electron-backed test suite via `npm test`.

## Known Gaps

- Automated regression coverage is still partial for complex multi-mode workflows.
- No hosted backend routing tier yet.
- Google Drive sync currently depends on a configured OAuth client id via env or optional build config; there is no repo-managed embedded client id yet.

## Next Steps

1. Add targeted tests for first-turn seed, parameter reruns, and review-mode transitions.
2. Expand integration-style checks for history resume and hotkey background runs.
3. Continue incremental cleanup of legacy compatibility paths once test coverage improves.

## Historical Note

PromptCatcher used WebView automation in 2025 and switched to OpenRouter API streaming in February 2026.
