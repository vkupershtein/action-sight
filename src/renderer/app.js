// Main application entry point - coordinates all modules

// Import all modules
import { getDomElements } from './modules/dom.js';
import { setCurrentSelectedText, getSelectedModel, setSelectedModel, setTemperature, setMaxTokens, getTemplateParams } from './modules/state.js';
import { loadTemplates } from './modules/templates.js';
import { showNotification, hideNotification } from './modules/notifications.js';
import { setupTemplateModalListeners } from './modules/modals/template-modal.js';
import { setupSettingsModalListeners } from './modules/modals/settings-modal.js';
import { initCatalogModal } from './modules/modals/catalog-modal.js';
import { formatHotkeyForDisplay, replaceInputPlaceholder, replaceParameters } from './modules/utils.js';
import { openSettingsModal } from './modules/modals/settings-modal.js';
import { setupDebugLogging } from './modules/debug-logging.js';
import { initModelSelector } from './modules/models.js';
import { initHistory } from './modules/history.js';

const OPENROUTER_KEYS_URL = 'https://openrouter.ai/keys';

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

async function handleOnboardingGetKeyClick(event) {
  event.preventDefault();
  const result = await window.electronAPI.openExternalUrl(OPENROUTER_KEYS_URL);
  if (!result?.success) {
    showNotification(result?.error || 'Failed to open OpenRouter website.', 'error');
  }
}

/**
 * Initialize the application
 */
async function init() {  
  setupDebugLogging({ label: 'MainWindow' });

  // Setup all event listeners BEFORE loading templates
  setupEventListeners();
  
  // Load templates from database
  await loadTemplates();

  // Load LLM settings
  try {
    const settings = await window.electronAPI.getLlmSettings();
    if (settings?.selectedModel) setSelectedModel(settings.selectedModel);
    if (typeof settings?.temperature === 'number') setTemperature(settings.temperature);
    if (typeof settings?.maxTokens === 'number') setMaxTokens(settings.maxTokens);
  } catch (err) {
    console.warn('[Settings] Failed to load LLM settings:', err?.message || err);
  }

  // Initialize model selector and history UI
  initModelSelector();
  initHistory();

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
    const { template, capturedText } = data;
    
    try {
      // Update main window's selected template to match the modal selection
      // This ensures synchronization between main window and modal
      const { selectTemplate } = await import('./modules/templates.js');
      selectTemplate(template, true); // skipPersistence=true since modal already handled it
      
      const promptText = buildPromptText(template, capturedText);
      const model = getSelectedModel();

      if (!model) {
        console.warn('[App] LLM request blocked: no model selected.');
        try {
          await window.electronAPI.openMainWindow();
        } catch (err) {
          console.warn('[App] Failed to show main window for missing model:', err?.message || err);
        }
        showNotification('Please select a model before sending a request.', 'error');
        return;
      }

      const keyStatus = await window.electronAPI.getOpenRouterKeyStatus();
      if (!keyStatus?.hasKey) {
        console.warn('[App] LLM request blocked: missing OpenRouter API key.');
        try {
          await window.electronAPI.openMainWindow();
        } catch (err) {
          console.warn('[App] Failed to show main window for missing API key:', err?.message || err);
        }
        showNotification('Please add your OpenRouter API key in Settings.', 'error');
        return;
      }

      const settings = await window.electronAPI.getLlmSettings();
      await window.electronAPI.requestLlmResponse({
        templateId: template.id,
        templateName: template.name,
        promptText,
        inputText: capturedText,
        model,
        enableWebSearch: templateHasWebSearch(template),
        temperature: settings?.temperature,
        maxTokens: settings?.maxTokens
      });
      
    } catch (error) {
      console.error('[App] Error in background processing:', error);
      showNotification(`Error: ${error.message}`, 'error');
    }
  });

  window.electronAPI.onLlmError((payload) => {
    const message = payload?.message || 'OpenRouter request failed.';
    try {
      window.electronAPI.openMainWindow();
    } catch (err) {
      console.warn('[App] Failed to show main window for LLM error:', err?.message || err);
    }
    showNotification(message, 'error');
  });
}

function buildPromptText(template, capturedText) {
  let promptText = replaceInputPlaceholder(template.prompt, capturedText);
  const params = getTemplateParams(template.id);
  promptText = replaceParameters(promptText, params);
  return promptText;
}

function templateHasWebSearch(template) {
  return !!(template?.enableWebSearch ?? template?.enable_web_search);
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
  const onboardingGetKeyLink = document.getElementById('onboardingGetKeyLink');
  const overlay = document.getElementById('onboardingOverlay');

  if (gotItBtn) gotItBtn.addEventListener('click', hideOnboardingOverlay);
  if (closeBtn) closeBtn.addEventListener('click', hideOnboardingOverlay);
  if (openSettingsBtn) openSettingsBtn.addEventListener('click', () => {
    openSettingsModal();
  });
  if (onboardingGetKeyLink) onboardingGetKeyLink.addEventListener('click', handleOnboardingGetKeyClick);
  if (overlay) {
    // Close when clicking outside the card
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) hideOnboardingOverlay();
    });
  }
  
  
  // Setup modal event listeners
  setupTemplateModalListeners();
  setupSettingsModalListeners();
  initCatalogModal();
}

// Initialize app when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
