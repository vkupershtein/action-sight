# Product Context: ActionSight

## Why This Project Exists
Users often need to improve, rewrite, translate, analyze, or process text while working in other apps. The traditional workflow is slow and disruptive:
1. Copy text from the active application.
2. Switch to a web browser or chatbot app.
3. Paste text and write a prompt.
4. Wait for the response.
5. Copy the output.
6. Switch back to the original application and paste.

ActionSight removes this friction with a global hotkey, an embedded modal workspace, and instant action templates so users can query LLMs, transcribe voice, inspect web pages, and replace selected text without leaving their active application.

## Current Approach
- Direct API streaming via OpenRouter and Vercel AI SDK (no browser automation latency).
- Encrypted local storage for user credentials (OpenRouter API key and Google Drive sync tokens) using OS credential manager (`safeStorage`).
- Dynamic provider and task model resolution (`reasoning_models`, `default_models`, `task_models` for title generation and voice transcription).
- Unified review workspace for editing responses, managing attachments, toggling Web Access, and conducting multi-turn chats.
- Free and open-source distribution under GPLv3 (`GPL-3.0-only`), with optional project support through a configured Buy Me a Coffee link (`BUYMEACOFFEE_URL`). Every feature is available without activation or a trial.

## Problems Being Solved
1. Context-switching overhead and workflow disruption.
2. Repetitive prompt writing for common editing and text manipulation tasks.
3. Multi-step manual copy/paste workflows.
4. Intrusive window management.
5. Lack of control over final output before replacing original text.
6. Need for a fast, local-first utility supporting multimodal attachments, voice transcription, live web search, YouTube transcript extraction, and targeted webpage inspection without leaving the active context.
7. Seamless onboarding and interface discovery for new users without overwhelming configuration.

## How It Works

### Setup & Onboarding Phase
1. Launch ActionSight to enter the 4-step Setup Wizard.
2. Connect OpenRouter API key (or validate inline connection).
3. Optionally configure 1-click Google Drive cloud sync.
4. Explore key app capabilities or launch the 8-step interactive Guided UI Tour (revisitable anytime via Settings).
5. Optionally sponsor development from the Support the Project step, or finish setup immediately. Support does not affect app access.

### Usage Phase
1. Select text in any active application (e.g., text editor, browser, email client), or prepare a prompt via typing or voice input.
2. Press the global hotkey (`Control+Space` / `Command+Space`).
3. If a default action is pinned, it runs immediately. Otherwise, select an action template from the rail or start an open-ended Chat.
4. The response streams into the review workspace. The user can review, edit, toggle Web Access, attach files, or type/speak follow-up questions.
5. Click "Replace" to paste the final text back into the source application, or "Continue" to keep working in the chat workspace.

### Action & Input Capabilities
- `{{input}}` placeholder to dynamically inject active text selection.
- Custom parameter placeholders (e.g., `{{Tone: Formal, Casual}}`).
- Built-in protected "Chat" action for general-purpose conversational queries with automatic turn 1 title generation.
- Voice Input: OpenRouter Whisper speech-to-text with active visualizer.
- Pre-send input mode to customize prompt text and attachments (images, PDFs, screenshots) before sending.
- Unified "Web Access": Single toggle enabling adaptive web search, AI-callable web fetch (with embedded interactive login/captcha fallback for gated public hosts), YouTube transcript extraction tool, and PDF/image URL extraction.

## Key User Experience Goals
- **Seamlessness**: Minimal context switching with global hotkey and active selection capture.
- **Speed**: Hotkey to final result in seconds, powered by direct OpenRouter streaming and local disk caching.
- **Control**: Ability to review, modify, inspect web tool outputs, and refine AI responses before pasting back into external apps.
- **Reliability**: Smooth streaming, clear error diagnostics, clear configuration failures, and robust clipboard restoration.
- **Discoverability**: Guided onboarding wizard and interactive UI tour to introduce features without clutter.

## Success Criteria
- Common editing, translation, and text analysis tasks become one-hotkey operations.
- Voice, screenshot, and web-assisted queries stream reliably and are fully editable in place.
- Deletions, actions, titles, and conversation history propagate seamlessly across synced devices.
