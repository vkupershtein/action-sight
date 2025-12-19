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
  
  // Listen for background template processing (new workflow)
  window.electronAPI.onProcessTemplateBackground(async (data) => {
    console.log('[App] Processing template in background:', data.template.name);
    const { template, capturedText } = data;
    const dom = getDomElements();
    
    // Process the template without showing UI
    await sendPromptToChatbot(dom.chatbotWebview, template, capturedText);
  });
}

/**
 * Setup all event listeners
 */
function setupEventListeners() {
  const dom = getDomElements();
  
  // Sync textarea input with state
  dom.selectedTextArea.addEventListener('input', () => {
    setCurrentSelectedText(dom.selectedTextArea.value);
  });
  
  // Send to chatbot button
  dom.sendBtn.addEventListener('click', async () => {
    const selectedTemplate = getSelectedTemplate();
    
    // Try to get text from state first, then fallback to textarea
    let selectedText = getCurrentSelectedText();
    if (!selectedText) {
      selectedText = dom.selectedTextArea.value.trim();
    }
    
    if (!selectedTemplate) {
      alert('Please select a template first');
      return;
    }
    
    if (!selectedText) {
      alert('No text provided. Please type text in the input field or use the global hotkey');
      return;
    }
    
    // Sync state with textarea if text was taken from there
    if (getCurrentSelectedText() !== selectedText) {
      setCurrentSelectedText(selectedText);
    }
    
    await sendPromptToChatbot(dom.chatbotWebview, selectedTemplate, selectedText);
  });
  
  // Clear input button
  dom.clearInputBtn.addEventListener('click', () => {
    setCurrentSelectedText('');
    dom.selectedTextArea.value = '';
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
