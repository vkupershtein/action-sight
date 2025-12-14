# PromptCatcher

A desktop application that allows you to apply pre-created prompt templates to selected text from any application and get responses from web chatbots (ChatGPT, Claude, Gemini) through an embedded WebView.

## Features

- 🔥 **Global Hotkey**: Press `Ctrl+Alt+Space` to activate the app with selected text
- 📝 **Template System**: Create, edit, and manage prompt templates with placeholders
- 🤖 **Multi-Chatbot Support**: Works with ChatGPT, Claude, and Gemini (web versions)
- 🔄 **Auto-Replace**: Automatically replace selected text with chatbot response
- 🎨 **Clean UI**: Minimalistic dark-themed interface
- 💾 **Local Storage**: All templates stored locally in SQLite database

## Requirements

- Windows 10/11
- Node.js 16.x or higher
- Internet connection (for chatbot web interfaces)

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

1. Click the **"+ New"** button in the sidebar
2. Enter a template name (e.g., "Improve Text")
3. Write your prompt with `{{input}}` as placeholder for selected text
4. Select the chatbot (ChatGPT, Claude, or Gemini)
5. Check "Automatically replace selected text" if you want auto-replacement
6. Click **"Save"**

### Using a Template

1. Select text in any application (browser, Word, notepad, etc.)
2. Press `Ctrl+Alt+Space` - the app will open with your selected text
3. Click on a template from the sidebar
4. Click **"Send to Chatbot"**
5. The prompt will be sent to the chatbot in the WebView
6. If auto-replace is enabled, the response will automatically replace your original text

### Manual Usage

- **Refresh Text**: Click to manually capture selected text from clipboard
- **Edit Template**: Click the ✎ icon on any template
- **Delete Template**: Click the 🗑 icon on any template
- **Change URL**: Modify the chatbot URL and click "Load"

## Important Notes

⚠️ **Authentication Required**: You must be logged in to the chatbot websites (ChatGPT, Claude, Gemini) in the embedded browser. The app uses the web versions, not APIs.

⚠️ **RobotJS Installation**: The `robotjs` package requires build tools:
- On Windows, you may need to install [Windows Build Tools](https://github.com/felixrieseberg/windows-build-tools)
- If installation fails, try: `npm install --global windows-build-tools`

⚠️ **Auto-Replace Timing**: The auto-replace feature waits 8 seconds for the chatbot to respond. This may need adjustment based on response speed.

## Troubleshooting

### "Failed to register global hotkey"
- Make sure no other application is using `Ctrl+Alt+Space`
- Try restarting the application

### "Could not find input field" error
- Make sure you're logged in to the chatbot
- The chatbot UI may have changed - you might need to update the selectors in `app.js`

### RobotJS won't install
- Install Windows Build Tools: `npm install --global windows-build-tools`
- Make sure you have Python 2.7 installed
- Try using npm instead of yarn

### WebView not loading
- Check your internet connection
- Make sure the URL is correct
- Try clicking "Load" button again

## Architecture

```
prompt-catcher/
├── electron/
│   ├── main.js          # Main Electron process
│   ├── preload.js       # IPC bridge
│   ├── database.js      # SQLite database management
│   └── clipboard.js     # Clipboard and automation
├── src/renderer/
│   ├── index.html       # Main UI
│   ├── app.js           # UI logic and chatbot adapters
│   └── styles.css       # Styling
└── package.json
```

## Technology Stack

- **Electron** - Desktop application framework
- **SQLite** (better-sqlite3) - Local database
- **RobotJS** - Keyboard/mouse automation
- **WebView** - Embedded browser for chatbots

## Future Enhancements

- [ ] Support for more chatbots
- [ ] Better response detection
- [ ] Keyboard shortcuts for templates
- [ ] Export/import templates
- [ ] History of interactions
- [ ] macOS and Linux support
- [ ] Custom chatbot configurations

## License

MIT

## Contributing

Feel free to submit issues and enhancement requests!
