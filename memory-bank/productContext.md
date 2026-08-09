# Product Context: PromptCatcher

## Why This Project Exists
Users often need to improve, rewrite, or translate text while working in other apps. The traditional workflow is slow and disruptive:
1. Copy text from the active application.
2. Switch to a web browser or chatbot app.
3. Paste text and write a prompt.
4. Wait for the response.
5. Copy the output.
6. Switch back to the original application and paste.

PromptCatcher removes this friction with a global hotkey and an embedded modal workflow so users can query LLMs and replace selected text without leaving their active application.

## Current Approach
- Responses are generated via the OpenRouter API using direct streaming (no slower WebView browser automation).
- Users configure their own OpenRouter API key, which is encrypted locally using the OS credential manager (via Electron `safeStorage`).
- Streamed responses appear in an editable review panel.
- Users can choose from a wide range of models (including a default "best-free" model option and provider shortcuts).

## Problems Being Solved
1. Context-switching overhead and workflow disruption.
2. Repetitive prompt writing for common editing tasks.
3. Multi-step manual copy/paste workflows.
4. Intrusive window management.
5. Lack of control over the final output before replacing original text.
6. Need for a fast, local-first utility supporting attachments, web search, and targeted webpage inspection without leaving the app.

## How It Works

### Setup Phase (One-time)
1. Open PromptCatcher settings from the system tray or menu.
2. Add an OpenRouter API key.
3. Choose a default model.
4. Import or create custom prompt templates.

### Usage Phase
1. Select text in any active application (e.g., text editor, browser, email client).
2. Press the global hotkey (`Control+Space` / `Command+Space`).
3. If a default template is pinned, it runs immediately. Otherwise, select a template from the list.
4. The response streams into the review workspace. The user can review, edit, or type follow-up questions.
5. Click "Replace" to paste the final text back into the source application, or "Continue" to open the full chat.

### Template Capabilities
- `{{input}}` placeholder to dynamically inject the active selection.
- Custom parameter placeholders (e.g., `{{Tone: Formal, Casual}}`).
- Optional pre-send input mode to customize text and attachments before sending.
- Optional screenshot capture mode.
- Optional web search orchestration.
- Optional AI-callable web fetch for one explicit `http`/`https` URL at a time, including embedded user authentication/consent flows for allowed public hosts when a page is not immediately readable.

## Key User Experience Goals
- **Seamlessness**: Minimal context switching.
- **Speed**: Hotkey to final result in seconds.
- **Control**: Ability to review, modify, and refine the AI's response before pasting.
- **Reliability**: Smooth streaming, clear error diagnostics, and robust clipboard restoration.

## Success Criteria
- Common editing/translation tasks become one-hotkey operations.
- Responses stream reliably and are fully editable in place.
- Deletions and additions propagate seamlessly across synced devices.
