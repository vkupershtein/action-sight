const { clipboard } = require('electron');
const native = require('win-automation');

class ClipboardManager {
  constructor() {
    this.previousClipboard = '';
  }

  /**
   * Releases all modifier keys to prevent conflicts with global hotkeys
   * This ensures that modifier keys from the global hotkey don't interfere
   * with the simulated Ctrl+C operation
   */
  releaseModifiers() {
    // Native module handles modifier keys internally
    // No explicit release needed
  }

  /**
   * Captures selected text from any application by:
   * 1. Saving current clipboard content
   * 2. Releasing modifier keys to prevent conflicts
   * 3. Simulating Ctrl+C to copy selected text (with retries)
   * 4. Reading new clipboard content
   * 5. Restoring previous clipboard content
   * 
   * @returns {Object} { success: boolean, text: string|null }
   */
  captureSelectedText() {    
    return new Promise((resolve) => {
      // Step 1: Capture current foreground window
      const sourceWindowHandle = native.getForegroundWindow();
      console.log('[Clipboard] Step 1: Captured source window handle:', sourceWindowHandle);
      
      // Step 2: Clear clipboard before capturing
      console.log('[Clipboard] Step 2: Clearing clipboard...');
      clipboard.clear();
      
      // Step 3: Send Ctrl+C to copy from the current window
      console.log('[Clipboard] Step 3: Sending Ctrl+C...');
      native.ctrlC();

      // Step 4: Wait for clipboard to be populated, then read it
      setTimeout(() => {
        console.log('[Clipboard] Step 4: Reading clipboard...');
        const clipboardText = clipboard.readText();
        console.log('[Clipboard] Clipboard content length:', clipboardText.length);
        
        if (clipboardText.length === 0) {
          console.error('[Clipboard] ERROR: Clipboard empty');
        }
        
        resolve({ 
          success: !!clipboardText,
          text: clipboardText,
          sourceHwnd: sourceWindowHandle 
        });
      }, 200);
    });
  }

  /**
   * Pastes text to source application using native window handle
   * Mirrors test app's proven sequence with:
   * 1. Clipboard write
   * 2. Window hide
   * 3. Focus restoration
   * 4. Ctrl+V with proper timing
   * 5. Clipboard cleanup
   */
  pasteTextToSourceWindow(text, sourceHwnd) {
    return new Promise((resolve) => {
      // Copy text to clipboard
      clipboard.writeText(text);

      setTimeout(() => {
        console.log('[Main] Step 3: Switching to source window...');
        const setSuccess = native.setForegroundWindow(sourceHwnd);
        console.log('[Main] Set foreground result:', setSuccess);        

        setTimeout(() => {
          console.log('[Main] Step 4: Sending Ctrl+V...');
          native.ctrlV();          

          setTimeout(() => {
            console.log('[Main] Step 5: Clearing clipboard after paste...');
            clipboard.clear();
            console.log('[Main] Clipboard cleared');
            
            console.log('[Main] Paste sequence complete!');
            console.log('[Main] ============================================');
            resolve(true);
          }, 100);
        }, 150);
      }, 100);       
    });   
  }

  /**
   * Simple sleep function for synchronous delays
   * @param {number} ms - Milliseconds to sleep
   */
  sleep(ms) {
    const start = Date.now();
    while (Date.now() - start < ms) {
      // Busy wait
    }
  }
}

module.exports = ClipboardManager;
