// Main application entry point - coordinates all modules

// Import all modules
import { getDomElements } from './modules/dom.js';
import { setCurrentSelectedText, getCurrentChatbot, setIsMonitoringActive } from './modules/state.js';
import { loadTemplates } from './modules/templates.js';
import { updateHotkeyPlaceholder } from './modules/hotkey.js';
import { showNotification, hideNotification } from './modules/notifications.js';
import { loadChatbotUrl, sendPromptToChatbot, setupWebviewListeners, navigateAndWaitForChatbot } from './modules/chatbot/loader.js';
import { setupTemplateModalListeners } from './modules/modals/template-modal.js';
import { setupSettingsModalListeners } from './modules/modals/settings-modal.js';

/**
 * Initialize the application
 */
async function init() {
  // Update hotkey placeholder
  await updateHotkeyPlaceholder();
  
  // Setup all event listeners BEFORE loading templates
  // (so the loadChatbotUrl listener is ready when templates auto-select)
  setupEventListeners();
  
  // Load templates from database
  await loadTemplates();
  
  // Listen for selected text captured by global hotkey
  window.electronAPI.onSelectedTextCaptured((text) => {
    setCurrentSelectedText(text);
    hideNotification(); // Hide any previous error messages
  });
  
  // Listen for text capture failure
  window.electronAPI.onTextCaptureFailed(() => {
    showNotification('Could not capture selected text. Please select text and press Ctrl+C, then try the global hotkey again.', 'error');
  });
  
  // Listen for background template processing (new workflow)
  window.electronAPI.onProcessTemplateBackground(async (data) => {
    console.log('[App] Processing template in background:', data.template.name);
    setIsMonitoringActive(true);
    const { template, capturedText } = data;
    const dom = getDomElements();
    
    try {
      // Update main window's selected template to match the modal selection
      // This ensures synchronization between main window and modal
      const { selectTemplate } = await import('./modules/templates.js');
      selectTemplate(template, true); // skipPersistence=true since modal already handled it
      
      // Check if we need to navigate to the correct chatbot
      const currentChatbot = getCurrentChatbot();
      const targetChatbot = template.chatbot;
      
      console.log(`[App] Current chatbot: ${currentChatbot}, Target chatbot: ${targetChatbot}`);
      
      if (currentChatbot !== targetChatbot) {
        console.log(`[App] Navigating to ${targetChatbot}...`);
        // Navigate to correct chatbot and wait for page to load
        await navigateAndWaitForChatbot(dom.chatbotWebview, targetChatbot);
        console.log(`[App] Navigation to ${targetChatbot} complete`);
        
        // Additional wait for chatbot UI to initialize (especially for Gemini)
        await new Promise(resolve => setTimeout(resolve, 2000));
      } else {
        console.log(`[App] Already on correct chatbot, no navigation needed`);
      }
      
      // Now send the prompt to the correct chatbot
      await sendPromptToChatbot(dom.chatbotWebview, template, capturedText);
      
    } catch (error) {
      console.error('[App] Error in background processing:', error);
      showNotification(`Error: ${error.message}`, 'error');
    }
  });

  // Listen for stop monitoring request
  window.electronAPI.onStopMonitoring(() => {
    console.log('[App] Stop monitoring requested');
    setIsMonitoringActive(false);
  });
}

/**
 * Setup all event listeners
 */
function setupEventListeners() {
  const dom = getDomElements();
  
  
  // Load URL button
  dom.loadUrlBtn.addEventListener('click', () => {
    loadChatbotUrl(dom.chatbotUrl.value.trim(), dom.chatbotWebview);
  });
  
  // Listen for custom event from templates.js to load chatbot URL
  window.addEventListener('loadChatbotUrl', async (event) => {
    const chatbotType = event.detail?.chatbotType;
    if (chatbotType) {
      // Use proper navigation with state tracking
      try {
        await navigateAndWaitForChatbot(dom.chatbotWebview, chatbotType);
      } catch (error) {
        console.error('[App] Error navigating to chatbot:', error);
        showNotification(`Error loading ${chatbotType}: ${error.message}`, 'error');
      }
    } else {
      // Fallback to simple URL load
      loadChatbotUrl(dom.chatbotUrl.value.trim(), dom.chatbotWebview);
    }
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
