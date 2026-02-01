# Active Context: PromptCatcher

## Current Work Focus

**Status**: Migrating from webview chatbot automation to direct OpenRouter streaming in main process.

**Last Updated**: February 1, 2026

## Latest Changes (February 2026)

### OpenRouter direct flow (no webview)
- Added main-process OpenRouter streaming client and workflow orchestration (SSE streaming, abort support).
- Replaced webview polling flow with LLM request IPC from renderer.
- Response review modal continues to stream updates; "Continue in Chatbot" now opens history/main window.

### Global model selection + history UI
- Added model selector in main window (applies to all requests until changed).
- Added interaction history list + detail panel in main window.
- Added SQLite `interactions` table with status tracking and streaming updates.

### Settings updates
- Added OpenRouter API key storage via Electron safeStorage (encrypted at rest).
- Added temperature/max tokens settings in Settings modal.

### Template schema changes
- Removed `chatbot` field from templates (DB migration + UI cleanup).
- Removed chatbot tags from template catalog and prompt template JSON.

## Latest Changes (Last 5 Commits)

### Template prompt UX: placeholder/parameter buttons grouped
- Grouped the two insert buttons next to the template prompt label into a button group.
- Renamed button labels to shorter, clearer text: **Placeholder** and **Parameter**.

### Parameter dropdown styling improvements
- Improved parameter dropdown styling in both the template selector cards and response review window (padding/height/font, focus state).
- Added `color-scheme: dark;` hint to improve native select popup theming where supported.
- Minor template selector card layout adjustment so parameters sit below the prompt preview.

### Renderer debug logging for modal windows
- Extracted the debug logging/console forwarding into a shared module: `src/renderer/modules/debug-logging.js`.
- Enabled consistent debug logging labels per window (MainWindow, Template Selector, ResponseReview) when `--debug-log` is enabled.
- Cleaned up modal console messages to avoid redundant prefixes (the logger now adds the label).

### Memory bank added
- Added the `memory-bank/` documentation structure and committed the initial project documentation.

### Prompt parameters introduced
- Added support for parameter placeholders in prompts (e.g. `{{Parameter: Option1, Option2}}`) with dropdown rendering and persistence.
- Added “insert parameter placeholder” action to the template editor.
- Response Review supports changing parameters and restarting the workflow with the same captured text.

## Latest Changes (January 2026)

### Default Template Pinning + Skip Selector
- **What changed**: Users can pin exactly one template as a **default**.
- **Behavior**:
  - If `default_template_id` is set, pressing the hotkey **skips template selection** and immediately runs the default template.
  - Users can set/unset the default from:
    - Main window sidebar template list (pin icon + “Default” badge)
    - Template selector (button integrated into each carousel card)
- **Persistence**: Stored in SQLite `settings` table under `default_template_id`.

### Loading Modal Removed
- **What changed**: The separate loading spinner modal is no longer shown.
- **Rationale**: Response review supports streaming updates and serves as the progress UI.

### Main Window Simplification
- **What changed**: Removed the chatbot URL address bar and “Load” button above the webview.
- **Rationale**: Chatbot navigation is controlled automatically based on the selected template.

### Template Selector Layout Fix
- Moved “Set default” control into the template card in the carousel and reduced spacing so footer buttons remain visible.

## Recent Changes

### Streaming Response Implementation (December 20, 2025)
- **Feature Description**: Implemented real-time streaming response functionality with rich text formatting preservation
- **Core Improvements**:
  - **Real-time Streaming**: Chatbot responses now appear in response review window as they're generated, eliminating loading spinner wait time
  - **Rich Text Formatting**: Line breaks, paragraphs, code blocks, lists, and basic text styling preserved from chatbot responses
  - **Live Text Updates**: Response review window updates in real-time as new content arrives from chatbot
- **Technical Implementation**:
  - **Enhanced Response Monitoring**: Added streaming update functionality in `monitor.js` that sends partial responses to response review window
  - **Rich Text Extraction**: Enhanced `scripts.js` with HTML-to-text conversion that preserves formatting for both ChatGPT and Gemini
  - **Streaming Response Review**: Updated `response-review.js` with streaming mode detection, real-time text updates, and smooth scrolling
  - **IPC Communication**: Added missing streaming IPC methods to `preload.js` and updated workflow manager for proper timing
  - **Gemini HTML Structure**: Fixed Gemini selectors to handle actual HTML structure with `structured-content-container` and `markdown` classes
- **Files Modified**:
  - `src/renderer/modules/chatbot/monitor.js` - Added streaming update logic
  - `src/renderer/modules/chatbot/scripts.js` - Enhanced rich text extraction for both chatbots
  - `src/renderer/response-review.js` - Added streaming mode with real-time updates
  - `src/renderer/response-review.html` - Added streaming indicator element
  - `src/renderer/response-review.css` - Added streaming animations and disabled button states
  - `electron/workflow-manager.js` - Updated to open response review on first update
  - `electron/main.js` - Added streaming IPC handlers
  - `electron/preload.js` - Added missing streaming IPC methods
- **User Impact**:
  - **No more waiting**: Users see responses appearing in real-time instead of staring at loading spinner
  - **Better formatting**: Line breaks and structure preserved from chatbots (especially ChatGPT)
  - **Smooth interaction**: Text updates don't interfere with user editing
  - **Clear feedback**: Streaming indicator shows when response is being generated
  - **Seamless transition**: From streaming to editable state when complete

### Old Workflow Removal (December 20, 2025)
- **Change Description**: Completely removed the old manual workflow that included input field and "Send to Chatbot"/"Clear Input" buttons from main window
- **Rationale**: Eliminated user confusion between two different workflows. The new modal-based workflow is superior and should be the only option
- **Components Removed**:
  - HTML: Input section with textarea and controls section with buttons from index.html
  - JavaScript: Event handlers for send button, clear button, and textarea sync from app.js
  - DOM: References to selectedTextArea, sendBtn, clearInputBtn from dom.js
  - CSS: Styles for .input-section, .controls, and .btn-large classes
  - Fixed: Removed remaining reference to dom.selectedTextArea.value in onSelectedTextCaptured handler
- **Files Modified**: 
  - `src/renderer/index.html` - Removed old workflow UI elements
  - `src/renderer/app.js` - Removed event handlers and DOM references
  - `src/renderer/modules/dom.js` - Removed DOM element references
  - `src/renderer/styles.css` - Removed CSS styles
- **User Impact**: 
  - Cleaner, less cluttered interface
  - No confusion between workflows
  - Focused on the superior modal-based approach
  - All functionality preserved in new workflow

### Chatbot Switching Bug Fix (December 19, 2025)
- **Bug Description**: When switching between different chatbots (e.g., from ChatGPT template to Gemini template), the app would send prompts to the wrong chatbot or fail because it didn't navigate to the correct URL first
- **Root Cause**: Missing navigation logic - app would try to inject prompts into whatever chatbot was currently loaded, regardless of template selection
- **Solution Implemented**:
  - **New Function**: `navigateAndWaitForChatbot()` in loader.js - properly navigates and waits for page load with 30-second timeout
  - **State Tracking**: Enhanced `currentChatbot` state management to track which chatbot is loaded
  - **Pre-Send Validation**: Both background workflow and send button now check if navigation is needed before sending prompts
  - **Smart Navigation**: Only navigates if target chatbot differs from current, preserves sessions when switching between same-chatbot templates
  - **Initial State**: Changed from defaulting to ChatGPT to `about:blank` with "Select a template" placeholder
  - **Initialization Order**: Setup event listeners BEFORE loading templates to ensure handlers are ready
- **Gemini Improvements**: Changed send button detection from simple 300ms timeout to intelligent polling with early return (polls every 200ms, max 10 attempts = 2 seconds)
- **Better Logging**: Added emoji indicators (✅, ⚠️) for clearer console debugging
- **Files Modified**: 
  - `electron/main.js`, `electron/preload.js` - Dev mode flag passing
  - `src/renderer/app.js` - Navigation logic in workflows
  - `src/renderer/index.html` - Initial blank state
  - `src/renderer/modules/chatbot/loader.js` - New navigation function
  - `src/renderer/modules/chatbot/scripts.js` - Improved Gemini send button detection
  - `src/renderer/modules/state.js` - Dev mode detection
  - `src/renderer/modules/templates.js` - Pass chatbot type in events

**User Impact**: 
- Switching between templates with different chatbots now works reliably
- Prompts are always sent to the correct chatbot matching the template
- Faster Gemini interactions with intelligent button polling
- No more "wrong chatbot" errors

### WebView DevTools Fix (December 19, 2025)
- **Root Cause Identified**: The `isDevMode()` function was checking `process.argv` in the preload script context, which doesn't have the same arguments as the main process
- **Solution Implemented**: Pass dev mode status from main process to preload script via environment variable
  - **main.js**: Set `process.env.IS_DEV_MODE = 'true'` when `--dev` flag detected
  - **preload.js**: Read from environment variable instead of process.argv
  - **state.js**: Changed from calling `isDevMode()` as function to accessing `isDevMode` as property value
- **Result**: WebView DevTools now properly appear when running `npm run dev`, enabling debugging of chatbot automation scripts

**Technical Note**: Command-line arguments passed to Electron are available in the main process but not reliably in the renderer process context. Using environment variables is the correct approach for passing configuration from main to preload scripts.

### Modal-Based Workflow Implementation (December 19, 2025)
- **Complete UX Redesign**: Implemented new modal-based interaction flow that keeps users in their current application
- **Three New Modal Windows**:
  - **Template Selector** (700x450px): Carousel-style template picker with 3 visible templates, keyboard navigation (←/→ arrows, Enter, Escape)
  - **Loading Indicator** (300x180px): Non-intrusive progress display with template name and animated spinner
  - **Response Review** (700x600px): Editable response preview with two action buttons (Replace Text / Continue in Chatbot)
- **Background Processing**: Main window now works hidden in background during workflow, only shown when user explicitly requests
- **Tray Icon Integration**: Added system tray icon for accessing main window (double-click or right-click menu)
- **WorkflowManager Class**: New coordinator module managing complete modal lifecycle and state transitions
- **Database Migration**: Removed `auto_replace` field from templates table (decision now made per-use in Response Review modal)
- **URL Encoding Fixes**: Added explicit `decodeURIComponent()` calls in all modal windows to prevent escape sequences in displayed text
- **Always-Active Monitoring**: Response monitoring now runs for all requests (previously conditional on auto_replace flag)

**User Impact**: 
- Users stay focused in their application throughout the entire workflow
- No jarring window switching or context loss
- Visual feedback at each step (selection → loading → review)
- Full control over final action (replace or continue editing in chatbot)
- More flexible than auto-replace (can edit response before applying)

**Technical Highlights**:
- Frameless, transparent, always-on-top modal windows
- IPC-based coordination between main process and modals
- Clean separation: WorkflowManager handles orchestration, main window handles processing
- Proper URL encoding/decoding for multi-byte characters and special symbols

## Recent Changes

### Hotkey System Improvements (December 18, 2025)
- **Fixed Modifier Key Conflicts**: Added `releaseModifiers()` method in clipboard.js that explicitly releases all modifier keys (Ctrl, Shift, Alt, Command) before simulating Ctrl+C
  - Resolves issues where Ctrl-based hotkeys would lose selection or paste the letter "c"
  - Eliminates timing conflicts between global hotkey modifiers and programmatic copy operation
  - Adds minimal overhead (~40ms) with graceful error handling
- **Blocked Ctrl+C as Hotkey**: Added validation in hotkey recording to prevent users from setting Ctrl+C as their global hotkey (interferes with programmatic text capture)
- **Changed Default Hotkey**: Updated from Ctrl+Shift+Space to Ctrl+Space for easier single-hand operation
- **Improved Hotkey Recording**: Global hotkey now temporarily disabled during recording to prevent triggering capture flow
  - Added IPC handlers: `disable-hotkey` and `enable-hotkey`
  - Hotkey automatically re-enabled after recording completes or is cancelled
  - Prevents confusion when testing already-registered hotkey combinations

**User Impact**: Hotkey combinations now work reliably across all modifier combinations, especially in applications with tooltips. Users can safely record new hotkeys without triggering the capture flow.

### App.js Modularization (December 18, 2025)
- **Major Refactoring**: Decomposed monolithic app.js (~1000 lines) into 12 focused modules
- **90% Size Reduction**: Main app.js reduced from 1000+ lines to ~100 lines
- **Module Structure**: Created organized folder structure with clear separation of concerns:
  - Core modules: utils, state, dom, notifications
  - Feature modules: templates, hotkey
  - Chatbot modules: scripts, monitor, loader
  - Modal modules: template-modal, settings-modal
- **ES6 Modules**: Migrated to modern JavaScript module system
- **Maintainability**: Each module now has a single, clear responsibility
- **Zero Breaking Changes**: All functionality preserved, backward compatible
- **Documentation**: Created REFACTORING_SUMMARY.md with complete details

### Chatbot Monitoring Fix (December 20, 2025)
- **Bug Description**: When users closed the loading indicator, the chatbot monitoring process continued running indefinitely because there was no mechanism to signal the monitoring loop to stop
- **Root Cause**: Missing communication between the main process and renderer process to stop monitoring when loading is cancelled
- **Solution Implemented**:
  - **IPC Communication**: Added 'stop-monitoring' IPC message sent from main process when loading indicator is cancelled
  - **State Management**: Moved `setIsMonitoringActive(true)` from monitoring function to `onProcessTemplateBackground` listener for proper workflow-level control
  - **Graceful Shutdown**: Monitoring loop now properly checks `getIsMonitoringActive()` and exits when set to `false`
  - **Files Modified**: `electron/workflow-manager.js`, `src/renderer/app.js`, `electron/preload.js`
- **Architectural Improvement**: Monitoring state is now managed at the workflow level rather than inside the monitoring function itself, preventing reinitialization after user cancellation
- **User Impact**: Users can now cancel the loading process and monitoring stops immediately without continued resource consumption

### Template Selection Optimization (December 17, 2025)
- **Smart WebView Reloading**: WebView now only reloads when switching between different chatbot providers (e.g., ChatGPT → Gemini)
- **Template Persistence**: Last selected template is saved to localStorage and restored on app launch
- **Auto-Selection**: First template is automatically selected on initial launch if no previous selection exists
- **Performance Improvement**: Switching between templates with the same chatbot provider no longer triggers page reload, preserving login sessions and conversation context

### Native Module Replacement (December 28, 2025)
- **Change Description**: Replaced RobotJS dependency with custom native Windows automation module
- **Rationale**: Better control over Windows API calls, improved reliability, custom timing logic, and elimination of external dependencies
- **Implementation Details**:
  - **Native Module**: Created `win-automation-native/` folder with C++ implementation using Windows API
  - **Core Functions**: `getForegroundWindow()`, `ctrlC()`, `ctrlV()`, `setForegroundWindow()`
  - **Build System**: Uses node-gyp with binding.gyp configuration
  - **Integration**: Updated all clipboard automation files to use native module instead of RobotJS
  - **Test App**: Created `win-automation-test-app/` for testing native module functionality
- **Benefits Over RobotJS**:
  - Direct Windows API access for better reliability
  - Custom retry logic and timing control
  - Better modifier key conflict resolution
  - No external dependencies beyond Windows API
  - Improved performance and control
- **Files Modified**:
  - `package.json` - Removed RobotJS, added win-automation dependency
  - `electron/clipboard.js` - Updated to use native module functions
  - `electron/database.js` - Updated imports
  - `electron/main.js` - Updated imports
  - `electron/preload.js` - Updated imports
  - `electron/workflow-manager.js` - Updated imports
  - `src/renderer/modules/hotkey.js` - Updated imports
  - Created `win-automation-native/` folder with complete native module implementation
  - Created `win-automation-test-app/` for testing
- **User Impact**:
  - Simplified installation process (no more RobotJS build tool requirements)
  - More reliable clipboard automation
  - Better performance and timing control
  - Reduced dependency complexity

### Memory Bank Setup
- Initialized Cline Memory Bank structure for the project
- Created comprehensive documentation across all core files
- Documented architecture, patterns, and technical decisions
- Established foundation for future AI-assisted development

### Project State
- Core functionality is complete and operational
- Template system working with CRUD operations
- Global hotkey capture functioning
- Chatbot automation implemented for ChatGPT and Gemini
- Intelligent response monitoring with polling mechanism
- Auto-replace functionality operational

## Next Steps

### Immediate Priorities
None currently - project is in maintenance mode

### Future Enhancements (from README)
- [ ] Support for more chatbots (Perplexity, Copilot, etc.)
- [ ] Improved response detection algorithms
- [ ] Keyboard shortcuts for frequently-used templates
- [ ] Template export/import functionality
- [ ] Interaction history tracking
- [ ] macOS and Linux support
- [ ] Custom chatbot configurations

### Known Technical Debt
- WebView DevTools flag (`showDevTools`) hardcoded in app.js - should be configurable
- No automated tests (unit or E2E)
- Console logging could be more structured (consider logging library)
- Error handling could be more comprehensive in some areas
- Selector fragility for chatbot automation (inherent to web scraping approach)

## Active Decisions and Considerations

### Design Philosophy
1. **Simplicity over features**: Keep the core workflow frictionless
2. **Local-first**: No cloud services, no accounts, no API keys
3. **Free to use**: Web interface approach avoids API costs
4. **Windows-first**: Focus on one platform done well before expanding

### UI/UX Patterns
- Dark theme for reduced eye strain
- Sidebar for template navigation
- Modal for template editing (keeps main view focused)
- Notification system for feedback (non-blocking, auto-dismiss)
- WebView for chatbot (allows user to see what's happening)

### Code Organization Patterns
- **Separation of concerns**: Main process handles system, renderer handles UI
- **Security-first**: Context isolation, controlled IPC surface
- **State management**: Simple object-based state in renderer (no complex state library needed)
- **Error resilience**: Multiple selectors, graceful degradation, user notifications

## Important Patterns and Preferences

### Chatbot Automation Pattern
The automation approach uses a three-layer strategy:
1. **Primary selectors**: Most specific, target current UI
2. **Fallback selectors**: Broader, catch UI variations
3. **Generic selectors**: Last resort, may need manual verification

This provides resilience against minor UI changes while maintaining functionality.

### Response Monitoring Strategy
The "3 consecutive unchanged polls" algorithm is a key pattern:
- Too few unchanged polls: Captures incomplete responses
- Too many unchanged polls: Delays auto-replace unnecessarily
- Current setting (3 polls @ 1s = 3 seconds stability) works well in practice

**Key insight**: This is a heuristic, not perfect. Some chatbots pause mid-response, causing premature capture. Users can manually copy if needed.

### Clipboard Management Pattern
The backup-restore pattern is critical:
```
1. Save current clipboard
2. Perform Ctrl+C
3. Read new clipboard content
4. Restore original clipboard
```
This prevents data loss and makes the automation invisible to users.

### Template Placeholder Pattern
Using `{{input}}` as placeholder:
- Simple, obvious syntax
- Easy to explain to users
- Single replacement pattern (could extend to multiple placeholders in future)
- Consistent with common templating systems

## Project Insights and Learnings

### What Works Well
1. **Global hotkey UX**: Users love the "press and go" workflow
2. **Template system**: Makes repetitive AI tasks trivial
3. **WebView approach**: Users can log in once, sessions persist
4. **Auto-replace**: Eliminates most manual steps

### Known Pain Points
1. **RobotJS installation**: Requires build tools, intimidates non-technical users
2. **Chatbot selector fragility**: UIs change, breaking automation
3. **Response timing**: Heuristic approach isn't 100% reliable
4. **Platform limitation**: Windows-only restricts user base

### User Feedback Patterns
- Users request more chatbots (especially newer ones like Perplexity)
- Users want template sharing/importing
- Some users struggle with RobotJS installation
- Users appreciate the "no API key" approach

### Technical Insights

#### IPC Communication
- Async IPC handlers (`ipcMain.handle`) provide cleaner error handling than events
- Preload script is the right place for API definition (security + clarity)
- Keep IPC messages focused (one operation per handler)

#### WebView Considerations
- WebView has its own process, crashes don't affect main app
- Console message forwarding is essential for debugging
- JavaScript injection timing matters (wait for DOM ready)
- Separate session is both a feature (isolation) and limitation (manual login)

#### Database Patterns
- Synchronous SQLite API is simpler and fast enough for this use case
- Triggers handle automatic timestamp updates cleanly
- Seeding with default templates improves first-run experience

#### Automation Timing
- Clipboard operations need delays (100-200ms typical)
- WebView script execution needs retry logic
- Response monitoring needs balance (too fast = missed text, too slow = user frustration)

## Development Environment Notes

### Current Setup
- Developed on Windows 10/11
- Node.js 16.x+
- VSCode as primary editor
- No CI/CD currently (manual testing)

### Testing Approach
- Manual testing workflow
- Test with all three chatbots after changes
- Verify clipboard operations in multiple apps
- Check template CRUD operations

### Debugging Tips
1. Use `npm run dev` to enable DevTools
2. Set `showDevTools = true` in app.js to debug WebView
3. Watch console logs - WebView logs are forwarded
4. Terminal shows main process logs
5. Check clipboard state if capture fails

## Configuration and Settings

### Hardcoded Values (Consider Making Configurable)
- Default hotkey (when not configured): `CommandOrControl+Shift+Space` (main.js fallback)
- Poll interval: 1000ms (hardcoded in app.js)
- Max monitoring duration: 60000ms (hardcoded in app.js)
- Required unchanged polls: 3 (hardcoded in app.js)
- Notification auto-dismiss: 8000ms (hardcoded in app.js)

### User-Configurable
- Template names, prompts, chatbot choice
- Auto-replace preference per template
- Chatbot URL (editable in UI)

## Current Blockers and Issues

### None Currently
Project is stable and functional. No active blockers.

### Watch Areas
- Chatbot UI changes (monitor for selector breakage)
- Electron version updates (may affect WebView behavior)
- Native module compatibility (win-automation, better-sqlite3)

## Context for Next Session

When returning to this project:
1. Review this activeContext.md for current state
2. Check progress.md for implementation status
3. Consider reviewing chatbot selectors (UIs change frequently)
4. Test core workflow: hotkey → template → send → auto-replace
5. Verify all dependencies install cleanly

The project is ready for enhancement work or maintenance as needed. Core functionality is solid.
