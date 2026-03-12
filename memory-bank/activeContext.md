# Active Context: PromptCatcher

## Current Work Focus

Documentation refresh to align the memory bank and README with the OpenRouter-based architecture.

**Last Updated**: February 7, 2026

## Current State Summary

- OpenRouter API streaming replaces WebView automation.
- Global model selection with best-free and provider shortcuts.
- Response review modal supports streaming, follow-ups, and file attachments.
- Templates support parameters, web search toggle, and optional image/PDF input.
- Interaction history is stored in SQLite and shown in the main window.
- Default template pinning can skip the template selector.

## Recent Changes (February 2026)

- Added OpenRouter streaming client with abort support.
- Added model resolution helpers and caching for best-free and provider picks.
- Added API key storage via Electron safeStorage (Windows DPAPI).
- Added interaction history list + detail panel.
- Added attachment handling for image/PDF templates.

## Recent Changes (March 2026)

- Interaction history now stores conversation threads (`conversation_id`, `turn_index`) so follow-ups stay grouped under one chat.
- History UI now shows chat-level grouped entries with turn-by-turn detail.
- Added chat-level deletion so users can delete an entire conversation from history.

## Near-Term Notes

- Keep docs consistent with OpenRouter API flow.
- Track future work in progress.md (import/export, shortcuts, backend routing).
