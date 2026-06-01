# Progress: PromptCatcher

## Current Status

Functional and stable on the OpenRouter-based workflow with unified main-window review/chat.

**Version**: 2.3.0  
**Last Updated**: May 3, 2026

## Milestones Completed

1. Platform and core flow
- Migrated from WebView automation to OpenRouter streaming.
- Added encrypted OpenRouter key storage, model selection, and provider routing.
- Added conversation-threaded SQLite history with resume support.

2. Action system and execution UX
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

## Recent Fixes (Condensed)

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

## Known Gaps

- Automated regression coverage is still partial for complex multi-mode workflows.
- No hosted backend routing tier yet.

## Next Steps

1. Add targeted tests for first-turn seed, parameter reruns, and review-mode transitions.
2. Expand integration-style checks for history resume and hotkey background runs.
3. Continue incremental cleanup of legacy compatibility paths once test coverage improves.

## Historical Note

PromptCatcher used WebView automation in 2025 and switched to OpenRouter API streaming in February 2026.
