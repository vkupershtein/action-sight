# Debugging Guide for PromptCatcher

## What Was Fixed

### 1. String Escaping Bug ✅
**Problem**: Manual string escaping only handled quotes and newlines, causing script failures with special characters (backslashes, tabs, etc.)

**Solution**: Replaced manual escaping with `JSON.stringify()`:
```javascript
// OLD (broken):
const escapedPrompt = promptText.replace(/"/g, '\\"').replace(/\n/g, '\\n');

// NEW (fixed):
const escapedPrompt = JSON.stringify(promptText).slice(1, -1);
```

### 2. WebView DevTools Support ✅
**Added**: Automatic DevTools opening for debugging the webview
```javascript
chatbotWebview.addEventListener('dom-ready', () => {
  chatbotWebview.openDevTools();
});
```

### 3. Console Logging ✅
**Added**: 
- Webview console messages now appear in main console with `[WebView Console]` prefix
- All injected scripts now include comprehensive logging
- Return values from scripts show success/failure status

### 4. Better Error Handling ✅
**Improvements**:
- Scripts return `{ success: true/false, error: '...' }` objects
- User-friendly notifications show what went wrong
- Multiple fallback selectors for finding input fields

## How to Debug

### 1. View Main App Console
Press `F12` or `Ctrl+Shift+I` to open DevTools for the main renderer process.

### 2. View WebView Console
The webview DevTools will automatically open when the chatbot page loads. You'll see:
- Script execution logs
- Element finding attempts
- Button click events
- Any errors that occur

### 3. Console Messages You'll See

**In Main Console:**
```
Selected template: {id: 1, name: "...", ...}
Prompt text: Your prompt here...
Generated script length: 1234
[WebView Console] log: ChatGPT script starting... (line 3)
[WebView Console] log: Found textarea: TEXTAREA (line 8)
Script execution result: {success: true, message: "Prompt inserted"}
```

**In WebView Console:**
```
ChatGPT script starting...
Found textarea: TEXTAREA
Set textarea value
Dispatched input events
Found send button: true
Clicked send button
```

### 4. Troubleshooting

#### "Could not find input field"
- Make sure you're logged into the chatbot website
- Wait for the page to fully load before sending prompts
- Check if the chatbot UI has changed (may need selector updates)

#### Text not appearing in textarea
- Check WebView console for "Set textarea value" message
- Verify the textarea element was found correctly
- ChatGPT/Claude UI may have changed - selectors might need updating

#### Send button not clicking
- Look for "Found send button: true/false" in console
- The button might be disabled (not enough text, rate limit, etc.)
- UI may have changed - check button selectors

## Selector Updates

If a chatbot UI changes, update selectors in `getChatbotScript()`:

### ChatGPT:
```javascript
const textarea = document.querySelector('#prompt-textarea') || 
                document.querySelector('textarea[placeholder*="Message"]') ||
                document.querySelector('div[contenteditable="true"]');
```

### Claude/Gemini:
```javascript
const textarea = document.querySelector('div[contenteditable="true"]') ||
                document.querySelector('textarea');
```

## Testing Tips

1. **Test with simple text first**: Use "Hello" to verify basic functionality
2. **Test with special characters**: Try text with quotes, backslashes, newlines
3. **Check each chatbot**: ChatGPT, Claude, and Gemini may behave differently
4. **Monitor both consoles**: Main app AND webview DevTools

## Disabling DevTools Auto-Open

If you want to disable automatic DevTools opening (after debugging), comment out this line in `app.js`:

```javascript
chatbotWebview.addEventListener('dom-ready', () => {
  console.log('WebView loaded');
  // chatbotWebview.openDevTools();  // <-- Comment this out
});
```

You can still right-click and manually inspect the webview when needed.
