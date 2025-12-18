const { app, BrowserWindow, globalShortcut, clipboard, ipcMain } = require('electron');
const path = require('path');
const Database = require('./database');
const ClipboardManager = require('./clipboard');

let mainWindow;
let db;
let clipboardManager;
let currentHotkey = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
      webviewTag: true
    }
  });

  mainWindow.loadFile('src/renderer/index.html');

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // Open DevTools in development mode
  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools();
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerGlobalHotkeys() {
  // Get hotkey from database
  const hotkey = db.getSetting('global_hotkey') || 'CommandOrControl+D';
  
  // Unregister previous hotkey if exists
  if (currentHotkey) {
    globalShortcut.unregister(currentHotkey);
  }
  
  // Register the global hotkey
  const ret = globalShortcut.register(hotkey, () => {
    if (mainWindow) {
      // Capture selected text from any application (with retry mechanism)
      const result = clipboardManager.captureSelectedText();

      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }      
      mainWindow.show();
      mainWindow.focus(); 

      if (result.success) {
        mainWindow.webContents.send('selected-text-captured', result.text);
      } else {
        // Notify UI that capture failed
        mainWindow.webContents.send('text-capture-failed');
      }
    }
  });

  if (ret) {
    currentHotkey = hotkey;
    console.log('Global hotkey registered:', hotkey);
  } else {
    console.log('Failed to register global hotkey:', hotkey);
    currentHotkey = null;
  }
  
  return ret;
}

app.whenReady().then(() => {
  // Initialize database
  db = new Database(path.join(app.getPath('userData'), 'prompts.db'));
  
  // Initialize clipboard manager
  clipboardManager = new ClipboardManager();

  createWindow();
  registerGlobalHotkeys();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  // Unregister all global hotkeys
  globalShortcut.unregisterAll();
  
  // Close database
  if (db) {
    db.close();
  }
});

// IPC handlers for template management
ipcMain.handle('get-templates', async () => {
  return db.getAllTemplates();
});

ipcMain.handle('add-template', async (event, template) => {
  return db.addTemplate(template);
});

ipcMain.handle('update-template', async (event, id, template) => {
  return db.updateTemplate(id, template);
});

ipcMain.handle('delete-template', async (event, id) => {
  return db.deleteTemplate(id);
});

// Handler for pasting text back to the original application
ipcMain.handle('paste-to-app', async (event, text, shouldReplace) => {
  if (shouldReplace) {
    clipboardManager.pasteTextToActiveWindow(text);
  }
  return true;
});

// Handler for getting selected text on demand
ipcMain.handle('get-selected-text', async () => {
  const result = clipboardManager.captureSelectedText();
  return result; // Returns { success: boolean, text: string|null }
});

// Settings handlers
ipcMain.handle('get-hotkey', async () => {
  return db.getSetting('global_hotkey') || 'CommandOrControl+D';
});

ipcMain.handle('update-hotkey', async (event, newHotkey) => {
  try {
    // Validate the hotkey format (basic validation)
    if (!newHotkey || typeof newHotkey !== 'string') {
      return { success: false, error: 'Invalid hotkey format' };
    }
    
    // Try to register the new hotkey
    const oldHotkey = currentHotkey;
    
    // Unregister old hotkey
    if (currentHotkey) {
      globalShortcut.unregister(currentHotkey);
      currentHotkey = null;
    }
    
    // Try to register new hotkey
    const ret = globalShortcut.register(newHotkey, () => {
      if (mainWindow) {
        const result = clipboardManager.captureSelectedText();

        if (mainWindow.isMinimized()) {
          mainWindow.restore();
        }      
        mainWindow.show();
        mainWindow.focus(); 

        if (result.success) {
          mainWindow.webContents.send('selected-text-captured', result.text);
        } else {
          mainWindow.webContents.send('text-capture-failed');
        }
      }
    });
    
    if (ret) {
      // Registration successful, save to database
      currentHotkey = newHotkey;
      db.setSetting('global_hotkey', newHotkey);
      console.log('Hotkey updated successfully:', newHotkey);
      return { success: true, hotkey: newHotkey };
    } else {
      // Registration failed, restore old hotkey
      console.log('Failed to register new hotkey, restoring old one');
      if (oldHotkey) {
        registerGlobalHotkeys();
      }
      return { success: false, error: 'Failed to register hotkey. It may already be in use by another application.' };
    }
  } catch (error) {
    console.error('Error updating hotkey:', error);
    // Try to restore old hotkey
    if (currentHotkey) {
      registerGlobalHotkeys();
    }
    return { success: false, error: error.message };
  }
});

// Handler to temporarily disable global hotkey (e.g., while recording new hotkey)
ipcMain.handle('disable-hotkey', async () => {
  try {
    if (currentHotkey) {
      globalShortcut.unregister(currentHotkey);
      console.log('Hotkey temporarily disabled:', currentHotkey);
    }
    return { success: true };
  } catch (error) {
    console.error('Error disabling hotkey:', error);
    return { success: false, error: error.message };
  }
});

// Handler to re-enable global hotkey
ipcMain.handle('enable-hotkey', async () => {
  try {
    registerGlobalHotkeys();
    console.log('Hotkey re-enabled');
    return { success: true };
  } catch (error) {
    console.error('Error enabling hotkey:', error);
    return { success: false, error: error.message };
  }
});
