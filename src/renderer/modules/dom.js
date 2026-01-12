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
      templateList: document.getElementById('templateList'),
      addTemplateBtn: document.getElementById('addTemplateBtn'),
      chatbotWebview: document.getElementById('chatbotWebview'),
      chatbotName: document.getElementById('chatbotName'),
      parameterContainer: document.getElementById('parameterContainer'),
      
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
      templateChatbotSelect: document.getElementById('templateChatbot'),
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
      hotkeyStatus: document.getElementById('hotkeyStatus')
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
