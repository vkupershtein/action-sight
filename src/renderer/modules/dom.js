// DOM element references

let domElements = null;

/**
 * Initialize and get all DOM element references
 * @returns {Object} - Object containing all DOM elements
 */
export function getDomElements() {
  // Lazy initialization - only get elements once
  if (!domElements) {
    domElements = {
      // Main UI elements
      leftRail: document.getElementById('leftRail'),
      railToggleBtn: document.getElementById('railToggleBtn'),
      railToolsTab: document.getElementById('railToolsTab'),
      railHistoryTab: document.getElementById('railHistoryTab'),
      railHistoryPanel: document.getElementById('railHistoryPanel'),
      railHistorySearchInput: document.getElementById('railHistorySearchInput'),
      railHistoryList: document.getElementById('railHistoryList'),
      toolsPaletteView: document.getElementById('toolsPaletteView'),
      toolDetailView: document.getElementById('toolDetailView'),
      toolsGrid: document.getElementById('toolsGrid'),
      connectStatusBtn: document.getElementById('connectStatusBtn'),
      templateList: document.getElementById('templateList'),
      addTemplateBtn: document.getElementById('addTemplateBtn'),
      catalogTemplateBtn: document.getElementById('catalogTemplateBtn'),
      modelSelect: document.getElementById('modelSelect'),
      parameterContainer: document.getElementById('parameterContainer'),
      historySearchInput: document.getElementById('historySearchInput'),
      historyList: document.getElementById('historyList'),
      historyDetail: document.getElementById('historyDetail'),
      
      // Catalog modal elements
      catalogModal: document.getElementById('catalogModal'),
      closeCatalogModalBtn: document.getElementById('closeCatalogModal'),
      catalogSearchInput: document.getElementById('catalogSearchInput'),
      catalogCategorySelect: document.getElementById('catalogCategorySelect'),
      catalogList: document.getElementById('catalogList'),
      
      // Template modal elements
      templateModal: document.getElementById('templateModal'),
      templateModalTitle: document.getElementById('modalTitle'),
      templateForm: document.getElementById('templateForm'),
      closeTemplateModalBtn: document.getElementById('closeModal'),
      cancelTemplateModalBtn: document.getElementById('cancelModal'),
      templateNameInput: document.getElementById('templateName'),
      templatePromptInput: document.getElementById('templatePrompt'),
      insertInputPlaceholderBtn: document.getElementById('insertInputPlaceholderBtn'),
      insertParameterPlaceholderBtn: document.getElementById('insertParameterPlaceholderBtn'),
      templateAllowPreSendInputCheckbox: document.getElementById('templateAllowPreSendInput'),
      templateAllowScreenshotInputCheckbox: document.getElementById('templateAllowScreenshotInput'),
      templateEnableWebSearchCheckbox: document.getElementById('templateEnableWebSearch'),
      templateHotkeyInput: document.getElementById('templateHotkeyInput'),
      recordTemplateHotkeyBtn: document.getElementById('recordTemplateHotkeyBtn'),
      clearTemplateHotkeyBtn: document.getElementById('clearTemplateHotkeyBtn'),
      templateHotkeyStatus: document.getElementById('templateHotkeyStatus'),
      // legacy (auto_replace removed from schema)
      templateAutoReplaceCheckbox: document.getElementById('templateAutoReplace'),
      
      // Settings modal elements
      settingsModal: document.getElementById('settingsModal'),
      settingsBtn: document.getElementById('settingsBtn'),
      closeSettingsModalBtn: document.getElementById('closeSettingsModal'),
      hotkeyInput: document.getElementById('hotkeyInput'),
      recordHotkeyBtn: document.getElementById('recordHotkeyBtn'),
      saveHotkeyBtn: document.getElementById('saveHotkeyBtn'),
      resetHotkeyBtn: document.getElementById('resetHotkeyBtn'),
      hotkeyStatus: document.getElementById('hotkeyStatus'),
      launchAtLoginCheckbox: document.getElementById('launchAtLoginCheckbox'),
      launchAtLoginStatus: document.getElementById('launchAtLoginStatus'),
      appThemeSelect: document.getElementById('appThemeSelect'),
      connectOpenrouterOAuthBtn: document.getElementById('connectOpenrouterOAuthBtn'),
      cancelOpenrouterOAuthBtn: document.getElementById('cancelOpenrouterOAuthBtn'),
      openrouterKeyStatus: document.getElementById('openrouterKeyStatus'),
      clearOpenrouterKeyBtn: document.getElementById('clearOpenrouterKeyBtn'),
      providerModelOverridesContainer: document.getElementById('providerModelOverridesContainer'),
      providerModelCatalogStatus: document.getElementById('providerModelCatalogStatus'),
      providerModelPickerPopover: document.getElementById('providerModelPickerPopover'),
      providerModelPopoverTitle: document.getElementById('providerModelPopoverTitle'),
      providerModelPopoverGrid: document.getElementById('providerModelPopoverGrid'),
      closeProviderModelPopoverBtn: document.getElementById('closeProviderModelPopoverBtn'),
      temperatureInput: document.getElementById('temperatureInput'),
      maxTokensInput: document.getElementById('maxTokensInput'),
      saveLlmParamsBtn: document.getElementById('saveLlmParamsBtn'),
      settingsDataTransferScope: document.getElementById('settingsDataTransferScope'),
      settingsExportDataBtn: document.getElementById('settingsExportDataBtn'),
      settingsImportDataBtn: document.getElementById('settingsImportDataBtn'),
      settingsDataTransferStatus: document.getElementById('settingsDataTransferStatus'),
      settingsDataTransferResult: document.getElementById('settingsDataTransferResult'),
      settingsHistoryBulkPreset: document.getElementById('settingsHistoryBulkPreset'),
      settingsHistoryBulkFromDate: document.getElementById('settingsHistoryBulkFromDate'),
      settingsHistoryBulkToDate: document.getElementById('settingsHistoryBulkToDate'),
      settingsHistoryBulkPreviewBtn: document.getElementById('settingsHistoryBulkPreviewBtn'),
      settingsHistoryBulkPreviewStatus: document.getElementById('settingsHistoryBulkPreviewStatus'),
      settingsHistoryBulkConfirmRow: document.getElementById('settingsHistoryBulkConfirmRow'),
      settingsHistoryBulkCancelBtn: document.getElementById('settingsHistoryBulkCancelBtn'),
      settingsHistoryBulkConfirmBtn: document.getElementById('settingsHistoryBulkConfirmBtn')
    };
  }
  
  return domElements;
}

/**
 * Get a specific DOM element by key
 * @param {string} key - Element key
 * @returns {HTMLElement} - DOM element
 */
export function getElement(key) {
  const elements = getDomElements();
  return elements[key];
}
