# Active Context: PromptCatcher

## Current Work Focus

Maintaining stability and packaging capabilities after implementing full Windows & macOS cross-platform compatibility.

**Last Updated**: July 5, 2026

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
- Main header now includes a toolbar new-chat icon button that starts a fresh chat for the active action using the same flow as selecting that action in the sidebar.
- Re-architected SQLite FTS5 triggers to use the official SQLite BEFORE/AFTER UPDATE split pattern and restricted their execution strictly to the indexed content columns (`prompt_text`, `response_text`, `template_name`, `model`). This avoids infinite recursive trigger execution and index corruption (`SQLITE_CORRUPT_VTAB`) when metadata columns like `status` or `updated_at` (via the timestamp auto-update trigger) are modified under rapid database write flows.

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
