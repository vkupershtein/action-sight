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
import { loadAndApplyTheme, subscribeToThemeChanges } from './modules/theme.js';

async function getOpenRouterAuthStatus() {
  return window.electronAPI.getOpenRouterAuthStatus();
}

function setStatusHotkey(hotkey) {
  const el = document.getElementById('statusHotkey');
  if (!el) return;
  el.textContent = hotkey ? formatHotkeyForDisplay(hotkey) : '…';
}

function showOnboardingOverlay(hotkey) {
  const overlay = document.getElementById('onboardingOverlay');
  console.log('[App] Onboarding overlay', overlay);
  if (!overlay) return;

  const hotkeyEl = document.getElementById('onboardingHotkey');
  if (hotkeyEl) hotkeyEl.textContent = hotkey ? formatHotkeyForDisplay(hotkey) : 'your hotkey';

  overlay.classList.add('active');
  overlay.setAttribute('aria-hidden', 'false');
}

function applyOnboardingAuthState(status) {
  const connectBtn = document.getElementById('onboardingConnectOpenRouterBtn');
  const hintEl = document.getElementById('onboardingAuthHint');
  if (!connectBtn || !hintEl) return;

  if (!status?.encryptionAvailable) {
    connectBtn.disabled = true;
    connectBtn.textContent = 'OAuth Unavailable';
    hintEl.textContent = 'Secure key storage is unavailable on this system. You can still use free models.';
    return;
  }

  if (status?.authInProgress) {
    connectBtn.disabled = true;
    connectBtn.textContent = 'Connecting...';
    hintEl.textContent = 'Finish login in your browser, then return to PromptCatcher.';
    return;
  }

  if (status?.hasKey) {
    connectBtn.disabled = true;
    connectBtn.textContent = 'Connected';
    hintEl.textContent = 'OpenRouter is connected. You can now use additional paid models (billed by OpenRouter).';
    return;
  }

  connectBtn.disabled = false;
  connectBtn.textContent = 'Connect OpenRouter (optional)';
  hintEl.textContent = 'You can start now with free models. OpenRouter connection adds paid model options, billed by OpenRouter (separate from your PromptCatcher license).';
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

async function handleOnboardingConnectOAuthClick() {
  await hideOnboardingOverlay();
  const result = await window.electronAPI.startOpenRouterOAuth();
  if (!result?.success) {
    showNotification(result?.error || 'OpenRouter login failed.', 'error');
  } else {
    showNotification('OpenRouter connected. Additional paid models are now available (via OpenRouter billing).', 'success');
  }
  const status = await getOpenRouterAuthStatus().catch(() => null);
  applyOnboardingAuthState(status);
}

/**
 * Parse normalized OpenRouter HTTP error strings.
 * @param {string} message - Error message.
 * @returns {{status: number|null, detail: string}}
 */
function parseOpenRouterHttpErrorMessage(message) {
  if (typeof message !== 'string') {
    return { status: null, detail: '' };
  }

  const match = message.match(/^OpenRouter error\s+(\d+)(?::\s*(.*))?$/i);
  if (!match) {
    return { status: null, detail: '' };
  }

  return {
    status: Number(match[1]),
    detail: (match[2] || '').trim()
  };
}

/**
 * Format token counts with locale separators for readability.
 * @param {string|number} value - Raw token count.
 * @returns {string}
 */
function formatTokenCount(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '';
  return numeric.toLocaleString();
}

/**
 * Build a friendly 402 OpenRouter credits message.
 * @param {string} detail - OpenRouter error detail.
 * @returns {string}
 */
function formatOpenRouterCreditMessage(detail) {
  const tokenMatch = detail.match(/requested up to\s+(\d+)\s+tokens,\s+but can only afford\s+(\d+)/i);
  if (!tokenMatch) {
    return 'This request needs more OpenRouter credits. Add credits or lower Max tokens in Settings, then try again.';
  }

  const requested = formatTokenCount(tokenMatch[1]);
  const affordable = formatTokenCount(tokenMatch[2]);
  return `This request needs more OpenRouter credits. Your current limit is too high (${requested} requested vs ${affordable} affordable). Add credits or lower Max tokens in Settings, then try again.`;
}

/**
 * Convert raw LLM errors into user-facing notification content.
 * @param {string} message - Raw error message.
 * @returns {{text: string, showConnectButton: boolean}}
 */
function formatLlmErrorForDisplay(message) {
  const fallback = typeof message === 'string' && message.trim().length > 0
    ? message.trim()
    : 'OpenRouter request failed.';
  const normalized = fallback.toLowerCase();

  if (normalized.includes('openrouter api key is missing') || normalized.includes('missing openrouter api key')) {
    return {
      text: 'OpenRouter is not connected. Connect OpenRouter to continue, or switch to a free model.',
      showConnectButton: true
    };
  }

  const parsed = parseOpenRouterHttpErrorMessage(fallback);
  const detailNormalized = parsed.detail.toLowerCase();
  if (
    parsed.status === 402 ||
    detailNormalized.includes('requires more credits') ||
    detailNormalized.includes('can only afford')
  ) {
    return {
      text: formatOpenRouterCreditMessage(parsed.detail),
      showConnectButton: true
    };
  }

  if (parsed.status === 403 && detailNormalized.includes('limit exceeded')) {
    return {
      text: 'This request needs OpenRouter credits. Connect OpenRouter or switch to a free model.',
      showConnectButton: true
    };
  }

  if (parsed.status && parsed.detail) {
    return {
      text: parsed.detail,
      showConnectButton: false
    };
  }

  return {
    text: fallback,
    showConnectButton: false
  };
}

async function handleConnectForPremiumModels() {
  const result = await window.electronAPI.startOpenRouterOAuth();
  if (!result?.success) {
    showNotification(result?.error || 'OpenRouter login failed.', 'error');
  } else {
    showNotification('OpenRouter connected. Additional paid models are now available (via OpenRouter billing).', 'success', { durationMs: 12000 });
  }
}

/**
 * Initialize the application
 */
async function init() {  
  setupDebugLogging({ label: 'MainWindow' });
  await loadAndApplyTheme();
  subscribeToThemeChanges();

  // Register onboarding listeners early to avoid missing startup IPC events.
  window.electronAPI.onShowOnboarding(async (payload) => {
    // Prefer payload hotkey, but fall back to current setting
    console.log('[App] onShowOnboarding', payload);
    const hk = payload?.hotkey || await window.electronAPI.getHotkey().catch(() => null);
    showOnboardingOverlay(hk);
    const authStatus = await getOpenRouterAuthStatus().catch(() => null);
    applyOnboardingAuthState(authStatus);
  });

  window.electronAPI.onOpenRouterAuthChanged((status) => {
    applyOnboardingAuthState(status || {});
  });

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
    const { template, capturedText, initialAttachments } = data;
    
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

      const settings = await window.electronAPI.getLlmSettings();
      await window.electronAPI.requestLlmResponse({
        templateId: template.id,
        templateName: template.name,
        promptText,
        inputText: capturedText,
        model,
        attachments: Array.isArray(initialAttachments) ? initialAttachments : [],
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
    const displayError = formatLlmErrorForDisplay(message);
    try {
      window.electronAPI.openMainWindow();
    } catch (err) {
      console.warn('[App] Failed to show main window for LLM error:', err?.message || err);
    }

    if (displayError.showConnectButton) {
      showNotification(
        displayError.text,
        'error',
        {
          actionLabel: 'Connect OpenRouter',
          onAction: handleConnectForPremiumModels,
          durationMs: 12000
        }
      );
      return;
    }

    showNotification(displayError.text, 'error');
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
  const onboardingConnectBtn = document.getElementById('onboardingConnectOpenRouterBtn');
  const overlay = document.getElementById('onboardingOverlay');

  if (gotItBtn) gotItBtn.addEventListener('click', hideOnboardingOverlay);
  if (closeBtn) closeBtn.addEventListener('click', hideOnboardingOverlay);
  if (openSettingsBtn) openSettingsBtn.addEventListener('click', async () => {
    await hideOnboardingOverlay();
    openSettingsModal();
  });
  if (onboardingConnectBtn) onboardingConnectBtn.addEventListener('click', handleOnboardingConnectOAuthClick);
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
