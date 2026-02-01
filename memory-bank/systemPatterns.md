# System Patterns: PromptCatcher

## Architecture Overview

PromptCatcher follows a classic Electron architecture with three distinct layers:

```
┌─────────────────────────────────────────────────┐
│           Main Process (Node.js)                │
│  - Window management                            │
│  - Global hotkey registration                   │
│  - Database operations                          │
│  - Clipboard/automation                         │
└────────────────┬────────────────────────────────┘
                 │ IPC Communication
                 │ (preload.js bridge)
┌────────────────┴────────────────────────────────┐
│         Renderer Process (Browser)              │
│  - UI rendering                                 │
│  - Template management interface                │
│  - WebView for chatbot interaction              │
└─────────────────────────────────────────────────┘
```

## Key Components and Relationships

### 1. Main Process (`electron/main.js`)
**Responsibilities:**
- Application lifecycle management
- BrowserWindow creation and management (main window + 3 modal windows)
- Global hotkey registration (default: `Ctrl+Space`)
- IPC handler registration
- Database, clipboard manager, and WorkflowManager initialization
- System tray icon management

**Critical Patterns:**
- Uses singleton pattern for window, database, clipboard manager, and WorkflowManager instances
- Global hotkey triggers either:
  - **Direct run** via pinned default template (skip selector), or
  - WorkflowManager.startWorkflow() → shows template selector modal
- Main window now starts hidden, shown only via tray or "Continue in Chatbot" action
- Ensures proper cleanup on app quit (unregister hotkeys, close database, close all modals)
- Tray icon provides access to hidden main window

### 2. Database Layer (`electron/database.js`)
**Responsibilities:**
- SQLite database abstraction
- Template CRUD operations
- Schema management and migrations

**Design Patterns:**
- Repository pattern: Encapsulates all data access
- Schema initialization on construction
- Auto-timestamps via SQLite triggers
- Seeding with default templates on first run

**Database Schema:**
```sql
templates {
  id: INTEGER PRIMARY KEY AUTOINCREMENT
  name: TEXT NOT NULL
  prompt: TEXT NOT NULL
  chatbot: TEXT NOT NULL DEFAULT 'chatgpt'
  created_at: DATETIME
  updated_at: DATETIME (auto-updated via trigger)
}

settings {
  key: TEXT PRIMARY KEY
  value: TEXT NOT NULL
  updated_at: DATETIME
}
```

### 3. WorkflowManager (`electron/workflow-manager.js`)
**Responsibilities:**
- Orchestrates complete modal-based workflow
- Manages lifecycle of modal windows (template selector, response review)
- Coordinates state transitions between workflow stages
- Handles IPC communication from modal windows

**Modal Windows:**
1. **Template Selector (700x450px)**:
   - Carousel-style display (3 templates visible)
   - Keyboard navigation (←/→, Enter, Escape)
   - Receives captured text via URL parameter
   - User selects template or cancels

2. **Response Review (700x600px)**:
   - Shows chatbot response in editable textarea
   - Two action buttons: "Replace Text" or "Continue in Chatbot"
   - User can edit response before applying
   - More flexible than auto-replace
   - **Streaming updates** provide progress feedback (no separate loading window)

**Workflow Coordination:**
```
startWorkflow(capturedText)
    ↓
showTemplateSelector()
    ↓
onTemplateSelected(template, text)
    ↓
[Main window processes in background]
    ↓
onResponseReady(responseText)
    ↓
showResponseReview()
    ↓
onReplaceTextAndClose(text) OR onOpenMainWindow()
```

### Default Template Pinning (January 2026)
- Persisted in SQLite settings as `default_template_id`.
- Renderer exposes controls to set/unset default in:
  - Main template sidebar list
  - Template selector carousel card
- When set, the hotkey flow skips the template selector.

**Design Patterns:**
- Coordinator pattern: Central orchestration of complex multi-window workflow
- State machine: Manages transitions between workflow stages
- Frameless windows: All modals use `frame: false, transparent: true, alwaysOnTop: true`
- URL parameters: Data passed to modal windows via encoded query strings
- IPC callbacks: Modals communicate back via preload API methods

### 4. Clipboard Manager (`electron/clipboard.js`)
**Responsibilities:**
- Capture selected text from any application
- Paste text back to original application
- System automation via custom native Windows module

**Critical Implementation:**
- **Capture Flow:**
  1. Capture current foreground window handle
  2. Clear clipboard before capturing
  3. Send Ctrl+C to copy from current window (using native module)
  4. Wait for clipboard to be populated, then read it
  5. Return captured text with source window handle

- **Paste Flow:**
  1. Copy text to clipboard
  2. Switch to source window using native module
  3. Send Ctrl+V with proper timing
  4. Clear clipboard after paste

**Native Module Integration:**
- **getForegroundWindow()**: Captures current window handle for precise pasting
- **ctrlC()**: Simulates Ctrl+C with proper modifier key handling and timing
- **ctrlV()**: Simulates Ctrl+V with proper timing and window focus
- **setForegroundWindow()**: Restores focus to original application window

**Advantages over RobotJS:**
- Direct Windows API access for better reliability
- Custom retry logic and timing control
- Better modifier key conflict resolution
- No external dependencies beyond Windows API

**Retry Mechanism:**
- Multiple attempts with delays to handle timing issues
- Graceful degradation with error reporting

### 4. IPC Bridge (`electron/preload.js`)
**Responsibilities:**
- Secure communication between main and renderer processes
- Exposes controlled API to renderer via contextBridge

**Exposed API:**
```javascript
window.electronAPI = {
  // Template operations
  getTemplates()
  addTemplate(template)
  updateTemplate(id, template)
  deleteTemplate(id)
  
  // Automation operations
  pasteToApp(text, shouldReplace)
  getSelectedText()
  
  // Event listeners
  onSelectedTextCaptured(callback)
  onTextCaptureFailed(callback)
}
```

**Security Pattern:**
- Context isolation enabled
- No direct Node.js access from renderer
- All privileged operations go through IPC

### 5. Renderer Process (Modular Architecture)
**Major Refactoring (December 18, 2025):** Monolithic app.js decomposed into 12 focused modules using ES6 module system.

**Module Structure:**
```
src/renderer/
├── app.js (main coordinator, ~100 lines)
└── modules/
    ├── utils.js (utility functions)
    ├── state.js (centralized state management)
    ├── dom.js (DOM element references)
    ├── notifications.js (notification system)
    ├── hotkey.js (hotkey management)
    ├── templates.js (template CRUD)
    ├── chatbot/
    │   ├── scripts.js (chatbot-specific scripts)
    │   ├── monitor.js (response monitoring)
    │   └── loader.js (webview management)
    └── modals/
        ├── template-modal.js (template modal)
        └── settings-modal.js (settings modal)
```

**Module Responsibilities:**

**Core Modules:**
- **state.js**: Centralized state management with getters/setters
- **dom.js**: Lazy-initialized DOM element references
- **utils.js**: Shared utility functions (escapeHtml, formatHotkey)
- **notifications.js**: User notification system

**Feature Modules:**
- **templates.js**: Template CRUD operations, rendering, selection logic
- **hotkey.js**: Hotkey recording, saving, and management

**Chatbot Modules:**
- **chatbot/scripts.js**: Platform-specific injection scripts (ChatGPT, Gemini)
- **chatbot/monitor.js**: Intelligent response monitoring with polling
- **chatbot/loader.js**: WebView loading and prompt sending

**Modal Modules:**
- **modals/template-modal.js**: Add/edit template modal
- **modals/settings-modal.js**: Settings and hotkey configuration modal

**Main Coordinator (app.js):**
- Imports all modules
- Initializes application
- Coordinates between modules
- Sets up main event listeners

**State Management:**
```javascript
// Managed in state.js module
{
  templates: [],              // All templates from database
  selectedTemplate: null,     // Currently selected template
  currentSelectedText: '',    // Text captured from clipboard
  editingTemplateId: null,   // Template being edited (modal state)
  currentChatbot: null,       // Currently loaded chatbot in webview
  isRecordingHotkey: false,   // Hotkey recording state
  recordedHotkey: null,       // Newly recorded hotkey
  currentSavedHotkey: null    // Currently active hotkey
}
```

**Module Communication:**
- Direct imports for synchronous operations
- Custom events for cross-module notifications (e.g., `openEditModal`, `loadChatbotUrl`)
- Shared state module for state coordination

**Template Selection Optimization:**
- **Persistence:** Last selected template ID stored in localStorage
- **Auto-Selection:** On launch, restores last selected template or selects first available
- **Smart Reloading:** WebView only reloads when chatbot provider changes
- **Performance Benefit:** Preserves login sessions and conversation context when switching templates with same chatbot

**Key Patterns:**

#### Template Rendering
- Renders from state array
- DOM creation via `createTemplateElement()`
- Event delegation for edit/delete buttons
- Visual feedback for selected template

#### Chatbot Automation
**Critical Implementation Path:**

1. **Prompt Injection:**
   - Replace `{{input}}` placeholder with captured text
   - Generate chatbot-specific JavaScript
   - Execute script in WebView context
   - Find input field → insert text → trigger events → click send button

2. **Response Monitoring (Intelligent Polling):**
   ```
   Configuration:
   - Poll interval: 1 second
   - Max duration: 60 seconds
   - Required unchanged polls: 3 consecutive
   
   Algorithm:
   1. Execute response monitoring script in WebView
   2. Get current response length
   3. If length unchanged for 3 consecutive polls → response complete
   4. If length changing → reset counter, continue polling
   5. If timeout → abort with error
   6. On completion → paste back to original app
   ```

3. **Chatbot-Specific Selectors:**
   - Each chatbot has unique DOM structure
   - Fallback selectors for resilience
   - Scripts return structured results: `{success, text, error}`

### 6. WebView Integration
**Purpose:** Embedded browser for chatbot web interfaces

**Key Characteristics:**
- Separate session from main window
- User must log in (sessions persist)
- JavaScript execution allowed for automation
- Console message forwarding for debugging

**Automation Approach:**
- Inject JavaScript to manipulate chatbot DOM
- Find input fields (textarea, contenteditable)
- Simulate user input (set value + trigger events)
- Click send button programmatically
- Monitor response elements for completion

## Critical Technical Decisions

### 1. Web Interface vs API
**Decision:** Use web interfaces instead of APIs
**Rationale:**
- No API keys required (free for users)
- Access to latest chatbot features immediately
- Works with user's existing chatbot subscriptions
**Trade-off:** More fragile (UI changes break automation)

### 2. Native Windows Module for Automation
**Decision:** Use custom native C++ module for system-level clipboard and keyboard automation
**Rationale:**
- Direct Windows API access for better reliability and control
- Custom timing and retry logic tailored to application needs
- Better modifier key conflict resolution
- No external dependencies beyond Windows API
- Improved performance over generic automation libraries
**Trade-off:** Windows-only, requires C++ compilation, more complex build process

### 3. SQLite for Storage
**Decision:** Local SQLite database for templates
**Rationale:**
- No server required
- Fast, reliable local storage
- Embedded, zero-configuration
- ACID compliance for data integrity

### 4. Intelligent Response Monitoring
**Decision:** Heuristic-based polling with "unchanged length" detection
**Rationale:**
- Chatbot APIs not available for completion events
- Must monitor DOM to detect response completion
- Length stability indicates completion (chatbot stopped typing)
**Trade-off:** Not 100% reliable, may capture incomplete responses if paused

### 5. Context Isolation
**Decision:** Full context isolation with preload bridge
**Rationale:**
- Security best practice for Electron
- Prevents renderer from accessing Node.js directly
- Controlled API surface via contextBridge

## Component Interaction Flow

### New Modal-Based Workflow (v0.2.0)
```
User selects text + presses Ctrl+Space
    ↓
Main process: globalShortcut callback
    ↓
ClipboardManager.captureSelectedText()
    ↓
WorkflowManager.startWorkflow(capturedText)
    ↓
Template Selector Modal appears (frameless, always-on-top)
    ↓
User navigates carousel (←/→) and selects template (Enter)
    ↓
IPC: templateSelected(template, capturedText)
    ↓
WorkflowManager.onTemplateSelected()
    ↓
[No loading modal] Main window processes in background while Response Review streams
    ↓
[Background] Main window: sendPromptToChatbot()
    ↓
[Background] Replace {{input}} placeholder
    ↓
[Background] WebView.executeJavaScript(script)
    ↓
[Background] Find input → Insert text → Click send
    ↓
[Background] Start response monitoring (always active)
    ↓
[Background] Poll WebView DOM every 1 second
    ↓
[Background] Detect completion (3 unchanged polls)
    ↓
IPC: responseReady(responseText)
    ↓
WorkflowManager.onResponseReady()
    ↓
Response Review Modal appears (may start streaming immediately)
    ↓
User reviews/edits response → Chooses action
    ↓
Option A: Click "Replace Text"
    ↓
IPC: replaceTextAndClose(editedText)
    ↓
ClipboardManager.pasteTextToActiveWindow()
    ↓
User returns to original app with replaced text
    
Option B: Click "Continue in Chatbot"
    ↓
IPC: openMainWindow()
    ↓
Main window shows, user continues editing in chatbot
```

### Legacy Direct Flow (via main window UI)
```
User opens main window manually (via tray)
    ↓
Types or pastes text in input field
    ↓
Selects template from sidebar
    ↓
Clicks "Send to Chatbot"
    ↓
[Same as background processing above]
    ↓
Response monitoring completes
    ↓
Response Review Modal appears
    ↓
[Same user choice as above]
```

## Error Handling Patterns

### Graceful Degradation
- Clipboard capture failure → Show notification, user can retry manually
- WebView script execution error → Log to console, show user-friendly message
- Response monitoring timeout → Notify user to check manually

### User Feedback
- Notification system for all state changes
- Console logging for debugging (with WebView forwarding)
- Explicit error messages with actionable guidance

## Extension Points

### Adding New Chatbots
1. Add URL to `urls` object in `selectTemplate()`
2. Create chatbot-specific script in `getChatbotScript()`
3. Create response monitor script in `getResponseMonitorScript()`
4. Update chatbot dropdown in modal UI

### Adding Template Features
- Templates are plain objects in database
- Add fields to schema in `database.js`
- Update UI forms and rendering logic
- Extend IPC handlers if needed

## Performance Considerations

- Database operations are synchronous (better-sqlite3) but fast
- WebView is separate process (doesn't block main UI)
- Polling interval balanced for responsiveness vs CPU usage
- Global hotkey uses efficient native registration
