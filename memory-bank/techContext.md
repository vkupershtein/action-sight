# Technical Context: PromptCatcher

## Technology Stack

### Core Framework
- **Electron 28.x**: Desktop application framework
  - Chromium-based renderer for UI
  - Node.js integration for system access
  - Native capabilities (hotkeys, clipboard)

### Languages
- **JavaScript (ES6+)**: Primary development language
  - No TypeScript currently
  - Modern JS features (async/await, destructuring, template literals)
  - No transpilation/bundling (vanilla JS)

### Database
- **better-sqlite3 v9.2.2**: SQLite3 bindings
  - Synchronous API (simpler than async alternatives)
  - Native addon (requires compilation)
  - Fast, embedded database
  - File-based storage in Electron userData directory

### System Automation
- **win-automation (Native Module)**: Custom Windows automation library
  - Native C++ addon using Windows API
  - Keyboard simulation (Ctrl+C, Ctrl+V) with precise timing
  - Window management (GetForegroundWindow, SetForegroundWindow)
  - **Windows-only implementation with direct API access**
  - **Benefits over RobotJS**: Better modifier key handling, custom retry logic, no external dependencies

### Build Tools
- **electron-rebuild v3.2.9**: Rebuilds native modules for Electron
  - Required for native addons like better-sqlite3 and win-automation
  - Ensures ABI compatibility with Electron version

## Development Environment

### Requirements
- **Node.js**: 16.x or higher
- **npm**: Package manager (included with Node.js)
- **Windows Build Tools**: Required for native module compilation
  - Python 2.7 (legacy requirement for node-gyp)
  - Visual C++ Build Tools
  - Can be installed via: `npm install --global windows-build-tools`

### Platform Support
- **Current**: Windows 10/11 only
- **Planned**: macOS and Linux (requires alternatives to the Windows-native automation module or conditional logic)

## Project Structure

```
prompt-catcher/
├── electron/               # Main process code
│   ├── main.js            # Electron entry point
│   ├── preload.js         # IPC bridge (secure context)
│   ├── database.js        # SQLite wrapper
│   └── clipboard.js       # System automation
├── src/
│   └── renderer/          # Renderer process code
│       ├── index.html     # UI structure
│       ├── app.js         # UI logic and automation
│       └── styles.css     # Styling
├── package.json           # Dependencies and scripts
├── .gitignore            # Git ignore rules
├── README.md             # Documentation
├── DEBUGGING.md          # Debug information
├── GETTING_STARTED.md    # Setup guide
└── memory-bank/          # Cline Memory Bank files
```

## Dependencies

### Production Dependencies
```json
{
  "better-sqlite3": "^9.2.2",  // SQLite database
  "win-automation": "file:win-automation-native"  // Custom Windows automation
}
```

### Development Dependencies
```json
{
  "electron": "^28.0.0",       // Desktop framework
  "electron-rebuild": "^3.2.9" // Native module rebuilder
}
```

### Native Module Dependencies
```json
{
  "win-automation-native": {
    "name": "win-automation",
    "version": "1.0.0",
    "dependencies": {
      "node-addon-api": "^8.5.0"
    },
    "devDependencies": {
      "node-gyp": "^12.1.0"
    }
  }
}
```

### Dependency Notes
- **No bundler**: Vanilla JavaScript, no webpack/rollup/vite
- **No framework**: Pure DOM manipulation, no React/Vue/Angular
- **Minimal footprint**: Only essential dependencies

## Build & Run Scripts

### `npm start`
- Runs: `electron .`
- Production mode (no DevTools)
- Suitable for end users

### `npm run dev`
- Runs: `electron . --dev`
- Development mode with DevTools enabled
- Useful for debugging

### Native Module Compilation
After installing dependencies, native modules may need rebuilding:
```bash
npm install
npx electron-rebuild
```

## Technical Constraints

### Platform Limitations
- **win-automation**: Native C++ module with Windows-specific behavior
  - Requires C++ compiler toolchain (Visual Studio Build Tools)
  - Windows API dependencies (GetForegroundWindow, SetForegroundWindow, SendInput)
  - **Advantages over RobotJS**: Direct Windows API access, better timing control, custom retry logic
  - **Future consideration**: Platform abstraction layer needed for cross-platform support

### Electron Security
- **Context Isolation**: Enabled (best practice)
- **Node Integration**: Disabled in renderer (security)
- **WebView**: Enabled for chatbot embedding
  - Separate session/context from main window
  - Users must authenticate in WebView

### WebView Tag
- Part of Electron's API
- Embeds a chromium browser within the app
- Allows JavaScript injection for automation
- Has separate session from main window (good for isolation)

## Chatbot Automation Technical Details

### JavaScript Injection
- Uses `webview.executeJavaScript(code)`
- Returns promises with script results
- Scripts must be self-contained (IIFEs)
- Cannot directly access renderer context

### DOM Selector Strategy
Each chatbot requires specific selectors:

**ChatGPT:**
- Input: `#prompt-textarea`, `textarea[placeholder*="Message"]`, `div[contenteditable="true"]`
- Send button: `button[data-testid="send-button"]`
- Response: `[data-message-author-role="assistant"]`

**Gemini:**
- Input: `div[contenteditable="true"]`
- Send button: `button[aria-label*="Send"]`
- Response: `[data-test-id*="model-response"]`

### Selector Maintenance
- Chatbot UIs change periodically
- Requires manual testing and selector updates
- Multiple fallback selectors for resilience
- Error messages guide users when selectors break

## Data Storage

### Database Location
- Stored in Electron's `userData` directory
- Path: `%APPDATA%/prompt-catcher/prompts.db` (Windows)
- Automatically created on first run
- Persists across app updates

### Database Schema
```sql
CREATE TABLE templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  chatbot TEXT NOT NULL DEFAULT 'chatgpt',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TRIGGER update_templates_timestamp 
AFTER UPDATE ON templates
BEGIN
  UPDATE templates 
  SET updated_at = CURRENT_TIMESTAMP 
  WHERE id = NEW.id;
END;
```

### Settings keys used
- `global_hotkey`
- `onboarding_seen`
- `tray_tip_shown`
- `default_template_id` (January 2026) — optional template id; when present, hotkey skips template selector.

## Performance Characteristics

### Startup Time
- Fast (< 2 seconds typical)
- Database initialization is synchronous but quick
- No network requests required

### Memory Usage
- Base Electron: ~80-120 MB
- WebView adds: ~100-200 MB per chatbot
- SQLite: Negligible (<1 MB)
- Overall: ~200-400 MB typical

### Responsiveness
- Template operations: Instant (synchronous DB)
- Global hotkey: ~100-300ms (includes clipboard capture)
- Chatbot prompt injection: ~100-500ms
- Response monitoring: Polling overhead minimal (1s intervals)

## Development Workflow

### Debugging
1. Run with `npm run dev` for DevTools
2. Main process logs to terminal
3. Renderer process logs to DevTools console
4. WebView logs forwarded to renderer console
5. Set `showDevTools = true` in app.js for WebView debugging

### Common Issues
1. **Native module won't compile**: Need Windows Build Tools and Python
2. **Global hotkey not working**: Another app using same key combo
3. **Chatbot automation fails**: Selectors outdated, user not logged in
4. **Text capture fails**: Timing issues, clipboard access denied

### Code Style
- No linter/formatter configured
- Informal style (readability-focused)
- Comments for complex logic
- Console.log for debugging (can be verbose)

## Security Considerations

### Context Isolation
- Renderer process cannot access Node.js directly
- All privileged operations via IPC
- Preload script defines explicit API surface

### WebView Isolation
- Separate session from main window
- Chatbot credentials isolated
- JavaScript injection limited to automation scripts

### Clipboard Security
- Clipboard backup/restore protects user data
- No clipboard history or logging
- Temporary clipboard access only during operations

## Future Technical Considerations

### Potential Improvements
- **TypeScript**: Type safety for larger codebase
- **Bundler**: Code splitting, tree shaking, minification
- **Testing**: Unit tests for core logic, E2E tests for workflows
- **Chatbot API Integration**: More reliable than web scraping
- **Puppeteer Alternative**: More robust browser automation than WebView injection

### Cross-Platform Support
- Abstract clipboard/automation layer
- Platform-specific implementations
- Feature detection and graceful degradation
- Alternatives to Windows-native automation (e.g., nut.js, @nut-tree/nut-js)

### Scalability
- Current design scales to ~1000 templates without issues
- Database queries are unindexed but fast for small datasets
- Could add indexing/search if template count grows significantly
