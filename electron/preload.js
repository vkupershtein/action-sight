const { contextBridge, ipcRenderer } = require('electron');

// Expose protected methods that allow the renderer process to use
// the ipcRenderer without exposing the entire object
// Evaluate mode flags at load time from environment variables set by main process
const IS_DEV_MODE = process.env.IS_DEV_MODE === 'true';
const IS_DEBUG_LOG = process.env.IS_DEBUG_LOG === 'true';

contextBridge.exposeInMainWorld('electronAPI', {
  // Development mode detection (exposed as constant, not function)
  isDevMode: IS_DEV_MODE,
  isDebugLogEnabled: IS_DEBUG_LOG,

  // Logging (renderer -> main). Main will persist logs to file when debug is enabled.
  logToMain: (level, message, meta) => ipcRenderer.send('renderer-log', {
    level,
    message,
    meta,
    ts: Date.now()
  }),
  
  // Template management
  getTemplates: () => ipcRenderer.invoke('get-templates'),
  addTemplate: (template) => ipcRenderer.invoke('add-template', template),
  updateTemplate: (id, template) => ipcRenderer.invoke('update-template', id, template),
  deleteTemplate: (id) => ipcRenderer.invoke('delete-template', id),
 
  // Listener for selected text captured by global hotkey
  onSelectedTextCaptured: (callback) => {
    ipcRenderer.on('selected-text-captured', (event, text) => callback(text));
  },
  
  // Listener for text capture failure
  onTextCaptureFailed: (callback) => {
    ipcRenderer.on('text-capture-failed', () => callback());
  },
  
  // Platform & Window Control
  platform: process.platform,
  minimizeWindow: () => ipcRenderer.send('window-minimize'),
  maximizeWindow: () => ipcRenderer.send('window-maximize'),
  closeWindow: () => ipcRenderer.send('window-close'),
  isWindowMaximized: () => ipcRenderer.invoke('is-window-maximized'),
  onWindowMaximizeStateChanged: (callback) => {
    ipcRenderer.on('window-maximize-state-changed', (_event, isMaximized) => callback(isMaximized));
  },

  // Settings management
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  getAppUpdateStatus: () => ipcRenderer.invoke('app-update-get-status'),
  checkForAppUpdates: (options) => ipcRenderer.invoke('app-update-check', options),
  downloadAppUpdate: () => ipcRenderer.invoke('app-update-download'),
  installAppUpdate: () => ipcRenderer.invoke('app-update-install'),
  openAppUpdateReleases: () => ipcRenderer.invoke('app-update-open-releases'),
  skipAppUpdateVersion: (version) => ipcRenderer.invoke('app-update-skip-version', version),
  onAppUpdateStatusChanged: (callback) => {
    ipcRenderer.on('app-update-status-changed', (_event, payload) => callback(payload));
  },
  getHotkey: () => ipcRenderer.invoke('get-hotkey'),
  updateHotkey: (newHotkey) => ipcRenderer.invoke('update-hotkey', newHotkey),
  disableHotkey: () => ipcRenderer.invoke('disable-hotkey'),
  enableHotkey: () => ipcRenderer.invoke('enable-hotkey'),
  getLaunchAtLogin: () => ipcRenderer.invoke('get-launch-at-login'),
  setLaunchAtLogin: (enabled) => ipcRenderer.invoke('set-launch-at-login', enabled),
  getAppTheme: () => ipcRenderer.invoke('get-app-theme'),
  setAppTheme: (theme) => ipcRenderer.invoke('set-app-theme', theme),
  getUsageDisplaySettings: () => ipcRenderer.invoke('get-usage-display-settings'),
  setUsageDisplaySettings: (patch) => ipcRenderer.invoke('set-usage-display-settings', patch),
  resolveToolApproval: (decision) => ipcRenderer.invoke('resolve-tool-approval', decision),
  getToolApprovalSettings: () => ipcRenderer.invoke('get-tool-approval-settings'),
  setToolApprovalSettings: (patch) => ipcRenderer.invoke('set-tool-approval-settings', patch),
  resetBlockedFilePatterns: () => ipcRenderer.invoke('reset-blocked-file-patterns'),
  onToolApprovalSettingsChanged: (callback) => {
    ipcRenderer.on('tool-approval-settings-changed', (_event, settings) => callback(settings));
  },
  onToolLifecycleEvent: (callback) => {
    ipcRenderer.on('tool-lifecycle-event', (_event, payload) => callback(payload));
  },
  getSyncStatus: () => ipcRenderer.invoke('sync-get-status'),
  connectGoogleSync: () => ipcRenderer.invoke('sync-connect-google'),
  disconnectGoogleSync: () => ipcRenderer.invoke('sync-disconnect'),
  runSyncNow: () => ipcRenderer.invoke('sync-run-now'),
  openProjectSupport: () => ipcRenderer.invoke('open-project-support'),
  getSupportUrl: () => ipcRenderer.invoke('get-support-url'),
  showConfirmDialog: (payload) => ipcRenderer.invoke('show-confirm-dialog', payload),
  onAppThemeChanged: (callback) => {
    ipcRenderer.on('app-theme-changed', (_event, theme) => callback(theme));
  },
  onUsageDisplaySettingsChanged: (callback) => {
    ipcRenderer.on('usage-display-settings-changed', (_event, settings) => callback(settings));
  },
  onSyncStatusChanged: (callback) => {
    ipcRenderer.on('sync-status-changed', (_event, payload) => callback(payload));
  },
  onSyncDataChanged: (callback) => {
    ipcRenderer.on('sync-data-changed', (_event, payload) => callback(payload));
  },

  // Onboarding
  onShowOnboarding: (callback) => {
    ipcRenderer.on('show-onboarding', (_event, payload) => callback(payload));
  },
  setOnboardingSeen: (seen) => ipcRenderer.invoke('set-onboarding-seen', seen),
  checkOnboarding: () => ipcRenderer.invoke('check-onboarding'),
  checkAccessibilityPermission: () => ipcRenderer.invoke('check-accessibility-permission'),

  // Default template pinning
  getDefaultTemplateId: () => ipcRenderer.invoke('get-default-template-id'),
  setDefaultTemplateId: (id) => ipcRenderer.invoke('set-default-template-id', id),
  
  // ============= NEW WORKFLOW API =============
  
  // Template Selector Window
  templateSelected: (template, capturedText, executionContext) => ipcRenderer.invoke('template-selected', template, capturedText, executionContext),
  templateSelectionCancelled: () => ipcRenderer.invoke('template-selection-cancelled'),
  runTemplateFromMain: (templateId) => ipcRenderer.invoke('run-template-from-main', templateId),
  
  // Main Window - Background Processing
  onProcessTemplateBackground: (callback) => {
    ipcRenderer.on('process-template-background', (event, data) => callback(data));
  },
  responseReady: (responseText) => ipcRenderer.invoke('response-ready', responseText),
  
  // Response Review Window
  replaceTextAndClose: (text) => ipcRenderer.invoke('replace-text-and-close', text),
  openMainWindow: (payload) => ipcRenderer.invoke('open-main-window', payload),
  closeResponseReview: () => ipcRenderer.invoke('close-response-review'),
  cancelResponseStreaming: () => ipcRenderer.invoke('cancel-response-streaming'),
  setReviewWindowLayout: (mode) => ipcRenderer.invoke('set-review-window-layout', mode),
  getResponseReviewBootstrap: () => ipcRenderer.invoke('get-response-review-bootstrap'),

  promptSendFailed: (error) => ipcRenderer.invoke('prompt-send-failed', error),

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
  onEnterReviewMode: (callback) => {
    ipcRenderer.on('enter-review-mode', (_event, payload) => callback(payload));
  },
  onExitReviewMode: (callback) => {
    ipcRenderer.on('exit-review-mode', (_event, payload) => callback(payload));
  },
  onReviewResponseUpdate: (callback) => {
    ipcRenderer.on('review-response-update', (_event, payload) => callback(payload));
  },
  onReviewResponseComplete: (callback) => {
    ipcRenderer.on('review-response-complete', (_event, payload) => callback(payload));
  },
  onReviewLayoutUpdated: (callback) => {
    ipcRenderer.on('review-layout-updated', (_event, payload) => callback(payload));
  },
  onMainResponseUpdate: (callback) => {
    ipcRenderer.on('main-response-update', (_event, payload) => callback(payload));
  },
  onMainResponseComplete: (callback) => {
    ipcRenderer.on('main-response-complete', (_event, payload) => callback(payload));
  },
  onOpenConversationInMain: (callback) => {
    ipcRenderer.on('open-conversation-in-main', (_event, payload) => callback(payload));
  },
  // ============= OPENROUTER SETTINGS API =============

  getOpenRouterKeyStatus: () => ipcRenderer.invoke('get-openrouter-key-status'),
  getOpenRouterAuthStatus: () => ipcRenderer.invoke('get-openrouter-auth-status'),
  setOpenRouterApiKey: (apiKey) => ipcRenderer.invoke('set-openrouter-api-key', apiKey),
  startOpenRouterOAuth: () => ipcRenderer.invoke('start-openrouter-oauth'),
  cancelOpenRouterOAuth: () => ipcRenderer.invoke('cancel-openrouter-oauth'),
  onOpenRouterAuthChanged: (callback) => {
    ipcRenderer.on('openrouter-auth-changed', (_event, payload) => callback(payload));
  },
  getChatGptStatus: () => ipcRenderer.invoke('get-chatgpt-status'),
  startChatGptAuth: (options) => ipcRenderer.invoke('start-chatgpt-auth', options),
  cancelChatGptAuth: () => ipcRenderer.invoke('cancel-chatgpt-auth'),
  disconnectChatGpt: () => ipcRenderer.invoke('disconnect-chatgpt'),
  getChatGptModels: () => ipcRenderer.invoke('get-chatgpt-models'),
  onChatGptStatusChanged: (callback) => {
    ipcRenderer.on('chatgpt-status-changed', (_event, payload) => callback(payload));
  },
  getOpenAiCompatProfiles: () => ipcRenderer.invoke('get-openai-compat-profiles'),
  saveOpenAiCompatProfile: (profileInput) => ipcRenderer.invoke('save-openai-compat-profile', profileInput),
  deleteOpenAiCompatProfile: (profileId) => ipcRenderer.invoke('delete-openai-compat-profile', profileId),
  testOpenAiCompatConnection: (testInput) => ipcRenderer.invoke('test-openai-compat-connection', testInput),
  getOpenAiCompatModels: () => ipcRenderer.invoke('get-openai-compat-models'),
  onOpenAiCompatProfilesChanged: (callback) => {
    ipcRenderer.on('openai-compat-profiles-changed', (_event, payload) => callback(payload));
  },
  getDirectByokStatus: () => ipcRenderer.invoke('get-direct-byok-status'),
  saveDirectByokKey: (providerId, apiKey) => ipcRenderer.invoke('save-direct-byok-key', providerId, apiKey),
  clearDirectByokKey: (providerId) => ipcRenderer.invoke('clear-direct-byok-key', providerId),
  testDirectByokConnection: (providerId, apiKey) => ipcRenderer.invoke('test-direct-byok-connection', providerId, apiKey),
  getDirectByokModels: () => ipcRenderer.invoke('get-direct-byok-models'),
  onDirectByokChanged: (callback) => {
    ipcRenderer.on('direct-byok-changed', (_event, payload) => callback(payload));
  },
  getWebSearchStatus: () => ipcRenderer.invoke('get-web-search-status'),
  setWebSearchMode: (mode) => ipcRenderer.invoke('set-web-search-mode', mode),
  saveWebSearchProviderConfig: (providerId, config) => ipcRenderer.invoke('save-web-search-provider-config', providerId, config),
  clearWebSearchProviderConfig: (providerId) => ipcRenderer.invoke('clear-web-search-provider-config', providerId),
  testWebSearchProvider: (providerId, overrideConfig, query) => ipcRenderer.invoke('test-web-search-provider', providerId, overrideConfig, query),
  onWebSearchChanged: (callback) => {
    ipcRenderer.on('web-search-changed', (_event, payload) => callback(payload));
  },
  getLlmSettings: () => ipcRenderer.invoke('get-llm-settings'),
  getProviderModelOverrides: () => ipcRenderer.invoke('get-provider-model-overrides'),
  setProviderModelOverride: (providerKey, modelId) => ipcRenderer.invoke('set-provider-model-override', providerKey, modelId),
  getProviderModelCatalog: () => ipcRenderer.invoke('get-provider-model-catalog'),
  onProviderModelOverridesChanged: (callback) => {
    ipcRenderer.on('provider-model-overrides-changed', (_event, payload) => callback(payload));
  },
  onProviderModelCatalogChanged: (callback) => {
    ipcRenderer.on('provider-model-catalog-changed', (_event, payload) => callback(payload));
  },
  setSelectedModel: (modelId) => ipcRenderer.invoke('set-selected-model', modelId),
  onSelectedModelChanged: (callback) => {
    ipcRenderer.on('selected-model-changed', (_event, modelId) => callback(modelId));
  },
  onModelsUpdated: (callback) => {
    ipcRenderer.on('models-updated', (_event, payload) => callback(payload));
  },
  onModelDiscoveryWarning: (callback) => {
    ipcRenderer.on('model-discovery-warning', (_event, payload) => callback(payload));
  },
  consumeModelDiscoveryWarnings: () => ipcRenderer.invoke('consume-model-discovery-warnings'),
  setLlmParams: (params) => ipcRenderer.invoke('set-llm-params', params),
  openExternalUrl: (url) => ipcRenderer.invoke('open-external-url', url),
  copyTextToClipboard: (text) => ipcRenderer.invoke('copy-text-to-clipboard', text),
  resolveAttachmentFile: (payload) => ipcRenderer.invoke('resolve-attachment-file', payload),
  inspectAttachmentFile: (payload) => ipcRenderer.invoke('inspect-attachment-file', payload),
  captureScreenshotAttachment: () => ipcRenderer.invoke('capture-screenshot-attachment'),
  readAttachmentPreview: (payload) => ipcRenderer.invoke('read-attachment-preview', payload),
  getAudioTranscriptionCapability: () => ipcRenderer.invoke('get-audio-transcription-capability'),
  transcribeAudio: (arrayBuffer) => ipcRenderer.invoke('transcribe-audio', arrayBuffer),

  requestLlmResponse: (payload) => ipcRenderer.invoke('llm-request', payload),
  onLlmError: (callback) => {
    ipcRenderer.on('llm-request-error', (_event, payload) => callback(payload));
  },

  // App data import/export
  pickExportFile: (options) => ipcRenderer.invoke('pick-export-file', options),
  pickImportFile: () => ipcRenderer.invoke('pick-import-file'),
  exportAppData: (payload) => ipcRenderer.invoke('export-app-data', payload),
  importAppData: (payload) => ipcRenderer.invoke('import-app-data', payload),

  // Interaction history
  getInteractions: (limit) => ipcRenderer.invoke('get-interactions', limit),
  getConversationsMetadata: (limit, offset) => ipcRenderer.invoke('get-conversations-metadata', limit, offset),
  getConversationsCount: () => ipcRenderer.invoke('get-conversations-count'),
  getRegularConversationsMetadata: (limit, offset) => ipcRenderer.invoke('get-regular-conversations-metadata', limit, offset),
  getRegularConversationsCount: () => ipcRenderer.invoke('get-regular-conversations-count'),
  getOneOffActionFolders: () => ipcRenderer.invoke('get-one-off-action-folders'),
  getOneOffFolderConversations: (folderKey, limit, offset) => ipcRenderer.invoke('get-one-off-folder-conversations', folderKey, limit, offset),
  searchInteractions: (payload) => ipcRenderer.invoke('search-interactions', payload),
  getInteractionConversation: (conversationId) => ipcRenderer.invoke('get-interaction-conversation', conversationId),
  resumeInteractionConversation: (conversationId) => ipcRenderer.invoke('resume-interaction-conversation', conversationId),
  forkInteractionConversation: (payload) => ipcRenderer.invoke('fork-interaction-conversation', payload),
  deleteInteraction: (id) => ipcRenderer.invoke('delete-interaction', id),
  deleteInteractionConversation: (conversationId) => ipcRenderer.invoke('delete-interaction-conversation', conversationId),
  previewDeleteInteractionsByPeriod: (payload) => ipcRenderer.invoke('preview-delete-interactions-by-period', payload),
  deleteInteractionsByPeriod: (payload) => ipcRenderer.invoke('delete-interactions-by-period', payload),
  onInteractionCreated: (callback) => {
    ipcRenderer.on('interaction-created', (_event, interaction) => callback(interaction));
  },
  onInteractionUpdated: (callback) => {
    ipcRenderer.on('interaction-updated', (_event, interaction) => callback(interaction));
  },

  // Prompt template catalog
  getPromptTemplateCatalog: () => ipcRenderer.invoke('get-prompt-template-catalog'),
  onPromptTemplateCatalogUpdated: (callback) => {
    ipcRenderer.on('prompt-template-catalog-updated', (_event, payload) => callback(payload));
  },

  onSnipOverlaySource: (callback) => {
    ipcRenderer.on('snip-overlay-source', (_event, payload) => callback(payload));
  },
  snipOverlayConfirm: (payload) => ipcRenderer.send('snip-overlay-confirm', payload),
  snipOverlayCancel: (payload) => ipcRenderer.send('snip-overlay-cancel', payload)

});
