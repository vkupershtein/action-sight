const { app, BrowserWindow, globalShortcut, clipboard, ipcMain } = require('electron');
const path = require('path');
const Database = require('./database');
const ClipboardManager = require('./clipboard');

let mainWindow;
let db;
let clipboardManager;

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
  // Global hotkey Ctrl+Alt+Space to activate the app
  const ret = globalShortcut.register('CommandOrControl+Alt+Space', () => {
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

  if (!ret) {
    console.log('Failed to register global hotkey');
  }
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
    // Hide window after pasting
    setTimeout(() => {
      if (mainWindow) {
        mainWindow.hide();
      }
    }, 500);
  }
  return true;
});

// Handler for getting selected text on demand
ipcMain.handle('get-selected-text', async () => {
  const result = clipboardManager.captureSelectedText();
  return result; // Returns { success: boolean, text: string|null }
});
