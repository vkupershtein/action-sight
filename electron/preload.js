const { contextBridge, ipcRenderer } = require('electron');

// Expose protected methods that allow the renderer process to use
// the ipcRenderer without exposing the entire object
// Evaluate dev mode status at load time from environment variable set by main process
const IS_DEV_MODE = process.env.IS_DEV_MODE === 'true';

contextBridge.exposeInMainWorld('electronAPI', {
  // Development mode detection (exposed as constant, not function)
  isDevMode: IS_DEV_MODE,
  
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
  enableHotkey: () => ipcRenderer.invoke('enable-hotkey'),
  
  // ============= NEW WORKFLOW API =============
  
  // Template Selector Window
  templateSelected: (template, capturedText) => ipcRenderer.invoke('template-selected', template, capturedText),
  templateSelectionCancelled: () => ipcRenderer.invoke('template-selection-cancelled'),
  
  // Main Window - Background Processing
  onProcessTemplateBackground: (callback) => {
    ipcRenderer.on('process-template-background', (event, data) => callback(data));
  },
  responseReady: (responseText) => ipcRenderer.invoke('response-ready', responseText),
  
  // Response Review Window
  replaceTextAndClose: (text) => ipcRenderer.invoke('replace-text-and-close', text),
  openMainWindow: () => ipcRenderer.invoke('open-main-window'),
  closeResponseReview: () => ipcRenderer.invoke('close-response-review'),

  promptSendFailed: (error) => ipcRenderer.invoke('prompt-send-failed', error),

  // Loading Indicator
  loadingIndicatorCancelled: () => ipcRenderer.invoke('loading-indicator-cancelled'),

  // Monitoring control
  onStopMonitoring: (callback) => {
    ipcRenderer.on('stop-monitoring', () => callback());
  },

  // ============= STREAMING RESPONSE API =============
  
  // Send streaming updates from monitor to main process
  responseUpdate: (responseText) => ipcRenderer.invoke('response-update', responseText),
  
  // Send completion signal from main to response review
  responseComplete: () => ipcRenderer.invoke('response-complete'),
  
  // Listen for streaming updates in response review
  onResponseUpdate: (callback) => {
    ipcRenderer.on('response-update', (event, responseText) => callback(responseText));
  },
  
  // Listen for completion signal in response review
  onResponseComplete: (callback) => {
    ipcRenderer.on('response-complete', () => callback());
  },

  // ============= EXTERNAL LINK HANDLING API =============
  
  // Send webview DOM ready event to main process
  webviewDomReady: (id) => ipcRenderer.send('webview-dom-ready', id) 

});
