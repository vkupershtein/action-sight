# Active Context: PromptCatcher

## Current Focus
- Condensing and cleaning up the `memory-bank` documentation to remove duplicate and outdated information, improving readability and maintenance overhead.

**Last Updated**: July 27, 2026

## Active Task
- [x] Streamline `projectbrief.md` to remove historical details.
- [x] Streamline `productContext.md` to update cross-platform context and remove duplicated history.
- [x] Clean up `activeContext.md` to focus strictly on active state, priorities, and immediate next steps.
- [ ] Streamline `progress.md` by consolidating verbose logs of bug fixes into summarized feature milestones.
- [ ] Refactor `systemPatterns.md` to refer to `techContext.md` for database schemas and remove redundant descriptions of past fixes.
- [ ] Clean up `techContext.md` to contain the authoritative full database schemas and remove outdated notes.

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
