let domElements = null;

/**
 * Initialize and return cached DOM element references.
 * @returns {Object}
 */
export function getDomElements() {
  if (!domElements) {
    domElements = {
      leftRail: document.getElementById('leftRail'),
      railToggleBtn: document.getElementById('railToggleBtn'),
      railToolsBtn: document.getElementById('railToolsBtn'),
      railHistoryBtn: document.getElementById('railHistoryBtn'),
      railHistorySearchInput: document.getElementById('railHistorySearchInput'),
      railHistoryList: document.getElementById('railHistoryList'),
      toolsList: document.getElementById('toolsList'),
      sidebarScrollArea: document.getElementById('sidebarScrollArea'),
      sidebarCollapseToggle: document.getElementById('sidebarCollapseToggle'),
      toolsPaginationRow: document.getElementById('toolsPaginationRow'),
      toolsMoreBtn: document.getElementById('toolsMoreBtn'),
      toolsLessBtn: document.getElementById('toolsLessBtn'),
      toolsPaginationDivider: document.getElementById('toolsPaginationDivider'),
      chatsHeaderWrap: document.getElementById('chatsHeaderWrap'),
      sidebarHistorySearchBtn: document.getElementById('sidebarHistorySearchBtn'),
      chatSearchInlineWrap: document.getElementById('chatSearchInlineWrap'),
      chatSearchCloseBtn: document.getElementById('chatSearchCloseBtn'),
      chatsPaginationRow: document.getElementById('chatsPaginationRow'),
      chatsMoreBtn: document.getElementById('chatsMoreBtn'),
      chatsLessBtn: document.getElementById('chatsLessBtn'),
      chatsPaginationDivider: document.getElementById('chatsPaginationDivider'),
      connectStatusBtn: document.getElementById('connectStatusBtn'),
      addTemplateBtn: document.getElementById('addTemplateBtn'),
      catalogTemplateBtn: document.getElementById('catalogTemplateBtn'),
      modelSelect: document.getElementById('modelSelect'),
      parameterContainer: document.getElementById('parameterContainer'),
      historySearchInput: document.getElementById('historySearchInput'),
      historyList: document.getElementById('historyList'),
      historyDetail: document.getElementById('historyDetail'),
      templateList: document.getElementById('templateList'),
      settingsBtn: document.getElementById('settingsBtn'),
      syncActivityOverlay: document.getElementById('syncActivityOverlay'),

      catalogModal: document.getElementById('catalogModal'),
      closeCatalogModalBtn: document.getElementById('closeCatalogModal'),
      catalogSearchInput: document.getElementById('catalogSearchInput'),
      catalogCategorySelect: document.getElementById('catalogCategorySelect'),
      catalogList: document.getElementById('catalogList'),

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
      templateEnableWebAccessCheckbox: document.getElementById('templateEnableWebAccess'),
      templateEnableWebSearchCheckbox: document.getElementById('templateEnableWebSearch'),
      templateEnableWebFetchCheckbox: document.getElementById('templateEnableWebFetch'),
      templateReasoningEffortSelect: document.getElementById('templateReasoningEffort'),
      templateHotkeyInput: document.getElementById('templateHotkeyInput'),
      recordTemplateHotkeyBtn: document.getElementById('recordTemplateHotkeyBtn'),
      clearTemplateHotkeyBtn: document.getElementById('clearTemplateHotkeyBtn'),
      templateHotkeyStatus: document.getElementById('templateHotkeyStatus'),
      templateHotkeyDisplayText: document.getElementById('templateHotkeyDisplayText'),
      templateHotkeyDisplayBox: document.getElementById('templateHotkeyDisplayBox'),
      templateSubmitBtn: document.getElementById('templateSubmitBtn'),
      templateAutoReplaceCheckbox: document.getElementById('templateAutoReplace'),

      settingsModal: document.getElementById('settingsModal'),
      settingsNav: document.getElementById('settingsNav'),
      settingsContent: document.getElementById('settingsContent'),
      closeSettingsModalBtn: document.getElementById('closeSettingsModal'),
      hotkeyInput: document.getElementById('hotkeyInput'),
      recordHotkeyBtn: document.getElementById('recordHotkeyBtn'),
      saveHotkeyBtn: document.getElementById('saveHotkeyBtn'),
      resetHotkeyBtn: document.getElementById('resetHotkeyBtn'),
      hotkeyStatus: document.getElementById('hotkeyStatus'),
      settingsShortcutDisplayBox: document.getElementById('settingsShortcutDisplayBox'),
      launchAtLoginCheckbox: document.getElementById('launchAtLoginCheckbox'),
      launchAtLoginStatus: document.getElementById('launchAtLoginStatus'),
      revisitOnboardingBtn: document.getElementById('revisitOnboardingBtn'),
      appThemeSelect: document.getElementById('appThemeSelect'),
      themeSegmentLightBtn: document.getElementById('themeSegmentLightBtn'),
      themeSegmentDarkBtn: document.getElementById('themeSegmentDarkBtn'),
      connectOpenrouterOAuthBtn: document.getElementById('connectOpenrouterOAuthBtn'),
      cancelOpenrouterOAuthBtn: document.getElementById('cancelOpenrouterOAuthBtn'),
      openrouterKeyStatus: document.getElementById('openrouterKeyStatus'),
      clearOpenrouterKeyBtn: document.getElementById('clearOpenrouterKeyBtn'),
      manualOpenrouterKeyInput: document.getElementById('manualOpenrouterKeyInput'),
      saveManualOpenrouterKeyBtn: document.getElementById('saveManualOpenrouterKeyBtn'),
      connectGoogleSyncBtn: document.getElementById('connectGoogleSyncBtn'),
      disconnectGoogleSyncBtn: document.getElementById('disconnectGoogleSyncBtn'),
      runGoogleSyncNowBtn: document.getElementById('runGoogleSyncNowBtn'),
      googleSyncStatus: document.getElementById('googleSyncStatus'),
      googleSyncDetails: document.getElementById('googleSyncDetails'),
      supportProjectBtn: document.getElementById('supportProjectBtn'),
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
 * Return one DOM element by cached key.
 * @param {string} key
 * @returns {HTMLElement|null}
 */
export function getElement(key) {
  const elements = getDomElements();
  return elements[key] || null;
}
