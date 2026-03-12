# Product Context: PromptCatcher

## Why This Project Exists

Users often need to improve, rewrite, or translate text while working in other apps. The traditional flow is slow and disruptive:

1. Copy text.
2. Switch to a chatbot site.
3. Paste text and write a prompt.
4. Wait for a response.
5. Copy the output.
6. Switch back and paste.

PromptCatcher removes this friction with a modal workflow and a global hotkey so users stay in their current app.

## Current Approach (February 2026)

- Responses are generated via the OpenRouter API (no WebView automation).
- Users store their own OpenRouter key locally, encrypted using Windows DPAPI.
- Requests stream into the response review modal.
- A best-free model option and provider shortcuts are available in the model picker.

## Problems Being Solved

1. Context switching overhead.
2. Repetitive prompt writing.
3. Manual copy/paste workflow.
4. Intrusive window switching.
5. Lack of control over final output.
6. Need for a fast, reliable workflow that supports attachments and streaming.

## How It Should Work

### Setup phase (one-time)

1. Open PromptCatcher from the system tray.
2. Add an OpenRouter API key in Settings.
3. Choose a default model in the main window.
4. Create or import templates.

### Usage phase (repeated)

1. Select text in any application.
2. Press the global hotkey.
3. If a default template is pinned, it runs immediately. Otherwise select a template.
4. Response review modal streams output and allows edits.
5. Replace the original text or open the main window to continue.

### Template capabilities

- `{{input}}` placeholder to inject composed input text.
- Parameter placeholders like `{{Tone: Formal, Casual}}`.
- Optional pre-send input mode to gather typed text, selected text, and optional image/PDF attachments before first send.
- Optional web search mode per template.

## Key User Experience Goals

- Seamlessness: minimal context switching.
- Non-intrusiveness: small modals, background operation.
- Speed: hotkey to result in seconds.
- Control: review and edit before replacing.
- Reliability: consistent streaming and clear errors.

## Target Users

- Writers, editors, translators.
- Developers and analysts who rewrite or explain text.
- Business users drafting messages and summaries.
- Anyone who repeatedly uses LLMs for text transforms.

## Success Criteria

1. Users can apply AI transformations without leaving their current app.
2. Common tasks become one-hotkey operations.
3. Responses stream reliably and are editable.
4. Setup is simple and local-first.

## Current Limitations and Considerations

- Windows-only due to native automation module.
- Requires an OpenRouter API key and network access.
- API costs apply based on the selected model.
- Native module compilation can be a hurdle for some users.

## Project History

- 2025: WebView automation for ChatGPT and Gemini.
- Feb 2026: Migration to OpenRouter API for reliability and streaming.
- Feb 2026: Added model selection, history UI, and attachment support.
