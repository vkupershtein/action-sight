# PromptCatcher

A desktop application that allows you to apply pre-created prompt templates to selected text from any application and get responses from web chatbots (ChatGPT, Gemini) through an embedded WebView. Features a non-intrusive modal-based workflow that keeps you focused in your current application.

## Features

- 🔥 **Global Hotkey**: Press `Ctrl+Space` (customizable) to activate template selector without leaving your app
- 📝 **Template System**: Create, edit, and manage prompt templates with placeholders
- 🧩 **Prompt Parameters**: Use parameter placeholders like `{{Tone: Formal, Casual}}` to inject selectable options at run time
- 🤖 **Multi-Chatbot Support**: Works with ChatGPT, and Gemini (web versions)
- 🎨 **Modal-Based Workflow**: Beautiful, non-intrusive modals for template selection, loading progress, and response review
- ✏️ **Response Review**: Edit AI responses before deciding to replace text or continue in chatbot
- 🔄 **Background Processing**: Main window works invisibly in the background, no context switching
- 🎯 **System Tray Integration**: Access main window anytime via tray icon
- 💾 **Local Storage**: All templates stored locally in SQLite database
- 🔀 **Smart Chatbot Switching**: Seamlessly switch between different chatbots with proper navigation

## Requirements

- Windows 10/11
- Node.js 16.x or higher
- Internet connection (for chatbot web interfaces)
- Windows Build Tools (for native module compilation)
  - Python 3.x (required for node-gyp)
  - Visual C++ Build Tools
  - Can be installed via: `npm install --global windows-build-tools`

## Installation

1. Clone or download this repository

2. Install dependencies:
```bash
npm install
```

3. Run the application:
```bash
npm start
```

For development mode (with DevTools):
```bash
npm run dev
```

## Usage

### Creating a Template

1. Open PromptCatcher from the system tray (double-click icon or right-click menu)
2. Click the **"+ New"** button in the sidebar
3. Enter a template name (e.g., "Improve Text")
4. Write your prompt with `{{input}}` as placeholder for selected text
   - Optional: add parameters like `{{Tone: Formal, Casual}}` (the app will show dropdowns when running the template)
5. Select the chatbot (ChatGPT or Gemini)
6. Click **"Save"**

### Using a Template (Modal Workflow)

1. **Select text** in any application (browser, Word, notepad, etc.)
2. **Press your hotkey** (default: `Ctrl+Space`) - a template selector modal appears
3. **Choose a template** using arrow keys (←/→) or mouse, press Enter
4. **View progress** - a loading indicator shows while processing
5. **Review response** - edit the AI response if needed
6. **Take action**:
   - Click **"Replace Text"** to apply the response to your original text
   - Click **"Continue in Chatbot"** to open the main window for further editing

### Customizing Settings

Open the main window from the system tray and click the **Settings** button:
- **Change Global Hotkey**: Record a new hotkey combination (avoid Ctrl+C)
- **Manage Templates**: Create, edit, and delete templates
- **View Chatbot**: See the embedded browser where chatbots run
- **Edit Template**: Click the ✎ icon on any template
- **Delete Template**: Click the 🗑 icon on any template

## Important Notes

⚠️ **Authentication Required**: You must be logged in to the chatbot websites (ChatGPT, Gemini) in the embedded browser. The app uses the web versions, not APIs. Log in through the main window before using templates.

⚠️ **Native Module Installation**: The `win-automation` package requires build tools:
- On Windows, you may need to install [Windows Build Tools](https://github.com/felixrieseberg/windows-build-tools)
- Make sure Python 3.x is installed and available in PATH
- If installation fails, try: `npm install --global windows-build-tools`

⚠️ **Hotkey Conflicts**: Avoid setting Ctrl+C as your global hotkey (conflicts with clipboard operations). If the hotkey doesn't work, check that no other application is using the same combination.

## Troubleshooting

### "Failed to register global hotkey"
- Make sure no other application is using your configured hotkey (default: `Ctrl+Space`)
- Try changing the hotkey in Settings to a different combination
- Avoid using Ctrl+C as a hotkey
- Try restarting the application

### "Could not find input field" error
- Make sure you're logged in to the chatbot
- The chatbot UI may have changed - you might need to update the selectors in `app.js`

### Native Module won't compile
- Install Windows Build Tools: `npm install --global windows-build-tools`
- Make sure you have Python 3.x installed and available in PATH
- Try using npm instead of yarn
- Run `npx electron-rebuild` after installing dependencies

### WebView not loading
- Check your internet connection
- Make sure the URL is correct
- Try clicking "Load" button again

## Architecture

```
prompt-catcher/
├── electron/
│   ├── main.js              # Main Electron process
│   ├── preload.js           # IPC bridge
│   ├── database.js          # SQLite database management
│   ├── clipboard.js         # Clipboard and automation
│   └── workflow-manager.js  # Modal workflow orchestration
├── src/renderer/
│   ├── index.html           # Main window UI
│   ├── app.js               # Main window logic
│   ├── template-selector.*  # Template picker modal
│   ├── loading.*            # Loading indicator modal
│   ├── response-review.*    # Response review modal
│   ├── modules/             # Modular components
│   │   ├── chatbot/         # Chatbot automation (scripts, monitor, loader)
│   │   ├── modals/          # Modal controllers
│   │   └── *.js             # Core modules (dom, state, templates, etc.)
│   └── styles.css           # Styling
└── package.json
```

## Technology Stack

- **Electron** - Desktop application framework
- **SQLite** (better-sqlite3) - Local database
- **win-automation** - Custom Windows automation (native C++ module)
- **WebView** - Embedded browser for chatbots

## Recent Enhancements

### Modal-Based Workflow (December 2025)
Complete UX redesign with three elegant modals:
- **Template Selector**: Carousel-style picker with keyboard navigation
- **Loading Indicator**: Non-intrusive progress display
- **Response Review**: Edit responses before taking action

### Improved Reliability
- **Smart Chatbot Switching**: Proper navigation when switching between different chatbots
- **Hotkey System**: Fixed modifier key conflicts, customizable hotkeys
- **Code Modularization**: 90% size reduction in main app file for better maintainability

### Template Optimization
- **Smart WebView Reloading**: Only reloads when switching chatbot providers
- **Template Persistence**: Remembers last selected template
- **Enhanced Gemini Support**: Improved button detection and interaction

### Native Module Replacement (December 2025)
- **Custom Windows Automation**: Replaced robotjs with native C++ module for better reliability and performance
- **Direct Windows API Access**: Uses Windows API functions (GetForegroundWindow, SetForegroundWindow, SendInput) for precise control
- **Improved Timing Control**: Custom retry logic and timing management for more reliable clipboard operations
- **Simplified Dependencies**: Eliminated external automation library dependencies
- **Better Error Handling**: More robust error handling and recovery mechanisms

## Future Enhancements

- [ ] Support for more chatbots (Perplexity, Copilot, etc.)
- [ ] Template export/import functionality
- [ ] Keyboard shortcuts for frequently-used templates
- [ ] Interaction history tracking
- [ ] macOS and Linux support
- [ ] Custom chatbot configurations

## License

Proprietary

## Contributing

Feel free to submit issues and enhancement requests!
