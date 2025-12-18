const { contextBridge, ipcRenderer } = require('electron');

// Expose protected methods that allow the renderer process to use
// the ipcRenderer without exposing the entire object
contextBridge.exposeInMainWorld('electronAPI', {
  // Template management
  getTemplates: () => ipcRenderer.invoke('get-templates'),
  addTemplate: (template) => ipcRenderer.invoke('add-template', template),
  updateTemplate: (id, template) => ipcRenderer.invoke('update-template', id, template),
  deleteTemplate: (id) => ipcRenderer.invoke('delete-template', id),
  
  // Clipboard and automation
  getSelectedText: () => ipcRenderer.invoke('get-selected-text'),
  pasteToApp: (text, shouldReplace) => ipcRenderer.invoke('paste-to-app', text, shouldReplace),
  
  // Listener for selected text captured by global hotkey
  onSelectedTextCaptured: (callback) => {
    ipcRenderer.on('selected-text-captured', (event, text) => callback(text));
  },
  
  // Listener for text capture failure
  onTextCaptureFailed: (callback) => {
    ipcRenderer.on('text-capture-failed', () => callback());
  },
  
  // Settings management
  getHotkey: () => ipcRenderer.invoke('get-hotkey'),
  updateHotkey: (newHotkey) => ipcRenderer.invoke('update-hotkey', newHotkey),
  disableHotkey: () => ipcRenderer.invoke('disable-hotkey'),
  enableHotkey: () => ipcRenderer.invoke('enable-hotkey')
});
