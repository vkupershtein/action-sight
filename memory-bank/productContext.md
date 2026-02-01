# Product Context: PromptCatcher

## Why This Project Exists

Users frequently need to enhance, transform, or translate text while working in various applications (browsers, word processors, text editors, chat applications). The traditional workflow requires:
1. Copying text
2. Opening a chatbot website
3. Pasting text
4. Writing or typing a prompt
5. Waiting for response
6. Copying the response
7. Switching back to the original application
8. Pasting the result

This workflow is slow, repetitive, and breaks the user's focus. Even worse, it forces context switching that disrupts concentration and productivity. PromptCatcher eliminates these friction points entirely with a modal-based workflow that keeps users in their current application.

## Current Approach (February 2026)
- Responses are generated via OpenRouter API (no webview automation).
- Users can store their own OpenRouter key locally (encrypted with Windows DPAPI).
- A hosted backend routing tier (free/paid model selection) is planned next.


## Problems Being Solved

### 1. Context Switching Overhead
Users lose productivity switching between applications and browser tabs. PromptCatcher eliminates these friction points entirely with a modal-based workflow that keeps users in their current application.

## Current Approach (February 2026)
- Responses are generated via OpenRouter API (no webview automation).
- Users can store their own OpenRouter key locally (encrypted with Windows DPAPI).
- A hosted backend routing tier (free/paid model selection) is planned next.


### 2. Repetitive Prompt Writing
Users often apply the same prompts repeatedly (e.g., "improve this text", "translate to English"). The template system eliminates this repetition.

### 3. Manual Copy-Paste Workflow
The traditional multi-step process is tedious. PromptCatcher automates the entire flow: capture → prompt → response → review → replace.

### 4. Intrusive Window Switching
Traditional AI tools require switching to a separate window, breaking focus and disrupting the user's mental context. PromptCatcher's modal-based workflow keeps the user's attention where it belongs.

### 5. API Cost Barrier
Many AI automation tools require API access and incur costs. PromptCatcher now uses OpenRouter with a best-free model option or a user-supplied key stored locally; backend routing for free/paid tiers is planned.

### 6. Lack of Control Over Final Output
Traditional auto-replace systems apply responses blindly. PromptCatcher's response review modal gives users the ability to edit and verify before replacing text.

### 7. Confusing Dual Workflows
Previous versions had both a manual input workflow and the modal workflow, causing user confusion. The interface has been simplified to only include the superior modal-based approach.

## How It Should Work

### User Experience Flow

#### Setup Phase (one-time)
1. User opens PromptCatcher from system tray
2. User creates prompt templates for common tasks (e.g., "improve text", "translate to Spanish")
3. User logs into chatbot websites (ChatGPT, Gemini) within the embedded browser
4. (Optional) User customizes global hotkey in Settings

#### Usage Phase (repeated) - Modal Workflow
1. **Select text** in any application (no need to switch away)
2. **Press hotkey** (default: `Ctrl+Space`) - either:
   - If a **default template is pinned**: the app immediately runs it (no template selector), or
   - Otherwise: template selector modal appears
3. **(If needed) Choose template** using arrow keys or mouse, press Enter
4. **Review response** - modal displays AI response with editing capability (appears quickly and streams while the chatbot is generating)
6. **Take action**:
   - Click "Replace Text" to apply response (returns to original app)
   - Click "Continue in Chatbot" to open main window for further work

**Key Benefit**: User never leaves their current application unless they choose to. The entire workflow happens through beautiful, non-intrusive modals.

### Key User Experience Goals

#### Seamlessness
The interaction should feel like a natural extension of the user's workflow, not a separate tool. The global hotkey and modal workflow make AI assistance available anywhere, anytime, without forcing window switches.

#### Non-Intrusiveness
Modals appear only when needed, overlay the current application, and disappear after action. The main window works invisibly in the background. Users remain in their flow state.

#### Speed
From text selection to result should take seconds, not minutes. Template reuse eliminates typing; modal workflow eliminates window switching; background processing eliminates waiting.

#### Simplicity
Users shouldn't need technical knowledge. No API keys, no configuration files, no command-line tools. Just templates, a hotkey, and three simple modals.

#### Control
Users have full control at every step:
- Choose when to invoke (hotkey)
- Choose which template to apply (template selector)
- Choose whether to edit response (response review)
- Choose final action (replace or continue in chatbot)

#### Reliability
- The clipboard capture should work consistently across applications
- The chatbot automation should handle various UI states gracefully
- Chatbot switching should navigate properly when templates use different providers
- Hotkey system should work without conflicts

#### Visibility
Users should see what's happening at each step:
- Template selector shows available templates
- Response review shows the AI response
- Clear visual feedback builds trust

## Target Users

### Primary Audience
- Content creators and writers who need quick text improvements
- Translators and multilingual professionals working across applications
- Developers who frequently refactor or explain code
- Students and researchers who summarize or analyze text
- Business professionals who draft and refine communications
- Anyone who repeatedly uses AI for text transformations

### User Characteristics
- Comfortable with desktop software
- Already uses AI chatbots regularly (ChatGPT, Gemini)
- Values productivity and automation
- Works with text-heavy applications daily
- Dislikes context switching and window management
- Appreciates having control over final output

## Success Criteria

The product succeeds when:
1. Users can apply AI transformations without leaving their current application (✅ Achieved with modal workflow)
2. Common tasks become one-click (hotkey) operations via templates (✅ Achieved)
3. The workflow feels natural and non-intrusive (✅ Achieved with modal-based UX)
4. Users have full control over final output before replacing text (✅ Achieved with response review)
5. Chatbot switching works seamlessly and reliably (✅ Achieved with smart navigation)
6. Setup and usage are intuitive enough to require minimal documentation (✅ Achieved)
7. The tool becomes part of users' daily workflow (User feedback pending)

## Current Limitations and Considerations

### Acknowledged Constraints
- **Web Interface Dependency**: Relies on chatbot web UIs, which can change. Requires maintenance when UIs update.
- **Authentication Required**: Users must log into chatbot websites within the app (one-time setup).
- **Response Detection**: Response monitoring is heuristic-based (monitors for unchanged response length), not perfect but reliable.
- **Windows Only**: Currently limited to Windows due to Windows-specific system automation (custom native module).
- **Build Tools Required**: Native addons (win-automation, better-sqlite3) require build tools (or prebuilt binaries), which can be challenging for non-technical users.

### Recent Improvements (December 2025)
- **Modal-Based Workflow**: Complete UX redesign eliminates window switching, keeps users in flow
- **Response Review Modal**: Users can edit responses before applying (addresses "lack of control" pain point)
- **Smart Chatbot Switching**: Proper navigation when switching between ChatGPT/Gemini
- **Customizable Hotkeys**: Users can set their preferred hotkey combination (default: Ctrl+Space)
- **Hotkey Conflict Prevention**: Fixed modifier key conflicts, blocked problematic combinations
- **System Tray Integration**: Main window accessible anytime without cluttering taskbar
- **Code Modularization**: 90% reduction in main app.js size improves maintainability
- **Template Persistence**: Remembers last selected template across sessions

### Feature Plan: 
- Parameterized Prompts
- Make CSS selectors for the chatbot text input, send button, and response container configurable
- Consolidate injection scripts to improve maintainability
- Add a prompt template catalog
- Introduce usage limitation logic for free plans
- Implement user account management
- Enable in-app payments
- Introduce license validation and checking
- Add metadata upload upon user agreement

### Future Opportunities
- Support for more chatbots (Perplexity, Copilot, etc.)
- Template export/import functionality for sharing
- Keyboard shortcuts for frequently-used templates (quick access without modal)
- Interaction history tracking and replay
- macOS and Linux support (requires alternatives to the Windows-native automation module)
- Custom chatbot configurations and URL patterns
- Cloud sync for templates across devices
