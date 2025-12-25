const { app, BrowserWindow, globalShortcut, ipcMain, clipboard } = require('electron');
const path = require('path');
const native = require('./win-native/build/Release/win_automation.node');

let mainWindow;
let sourceWindowHandle = null;

function createWindow() {
  console.log('[Main] Creating window...');
  
  mainWindow = new BrowserWindow({
    width: 400,
    height: 300,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.loadFile('index.html');
  
  console.log('[Main] Window created');
}

// Register global shortcut
function registerShortcut() {
  console.log('[Main] Registering Ctrl+Shift+Space shortcut...');
  
  const ret = globalShortcut.register('Ctrl+Shift+Space', () => {
    console.log('[Main] ============================================');
    console.log('[Main] Ctrl+Shift+Space pressed!');
    
    // Step 1: Capture current foreground window
    sourceWindowHandle = native.getForegroundWindow();
    console.log('[Main] Step 1: Captured source window handle:', sourceWindowHandle);
    
    // Step 2: Clear clipboard before capturing
    console.log('[Main] Step 2: Clearing clipboard...');
    clipboard.clear();
    console.log('[Main] Clipboard cleared');
    
    // Step 3: Send Ctrl+C to copy from the current window
    console.log('[Main] Step 3: Sending Ctrl+C...');
    native.ctrlC();
    
    // Step 4: Wait for clipboard to be populated, then read it
    setTimeout(() => {
      console.log('[Main] Step 4: Reading clipboard...');
      const clipboardText = clipboard.readText();
      console.log('[Main] Clipboard content length:', clipboardText.length);
      
      if (clipboardText.length === 0) {
        console.error('[Main] ERROR: Clipboard is empty! Ctrl+C may have failed or no text was selected.');
        console.log('[Main] ============================================');
        
        // Show window with error message
        mainWindow.show();
        mainWindow.focus();
        
        mainWindow.webContents.send('clipboard-error', {
          message: 'Не удалось скопировать текст. Убедитесь, что текст выделен в окне источника.',
          sourceHwnd: sourceWindowHandle
        });
        return;
      }
      
      console.log('[Main] Clipboard content preview:', clipboardText.substring(0, 100));
      
      // Step 5: Show our window and send the captured data
      console.log('[Main] Step 5: Showing Electron window with captured text...');
      mainWindow.show();
      mainWindow.focus();
      
      mainWindow.webContents.send('clipboard-data', {
        text: clipboardText,
        sourceHwnd: sourceWindowHandle
      });
      
      console.log('[Main] Capture sequence complete!');
      console.log('[Main] ============================================');
    }, 200);
  });

  if (!ret) {
    console.error('[Main] Failed to register shortcut!');
  } else {
    console.log('[Main] Shortcut registered successfully');
  }
}

// Handle paste back request from renderer
ipcMain.on('paste-back', (event, data) => {
  console.log('[Main] ============================================');
  console.log('[Main] Paste-back requested');
  console.log('[Main] Text to paste length:', data.text.length);
  console.log('[Main] Target window handle:', data.sourceHwnd);
  
  // Step 1: Write text to clipboard
  console.log('[Main] Step 1: Writing to clipboard...');
  clipboard.writeText(data.text);
  
  // Step 2: Hide our window first
  console.log('[Main] Step 2: Hiding Electron window...');
  mainWindow.hide();
  
  // Step 3: Switch to source window
  setTimeout(() => {
    console.log('[Main] Step 3: Switching to source window...');
    const setSuccess = native.setForegroundWindow(data.sourceHwnd);
    console.log('[Main] Set foreground result:', setSuccess);
    
    // Step 4: Send Ctrl+V
    setTimeout(() => {
      console.log('[Main] Step 4: Sending Ctrl+V...');
      native.ctrlV();
      
      // Step 5: Clear clipboard after paste
      setTimeout(() => {
        console.log('[Main] Step 5: Clearing clipboard after paste...');
        clipboard.clear();
        console.log('[Main] Clipboard cleared');
        
        console.log('[Main] Paste sequence complete!');
        console.log('[Main] ============================================');
      }, 100);
    }, 150);
  }, 100);
});

app.whenReady().then(() => {
  console.log('[Main] App ready!');
  createWindow();
  registerShortcut();
});

app.on('window-all-closed', () => {
  console.log('[Main] All windows closed');
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  console.log('[Main] Unregistering all shortcuts...');
  globalShortcut.unregisterAll();
});

console.log('[Main] Main.js loaded');
