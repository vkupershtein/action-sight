const { clipboard } = require('electron');
const robot = require('robotjs');

class ClipboardManager {
  constructor() {
    this.previousClipboard = '';
  }

  /**
   * Captures selected text from any application by:
   * 1. Saving current clipboard content
   * 2. Simulating Ctrl+C to copy selected text (with retries)
   * 3. Reading new clipboard content
   * 4. Restoring previous clipboard content
   * 
   * @returns {Object} { success: boolean, text: string|null }
   */
  captureSelectedText() {
    const maxRetries = 5;
    const retryDelays = [100, 125, 150, 175, 200]; // Progressive delays in ms
    
    try {
      // Save current clipboard content
      this.previousClipboard = clipboard.readText();
      
      // Try multiple times to capture text
      for (let attempt = 0; attempt < maxRetries; attempt++) {
        console.log(`Capture attempt ${attempt + 1}/${maxRetries}`);
        
        // Clear clipboard to detect if new text was copied
        clipboard.writeText('');
        
        // Small delay to ensure clipboard is cleared
        this.sleep(50);
        
        // Simulate Ctrl+C to copy selected text
        robot.keyTap('c', ['control']);
        
        // Wait for clipboard to be updated with progressive delay
        this.sleep(retryDelays[attempt]);
        
        // Read the newly copied text
        const selectedText = clipboard.readText();
        
        // Check if we got text
        if (selectedText && selectedText !== '') {
          console.log(`Successfully captured text on attempt ${attempt + 1}`);
          
          // Restore previous clipboard content
          if (this.previousClipboard) {
            clipboard.writeText(this.previousClipboard);
          }
          
          return { success: true, text: selectedText };
        }
        
        console.log(`Attempt ${attempt + 1} failed, clipboard is empty`);
      }
      
      // All retries failed - restore clipboard
      console.log('All capture attempts failed');
      if (this.previousClipboard) {
        clipboard.writeText(this.previousClipboard);
      }
      
      return { success: false, text: null };
      
    } catch (error) {
      console.error('Error capturing selected text:', error);
      
      // Restore previous clipboard content on error
      if (this.previousClipboard) {
        try {
          clipboard.writeText(this.previousClipboard);
        } catch (e) {
          console.error('Failed to restore clipboard:', e);
        }
      }
      
      return { success: false, text: null };
    }
  }

  /**
   * Pastes text to the previously active window by:
   * 1. Copying text to clipboard
   * 2. Simulating Alt+Tab to switch to previous window
   * 3. Simulating Ctrl+V to paste
   */
  pasteTextToActiveWindow(text) {
    try {
      // Copy text to clipboard
      clipboard.writeText(text);
      
      // Small delay
      this.sleep(100);
      
      // Switch to previous window using Alt+Tab
      robot.keyTap('tab', ['alt']);
      
      // Wait for window to focus
      this.sleep(300);
      
      // Paste using Ctrl+V
      robot.keyTap('v', ['control']);
      
      return true;
    } catch (error) {
      console.error('Error pasting text:', error);
      return false;
    }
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
