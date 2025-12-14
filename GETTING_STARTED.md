# Getting Started with PromptCatcher

## Quick Start

1. **Install dependencies** (already done):
   ```bash
   npm install
   npx electron-rebuild
   ```

2. **Run the application**:
   ```bash
   npm start
   ```

## First Time Setup

### 1. Login to Chatbot
When the app starts, you'll see a WebView showing ChatGPT (https://chatgpt.com/). 
- **Important**: You must be logged in to the chatbot in this WebView.
- The app uses your existing web session - no API keys needed.
- You can change the URL to use Claude or Gemini instead.

### 2. Create Your First Template
1. Click **"+ New"** button in the left sidebar
2. Fill in the form:
   - **Name**: e.g., "Improve Text"
   - **Prompt**: e.g., "Please improve the following text:\n\n{{input}}"
   - **Chatbot**: Select "chatgpt" (or another)
   - **Auto-replace**: Check if you want automatic replacement
3. Click **Save**

### 3. Test the Global Hotkey
1. Open any application (Notepad, browser, Word, etc.)
2. Select some text
3. Press **Ctrl+Alt+Space**
4. The PromptCatcher window should appear with your selected text

### 4. Use a Template
1. With text selected, click on a template from the sidebar
2. Click **"Send to Chatbot"**
3. Watch as the prompt is automatically sent to the chatbot
4. If auto-replace is enabled, the response will be pasted back after ~8 seconds

## Tips

- **Pre-included Templates**: The app includes two sample templates to get you started
- **Edit Templates**: Click the ✎ icon on any template to modify it
- **Manual Text Capture**: Use "Refresh Text" button to manually capture clipboard content
- **Multiple Chatbots**: You can create different templates for different chatbots
- **Placeholder**: Always use `{{input}}` in your prompt where you want the selected text to appear

## Troubleshooting

### App won't start
- Make sure you ran `npx electron-rebuild` after installing
- Check that no other app is using Ctrl+Alt+Space hotkey

### Hotkey not working
- Try running the app as Administrator
- Restart the application

### "Could not find input field" error
- Make sure you're logged in to the chatbot
- The chatbot might have changed their UI - you may need to update selectors in `src/renderer/app.js`

### Auto-replace not working
- Check that you have "Auto-replace" enabled in template settings
- The timing might need adjustment (currently 8 seconds wait)
- Make sure RobotJS was compiled correctly

## Development Mode

Run with DevTools enabled:
```bash
npm run dev
```

This will open the app with Chrome DevTools for debugging.

## Architecture Notes

- **Templates**: Stored in SQLite database in your user data folder
- **WebView**: Uses Electron's built-in webview for chatbot interface
- **Automation**: RobotJS handles keyboard simulation for text capture and pasting
- **Global Hotkeys**: Electron's globalShortcut API

## Next Steps

1. Customize the sample templates or create your own
2. Try different chatbots (Claude, Gemini)
3. Adjust auto-replace timing if needed
4. Report any issues or suggest improvements

Enjoy using PromptCatcher! 🚀
