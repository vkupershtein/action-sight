# Active Context: PromptCatcher

## Current Focus
- Verifying packaged macOS application functionality, including Keychain secure storage permissions and Accessibility assistive automation permissions.

**Last Updated**: July 28, 2026

## Active Task
- [x] Configure ad-hoc codesigning (`osxSign`) in `forge.config.js` to enable Keychain secure storage in packaged builds.
- [x] Integrate macOS startup accessibility checking and onboarding-aware settings redirection.
- [ ] Verify packaged macOS builds run successfully with the new permissions workflow.

## Current Product State
- **Stable Core**: Fully cross-platform on Windows and macOS. Direct streaming via OpenRouter and Vercel AI SDK.
- **Unified Review Workspace**: Single-window chat/review surface with support for attachments, reasoning efforts, pre-send inputs, screenshot mode, and web search.
- **Google Drive Sync (V2)**: Bidirectional row-level template and history synchronization using a local SQLite JSON snapshot engine and appDataFolder event logs.
- **Resilient Storage**: Normalized SQLite timestamps, FTS5 virtual table indexing for history search, and tombstones for synced deletions.

## Current Priorities & Risks
1. **Maintain Sync Reliability**: Ensure merge conflicts, soft deletes, and timezone offsets are correctly resolved.
2. **State Transition Stability**: Prevent state/transcript desync across hotkey runs, review modes, and new chat actions.
3. **Keep Files Trimmed**: Avoid bloat in the memory bank; developer notes for specific bug fixes should be recorded in commit history or summarized in `progress.md`.

## Next Steps
1. Finish the memory-bank cleanup task.
2. Verify all tests pass (`npm run test`) to ensure documentation edits have no side effects.
