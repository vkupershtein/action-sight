const { clipboard } = require('electron');
const { execSync } = require('child_process');

const isWindows = process.platform === 'win32';
const native = isWindows ? require('win-automation') : null;

class ClipboardManager {
  constructor() {
    this.previousClipboard = '';
  }

  /**
   * Releases all modifier keys to prevent conflicts with global hotkeys
   * This ensures that modifier keys from the global hotkey don't interfere
   * with the simulated Copy operation
   */
  releaseModifiers() {
    // Native module handles modifier keys internally on Windows
    // No explicit release needed
  }

  /**
   * Captures selected text from any application by:
   * 1. Saving current active window or application name
   * 2. Clearing clipboard
   * 3. Simulating Ctrl+C (Windows) or Cmd+C (macOS)
   * 4. Reading new clipboard content
   * 
   * @returns {Promise<Object>} { success: boolean, text: string|null, sourceHwnd: number|string|null }
   */
  captureSelectedText() {    
    return new Promise((resolve) => {
      let sourceWindowHandle = null;

      if (isWindows) {
        // Capture current foreground window (HWND number)
        try {
          sourceWindowHandle = native.getForegroundWindow();
          console.log('[Clipboard] [Windows] Captured source window handle:', sourceWindowHandle);
        } catch (e) {
          console.error('[Clipboard] [Windows] Failed to capture active window handle:', e);
        }
      } else {
        // Capture current foreground application name (string) on macOS
        try {
          sourceWindowHandle = execSync('osascript -e \'tell application "System Events" to name of first process whose frontmost is true\'', { encoding: 'utf8' }).trim();
          console.log('[Clipboard] [macOS] Captured source application:', sourceWindowHandle);
        } catch (e) {
          console.error('[Clipboard] [macOS] Failed to capture frontmost application name:', e);
        }
      }
      
      // Step 2: Clear clipboard before capturing
      console.log('[Clipboard] Clearing clipboard...');
      clipboard.clear();
      
      // Step 3: Send Copy command
      console.log('[Clipboard] Sending Copy shortcut...');
      if (isWindows) {
        try {
          native.ctrlC();
        } catch (e) {
          console.error('[Clipboard] [Windows] Failed to simulate Ctrl+C:', e);
        }
      } else {
        try {
          execSync('osascript -e \'tell application "System Events" to keystroke "c" using command down\'');
        } catch (e) {
          console.error('[Clipboard] [macOS] Failed to simulate Cmd+C:', e);
        }
      }
      
      // Step 4: Wait for clipboard to be populated, then read it
      setTimeout(() => {
        console.log('[Clipboard] Reading clipboard...');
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
   * Pastes text to source application using native window handle or application name
   */
  pasteTextToSourceWindow(text, sourceHwnd) {
    return new Promise((resolve) => {
      // Copy text to clipboard
      clipboard.writeText(text);

      setTimeout(() => {
        console.log('[Main] Switching to source window/app:', sourceHwnd);
        let setSuccess = false;

        if (isWindows) {
          try {
            setSuccess = native.setForegroundWindow(sourceHwnd);
            console.log('[Main] [Windows] Set foreground result:', setSuccess);
          } catch (e) {
            console.error('[Main] [Windows] Failed to set foreground window:', e);
          }
        } else {
          if (sourceHwnd) {
            try {
              execSync(`osascript -e 'tell application "System Events" to set frontmost of process "${sourceHwnd.replace(/"/g, '\\"')}" to true'`);
              setSuccess = true;
              console.log('[Main] [macOS] Brought application to front:', sourceHwnd);
            } catch (e) {
              console.error('[Main] [macOS] Failed to bring application to front:', e);
            }
          } else {
            console.log('[Main] [macOS] No source application captured; relying on OS default focus restoration.');
            setSuccess = true;
          }
        }

        setTimeout(() => {
          console.log('[Main] Sending Paste shortcut...');
          if (isWindows) {
            try {
              native.ctrlV();
            } catch (e) {
              console.error('[Main] [Windows] Failed to simulate Ctrl+V:', e);
            }
          } else {
            try {
              execSync('osascript -e \'tell application "System Events" to keystroke "v" using command down\'');
            } catch (e) {
              console.error('[Main] [macOS] Failed to simulate Cmd+V:', e);
            }
          }

          setTimeout(() => {
            console.log('[Main] Clearing clipboard after paste...');
            clipboard.clear();
            console.log('[Main] Clipboard cleared');
            console.log('[Main] Paste sequence complete!');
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
