# Active Context: PromptCatcher

## Current Work Focus

Stabilization and maintainability after the main-window modularization and one-window embedded review migration.

**Last Updated**: May 3, 2026

## Current Product State

- OpenRouter-backed streaming now runs through Vercel AI SDK in a dedicated main-process adapter.
- Main window is the single chat/review surface (`main`, `review-compact`, `review-expanded`).
- Actions support parameters, optional web search, optional screenshot mode, and optional pre-send input.
- Interaction history is conversation-threaded (`conversation_id`, `turn_index`) with resume support.
- Global shortcuts are centralized and support per-action hotkeys.
- Main header now includes a toolbar new-chat icon button that starts a fresh chat for the active action using the same flow as selecting that action in the sidebar.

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

## Known Risks To Watch

- Complex state transitions across review entry/exit and background hotkey runs.
- Conversation-intent mistakes that can append turns to the wrong chat.
- Regressions in attachment normalization between renderer and OpenRouter payloads.

## Short Next Steps

1. Expand regression coverage for multi-turn/review/hotkey edge cases.
2. Add targeted tests around conversation-intent + first-turn seed behavior.
3. Keep memory-bank updates concise and move deep specs to dedicated files as needed.
