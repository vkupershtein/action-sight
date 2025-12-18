// Main application entry point - coordinates all modules

// Import all modules
import { getDomElements } from './modules/dom.js';
import { setCurrentSelectedText, getSelectedTemplate, getCurrentSelectedText } from './modules/state.js';
import { loadTemplates } from './modules/templates.js';
import { updateHotkeyPlaceholder } from './modules/hotkey.js';
import { showNotification, hideNotification } from './modules/notifications.js';
import { loadChatbotUrl, sendPromptToChatbot, setupWebviewListeners } from './modules/chatbot/loader.js';
import { setupTemplateModalListeners } from './modules/modals/template-modal.js';
import { setupSettingsModalListeners } from './modules/modals/settings-modal.js';

/**
 * Initialize the application
 */
async function init() {
  // Load templates from database
  await loadTemplates();
  
  // Update hotkey placeholder
  await updateHotkeyPlaceholder();
  
  // Setup all event listeners
  setupEventListeners();
  
  // Listen for selected text captured by global hotkey
  window.electronAPI.onSelectedTextCaptured((text) => {
    setCurrentSelectedText(text);
    const dom = getDomElements();
    dom.selectedTextArea.value = text;
    hideNotification(); // Hide any previous error messages
  });
  
  // Listen for text capture failure
  window.electronAPI.onTextCaptureFailed(() => {
    showNotification('Could not capture selected text. Please select text and press Ctrl+C, then try the global hotkey again.', 'error');
  });
}

/**
 * Setup all event listeners
 */
function setupEventListeners() {
  const dom = getDomElements();
  
  // Send to chatbot button
  dom.sendBtn.addEventListener('click', async () => {
    const selectedTemplate = getSelectedTemplate();
    const selectedText = getCurrentSelectedText();
    
    if (!selectedTemplate) {
      alert('Please select a template first');
      return;
    }
    
    if (!selectedText) {
      alert('No text selected. Please select text in any app and press the global hotkey');
      return;
    }
    
    await sendPromptToChatbot(dom.chatbotWebview, selectedTemplate, selectedText);
  });
  
  // Refresh text button
  dom.refreshTextBtn.addEventListener('click', async () => {
    const result = await window.electronAPI.getSelectedText();
    if (result.success) {
      setCurrentSelectedText(result.text);
      dom.selectedTextArea.value = result.text;
      hideNotification();
    } else {
      showNotification('Could not capture selected text. Please select text and press Ctrl+C, then try again.', 'error');
    }
  });
  
  // Load URL button
  dom.loadUrlBtn.addEventListener('click', () => {
    loadChatbotUrl(dom.chatbotUrl.value.trim(), dom.chatbotWebview);
  });
  
  // Listen for custom event from templates.js to load chatbot URL
  window.addEventListener('loadChatbotUrl', () => {
    loadChatbotUrl(dom.chatbotUrl.value.trim(), dom.chatbotWebview);
  });
  
  // Setup webview listeners (DevTools, console logging)
  setupWebviewListeners(dom.chatbotWebview);
  
  // Setup modal event listeners
  setupTemplateModalListeners();
  setupSettingsModalListeners();
}

// Initialize app when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
