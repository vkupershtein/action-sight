# Progress: PromptCatcher

## Current Status

Functional and stable on the OpenRouter API flow.

**Version**: 2.3.0
**Last Updated**: March 16, 2026

## Recent Milestones

### March 2026

- Updated bundled prompt templates to replace `Output format:` clauses with `Reply with:` instructions for clearer model behavior.
- Removed numbered output scaffolding from `Reply with:` prompt instructions across the catalog so templates no longer bias model responses toward numbered lists.
- Replaced `Reply with:` bullet lists with sentence-form guidance across templates to reduce response list formatting and keep instructions conversational.
- Added a new `Requirements Spec Builder` template with a `{{Format: Traditional specification, User story}}` parameter to generate either classic requirement specs or user-story-based specs from free-text task descriptions.
- Replaced hardcoded startup templates with JSON-driven first-launch seeding from the bundled prompt catalog (`seedOnFirstLaunch`).
- Added explicit catalog template flags (`allowPreSendInput`, `enableWebSearch`) across the library and wired seeding to persist them into `allow_pre_send_input` and `enable_web_search`.
- Replaced the template selector title with a full-width search field for faster template lookup.
- Added live template filtering in the selector modal using case-insensitive partial matching on template names.
- Updated selector keyboard handling so Left/Right arrows keep native caret movement in the focused search field while Enter, Escape, and Ctrl/Cmd+D continue to operate on the current filtered selection.
- Redesigned the response review follow-up composer into a single chat-style input shell with in-composer controls (plus attachment button and icon-only send button).
- Updated deferred pre-send UX so captured selection is prefilled into the initial input box and becomes fully user-editable before first send.
- Removed hidden deferred initial input merge behavior; first deferred send now uses only the visible initial input content.
- Added conversation-threaded history persistence (`conversation_id`, `turn_index`).
- Grouped history UI by chat with turn-level detail rendering.
- Added conversation-level history deletion.
- Updated response review modal close labeling (`Cancel` -> `Close`) and close behavior so completed responses remain `completed` in history when review is closed.
- Added unified pre-send input template mode (`allow_pre_send_input`) with DB backfill from legacy image/PDF flags.
- Initial prompt composition now uses selected text + typed input and supports `{{input}}` replacement or append-at-end behavior.
- Follow-up sends now allow optional image/PDF attachments while requiring explicit follow-up text.
- Added sidebar template-card play button for direct per-template execution from the main window.
- Play flow now opens response review in deferred pre-send mode for all templates and bypasses template selector.
- Added response review launch flag `allowReplace`; play-origin sessions disable Replace while hotkey-origin sessions keep Replace enabled.
- Updated hotkey workflow: when no text is captured, initial send is deferred for every template and user input is collected from the prompt field before first request.
- Updated hotkey default-template path: empty-capture launches now also apply pinned default template resolution, skip selector when available, and still defer initial send until user input.
- Fixed response review close-button hit testing by moving drag region from container-wide to header-only, matching close-button behavior with other modals while keeping window dragging.
- Added optional per-template global hotkeys with direct execution path (skip selector) and deferred-input compatibility.
- Added centralized `HotkeyManager` that owns all `globalShortcut` registration, unregistering, conflict detection, and re-sync lifecycle.
- Added hotkey conflict enforcement in both directions: main hotkey vs template hotkeys and template hotkey vs main/other templates.
- Added template-modal hotkey record/clear controls and template-list hotkey badge rendering.
- Normalized OpenRouter HTTP error formatting so API failures now surface readable messages rather than raw JSON payloads.
- Added user-friendly handling for OpenRouter credit failures (HTTP 402 and related budget text), including token-limit guidance and a `Connect OpenRouter` notification action.
- Replaced prewarmed best-model/provider resolution with router-based model selection: free requests now use `openrouter/free`, and provider shortcuts use `openrouter/auto` constrained by provider allowlists.
- Updated model selection defaults/options to treat legacy `openrouter/auto` as `openrouter/free` for backward compatibility.
- Preserved real-model history accuracy by keeping streaming model metadata propagation so interaction records store the actual executed model.

### February 2026

- Migrated to OpenRouter API streaming (removed WebView automation).
- Added OpenRouter API key storage via Electron safeStorage.
- Added model selector with best-free and provider shortcuts.
- Added interaction history list + detail view.
- Added attachment support for image/PDF templates.
- Added web search toggle per template.

### January 2026

- Default template pinning (skip selector).
- Prompt parameter placeholders and UI dropdowns.
- Shared debug logging for modal windows.
- Response review modal replaces loading spinner.
- Template catalog UI added.

## What Works

- Global hotkey capture and reliable clipboard automation.
- Modal workflow (template selector + response review).
- OpenRouter streaming requests with abort and retries.
- Model selection and provider resolution.
- Template CRUD and parameter placeholders.
- Optional image/PDF input and web search per template.
- Interaction history stored in SQLite.
- System tray integration and background operation.

## Known Gaps

- No automated tests yet (manual testing only).
- Import/export for templates not implemented.
- No hosted backend routing tier yet.

## Next Steps

1. Template import/export.
2. Optional backend routing for free/paid tiers.
3. Cross-platform automation research.

## Historical Note

PromptCatcher used WebView automation for ChatGPT/Gemini during 2025. It was replaced in February 2026 by direct OpenRouter API calls for reliability and streaming.
