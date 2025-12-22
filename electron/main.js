const { app, BrowserWindow, globalShortcut, clipboard, ipcMain, Tray, Menu, shell, webContents } = require('electron');
const path = require('path');
const Database = require('./database');
const ClipboardManager = require('./clipboard');
const WorkflowManager = require('./workflow-manager');

if (require('electron-squirrel-startup')) app.quit();

let mainWindow;
let db;
let clipboardManager;
let workflowManager;
let tray = null;
let currentHotkey = null;
let originalBounds = null;

// Set dev mode environment variable for preload script
if (process.argv.includes('--dev')) {
  process.env.IS_DEV_MODE = 'true';
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    show: true, // Start hidden, show only when user requests it
    icon: path.join(__dirname, '../assets/icon.ico'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
      webviewTag: true
    }
  });

  // Remove the default menu bar
  mainWindow.setMenu(null);

  mainWindow.loadFile('src/renderer/index.html');

  // Don't show automatically - will be shown via tray or "Continue in Chatbot" action
  // mainWindow.once('ready-to-show', () => {
  //   mainWindow.show();
  // });

  // Open DevTools in development mode
  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools();
  }

  originalBounds = mainWindow.getBounds();

  mainWindow.on('minimize', (e) => {
    e.preventDefault();
    mainWindow.restore();
    mainWindow.close();                
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  
  // Prevent window from being destroyed when closed, just hide it
  mainWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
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
    if (workflowManager) {
      // Capture selected text from any application (with retry mechanism)
      const result = clipboardManager.captureSelectedText();

      if (result.success) {
        // Start the new modal workflow
        workflowManager.startWorkflow(result.text);
      } else {
        // If capture failed, still show template selector (user can paste manually)
        console.log('[Hotkey] Text capture failed, showing template selector anyway');
        workflowManager.startWorkflow('');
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

function createTray() {
  const { nativeImage } = require('electron');
  
  // Create tray icon (you'll need to add an icon file)
  // For now using a simple approach - you can add a proper icon later
  const iconPath = path.join(__dirname, '../assets/icon.ico'); // You'll need to create this
  
  try {
    tray = new Tray(iconPath);
  } catch (error) {
    console.log('[Tray] Icon not found, using default');
    // Fallback: create tray without icon or skip
    // On Windows, we can create empty tray
    tray = new Tray(nativeImage.createEmpty());
  }
  
  const contextMenu = Menu.buildFromTemplate([
    { 
      label: 'Show PromptCatcher', 
      click: () => {
        if (mainWindow) {
          if (mainWindow.isMinimized()) mainWindow.restore();                   
          mainWindow.show();
          mainWindow.setPosition(originalBounds.x, originalBounds.y);
          mainWindow.focus();
        }
      }
    },
    { type: 'separator' },
    { 
      label: 'Quit', 
      click: () => {
        app.isQuitting = true;
        app.quit();
      }
    }
  ]);
  
  tray.setToolTip('PromptCatcher - AI Text Assistant');
  tray.setContextMenu(contextMenu);
  
  // Double-click to show main window
  tray.on('double-click', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();          
      mainWindow.show();
      mainWindow.setPosition(originalBounds.x, originalBounds.y);
      mainWindow.focus();
    }
  });
}

app.setAppUserModelId("com.squirrel.PromptCatcher.PromptCatcher");

app.whenReady().then(() => {
  // Initialize database
  db = new Database(path.join(app.getPath('userData'), 'prompts.db'));
  
  // Initialize clipboard manager
  clipboardManager = new ClipboardManager();

  createWindow();
  
  // Initialize workflow manager
  workflowManager = new WorkflowManager(mainWindow, db, clipboardManager);
  
  registerGlobalHotkeys();
  
  // Create tray icon
  createTray();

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
  // Cleanup workflow manager
  if (workflowManager) {
    workflowManager.cleanup();
  }
  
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

// ============= NEW WORKFLOW IPC HANDLERS =============

// Template selector: template selected
ipcMain.handle('template-selected', async (event, template, capturedText) => {
  if (workflowManager) {
    workflowManager.onTemplateSelected(template, capturedText);
  }
  return true;
});

// Template selector: selection cancelled
ipcMain.handle('template-selection-cancelled', async () => {
  if (workflowManager) {
    workflowManager.onTemplateSelectionCancelled();
  }
  return true;
});

// Main window: response ready from background processing
ipcMain.handle('response-ready', async (event, responseText) => {
  if (workflowManager) {
    workflowManager.onResponseReady(responseText);
  }
  return true;
});

// Main window: response update for streaming
ipcMain.handle('response-update', async (event, responseText) => {
  if (workflowManager) {
    workflowManager.onResponseUpdate(responseText);
  }
  return true;
});

// Main window: response completion
ipcMain.handle('response-complete', async (event) => {
  if (workflowManager) {
    workflowManager.onResponseComplete();
  }
  return true;
});

// Response review: replace text and close
ipcMain.handle('replace-text-and-close', async (event, text) => {
  if (workflowManager) {
    workflowManager.onReplaceTextAndClose(text);
  }
  return true;
});

// Response review: open main window
ipcMain.handle('open-main-window', async () => {
  if (workflowManager) {
    workflowManager.onOpenMainWindow();
  }
  return true;
});

// Response review: close without action
ipcMain.handle('close-response-review', async () => {
  if (workflowManager) {
    workflowManager.onCloseResponseReview();
  }
  return true;
});

ipcMain.handle('prompt-send-failed', async (event, error) => {
  if (workflowManager) {
    workflowManager.onPromptSendFailed(error);
  }
  return true;
});

// Handler for loading indicator cancelled
ipcMain.handle('loading-indicator-cancelled', async () => {
  if (workflowManager) {
    workflowManager.onLoadingIndicatorCancelled();
  }
  return true;
});

// Handler for setting up webview window open handler
ipcMain.on('webview-dom-ready', (_, id) => {
  const wc = webContents.fromId(id);
  wc.setWindowOpenHandler(({ url }) => {
    const protocol = (new URL(url)).protocol;
    if (['https:', 'http:'].includes(protocol)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'deny' };
  });
});
