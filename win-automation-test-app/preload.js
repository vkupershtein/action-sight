const { contextBridge, ipcRenderer } = require('electron');

console.log('[Preload] Loading preload script...');

// Expose minimal API to renderer process
contextBridge.exposeInMainWorld('electronAPI', {
  // Listen for clipboard data from main process
  onClipboardData(callback) {
    console.log('[Preload] Registering clipboard-data listener');
    ipcRenderer.on('clipboard-data', (event, data) => {
      console.log('[Preload] Received clipboard-data:', {
        textLength: data.text.length,
        sourceHwnd: data.sourceHwnd
      });
      callback(data);
    });
  },

  // Listen for clipboard errors from main process
  onClipboardError(callback) {
    console.log('[Preload] Registering clipboard-error listener');
    ipcRenderer.on('clipboard-error', (event, data) => {
      console.log('[Preload] Received clipboard-error:', data.message);
      callback(data);
    });
  },

  // Send paste-back request to main process
  pasteBack(text, sourceHwnd) {
    console.log('[Preload] Sending paste-back request:', {
      textLength: text.length,
      sourceHwnd: sourceHwnd
    });
    ipcRenderer.send('paste-back', {
      text: text,
      sourceHwnd: sourceHwnd
    });
  }
});

console.log('[Preload] Preload script loaded successfully');
