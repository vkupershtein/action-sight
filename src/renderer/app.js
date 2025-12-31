// Main application entry point - coordinates all modules

// Import all modules
import { getDomElements } from './modules/dom.js';
import { setCurrentSelectedText, getCurrentChatbot, setIsMonitoringActive } from './modules/state.js';
import { loadTemplates } from './modules/templates.js';
import { showNotification, hideNotification } from './modules/notifications.js';
import { loadChatbotUrl, sendPromptToChatbot, setupWebviewListeners, navigateAndWaitForChatbot } from './modules/chatbot/loader.js';
import { setupTemplateModalListeners } from './modules/modals/template-modal.js';
import { setupSettingsModalListeners } from './modules/modals/settings-modal.js';
import { formatHotkeyForDisplay } from './modules/utils.js';
import { openSettingsModal } from './modules/modals/settings-modal.js';

function setStatusHotkey(hotkey) {
  const el = document.getElementById('statusHotkey');
  if (!el) return;
  el.textContent = hotkey ? formatHotkeyForDisplay(hotkey) : '…';
}

function showOnboardingOverlay(hotkey) {
  const overlay = document.getElementById('onboardingOverlay');
  if (!overlay) return;

  const hotkeyEl = document.getElementById('onboardingHotkey');
  if (hotkeyEl) hotkeyEl.textContent = hotkey ? formatHotkeyForDisplay(hotkey) : 'your hotkey';

  overlay.classList.add('active');
  overlay.setAttribute('aria-hidden', 'false');
}

async function hideOnboardingOverlay() {
  const overlay = document.getElementById('onboardingOverlay');
  if (!overlay) return;

  const dontShow = document.getElementById('dontShowOnboardingAgain');
  if (dontShow?.checked) {
    try {
      await window.electronAPI.setOnboardingSeen(true);
    } catch (err) {
      console.warn('[Onboarding] Failed to persist onboarding flag:', err?.message || err);
    }
  }

  overlay.classList.remove('active');
  overlay.setAttribute('aria-hidden', 'true');
}

function setupDebugLogging() {
  if (!window.electronAPI?.isDebugLogEnabled) return;

  const forward = (level, args) => {
    try {
      const message = args.map(a => {
        if (a instanceof Error) return a.stack || a.message;
        if (typeof a === 'string') return a;
        try { return JSON.stringify(a); } catch { return String(a); }
      }).join(' ');

      window.electronAPI.logToMain(level, message);
    } catch {
      // never break the renderer because logging failed
    }
  };

  const orig = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
  };

  console.log = (...args) => { orig.log(...args); forward('info', args); };
  console.info = (...args) => { orig.info(...args); forward('info', args); };
  console.warn = (...args) => { orig.warn(...args); forward('warn', args); };
  console.error = (...args) => { orig.error(...args); forward('error', args); };

  window.addEventListener('error', (e) => {
    window.electronAPI.logToMain('error', `[Renderer] uncaught error: ${e.message}`, {
      filename: e.filename,
      lineno: e.lineno,
      colno: e.colno,
      stack: e.error?.stack,
    });
  });

  window.addEventListener('unhandledrejection', (e) => {
    const reason = e.reason instanceof Error ? (e.reason.stack || e.reason.message) : String(e.reason);
    window.electronAPI.logToMain('error', `[Renderer] unhandledrejection: ${reason}`);
  });

  console.log('[Renderer] Debug logging enabled');
}

/**
 * Initialize the application
 */
async function init() {  
  setupDebugLogging();

  // Setup all event listeners BEFORE loading templates
  // (so the loadChatbotUrl listener is ready when templates auto-select)
  setupEventListeners();
  
  // Load templates from database
  await loadTemplates();

  // Initialize status bar hotkey
  try {
    const hotkey = await window.electronAPI.getHotkey();
    setStatusHotkey(hotkey);
  } catch (err) {
    console.warn('[StatusBar] Failed to load hotkey:', err?.message || err);
  }

  // Listen for hotkey changes (from settings modal)
  window.addEventListener('hotkey-updated', (e) => {
    const hotkey = e.detail?.hotkey;
    setStatusHotkey(hotkey);

    // If onboarding is open, keep its hotkey text in sync
    const onboardingHotkey = document.getElementById('onboardingHotkey');
    if (onboardingHotkey && hotkey) onboardingHotkey.textContent = formatHotkeyForDisplay(hotkey);
  });

  // Show onboarding overlay (main process decides when)
  window.electronAPI.onShowOnboarding(async (payload) => {
    // Prefer payload hotkey, but fall back to current setting
    const hk = payload?.hotkey || await window.electronAPI.getHotkey().catch(() => null);
    showOnboardingOverlay(hk);
  });
  
  // Listen for selected text captured by global hotkey
  window.electronAPI.onSelectedTextCaptured((text) => {
    setCurrentSelectedText(text);
    hideNotification(); // Hide any previous error messages
  });
  
  // Listen for text capture failure
  window.electronAPI.onTextCaptureFailed(() => {
    showNotification('Could not capture selected text. Please try the global hotkey again.', 'error');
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

  // Status bar
  const changeHotkeyBtn = document.getElementById('statusChangeHotkeyBtn');
  if (changeHotkeyBtn) {
    changeHotkeyBtn.addEventListener('click', openSettingsModal);
  }

  // Onboarding overlay
  const gotItBtn = document.getElementById('onboardingGotItBtn');
  const closeBtn = document.getElementById('closeOnboardingBtn');
  const openSettingsBtn = document.getElementById('onboardingOpenSettingsBtn');
  const overlay = document.getElementById('onboardingOverlay');

  if (gotItBtn) gotItBtn.addEventListener('click', hideOnboardingOverlay);
  if (closeBtn) closeBtn.addEventListener('click', hideOnboardingOverlay);
  if (openSettingsBtn) openSettingsBtn.addEventListener('click', () => {
    openSettingsModal();
  });
  if (overlay) {
    // Close when clicking outside the card
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) hideOnboardingOverlay();
    });
  }
  
  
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
