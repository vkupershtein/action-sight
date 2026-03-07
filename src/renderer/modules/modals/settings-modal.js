// Settings modal management

import { getDomElements } from '../dom.js';
import {
  startRecordingHotkey,
  handleHotkeyInput,
  saveHotkey,
  resetHotkey,
  clearHotkeyStatus
} from '../hotkey.js';
import { showNotification } from '../notifications.js';
import { setCurrentSavedHotkey, setRecordedHotkey, setTemperature, setMaxTokens } from '../state.js';

let authStatusListenerAttached = false;
let launchAtLoginUpdateInProgress = false;

/**
 * Open settings modal
 */
export async function openSettingsModal() {
  // Load current hotkey
  try {
    const currentHotkey = await window.electronAPI.getHotkey();
    const dom = getDomElements();
    dom.hotkeyInput.value = currentHotkey;
    setCurrentSavedHotkey(currentHotkey);
    setRecordedHotkey(currentHotkey);
    dom.settingsModal.classList.add('active');
    clearHotkeyStatus();
    await loadLlmSettings();
  } catch (error) {
    console.error('Error loading hotkey:', error);
    // Still open modal, but show error
    const dom = getDomElements();
    dom.settingsModal.classList.add('active');
    await loadLlmSettings();
  }
}

/**
 * Close settings modal
 */
export function closeSettingsModal() {
  const dom = getDomElements();
  dom.settingsModal.classList.remove('active');
  dom.recordHotkeyBtn.textContent = 'Record';
  dom.recordHotkeyBtn.classList.remove('recording');
  dom.saveHotkeyBtn.disabled = true;
  setRecordedHotkey(null);
  clearHotkeyStatus();
}

/**
 * Handle save hotkey button click
 */
async function handleSaveHotkey() {
  const result = await saveHotkey();
  if (result && result.success) {
    // Close modal on success
    closeSettingsModal();
  }
}

async function loadLlmSettings() {
  const dom = getDomElements();

  try {
    const settings = await window.electronAPI.getLlmSettings();
    if (typeof settings?.temperature === 'number') {
      dom.temperatureInput.value = settings.temperature;
      setTemperature(settings.temperature);
    }
    if (typeof settings?.maxTokens === 'number') {
      dom.maxTokensInput.value = settings.maxTokens;
      setMaxTokens(settings.maxTokens);
    }
  } catch (err) {
    console.warn('[Settings] Failed to load LLM params:', err?.message || err);
  }

  await refreshLaunchAtLoginSetting();
  await refreshOpenRouterAuthStatus();
}

function applyLaunchAtLoginStateToUi(state) {
  const dom = getDomElements();
  if (!dom.launchAtLoginCheckbox || !dom.launchAtLoginStatus) return;

  const supported = Boolean(state?.supported);
  const enabled = Boolean(state?.enabled);

  dom.launchAtLoginCheckbox.checked = enabled;
  dom.launchAtLoginCheckbox.disabled = launchAtLoginUpdateInProgress || !supported;

  if (!supported) {
    dom.launchAtLoginStatus.textContent = 'Available in installed Windows/macOS builds only.';
    dom.launchAtLoginStatus.className = 'settings-status settings-status-info';
    return;
  }

  dom.launchAtLoginStatus.textContent = enabled
    ? 'PromptCatcher will start at sign-in (hidden in tray).'
    : 'PromptCatcher will not start automatically.';
  dom.launchAtLoginStatus.className = enabled
    ? 'settings-status settings-status-success'
    : 'settings-status settings-status-info';
}

async function refreshLaunchAtLoginSetting() {
  const dom = getDomElements();
  if (!dom.launchAtLoginCheckbox || !dom.launchAtLoginStatus) return;

  try {
    const state = await window.electronAPI.getLaunchAtLogin();
    applyLaunchAtLoginStateToUi(state);
  } catch (error) {
    dom.launchAtLoginStatus.textContent = 'Failed to read startup setting.';
    dom.launchAtLoginStatus.className = 'settings-status settings-status-error';
  }
}

async function handleLaunchAtLoginToggle() {
  const dom = getDomElements();
  if (!dom.launchAtLoginCheckbox) return;

  const desired = Boolean(dom.launchAtLoginCheckbox.checked);
  launchAtLoginUpdateInProgress = true;
  dom.launchAtLoginCheckbox.disabled = true;

  try {
    const result = await window.electronAPI.setLaunchAtLogin(desired);
    if (!result?.success) {
      showNotification(result?.error || 'Failed to update startup setting.', 'error');
    } else {
      showNotification(
        result.enabled
          ? 'PromptCatcher will launch at sign-in.'
          : 'PromptCatcher will no longer launch at sign-in.',
        'info'
      );
    }
  } finally {
    launchAtLoginUpdateInProgress = false;
    await refreshLaunchAtLoginSetting();
  }
}

function applyOpenRouterAuthStatusToUi(status) {
  const dom = getDomElements();
  if (!dom.openrouterKeyStatus) return;

  if (!status?.encryptionAvailable) {
    dom.openrouterKeyStatus.textContent = 'Encryption unavailable on this system.';
    dom.openrouterKeyStatus.className = 'settings-status settings-status-error';
  } else if (status?.authInProgress) {
    dom.openrouterKeyStatus.textContent = 'Waiting for OpenRouter login to complete in your browser...';
    dom.openrouterKeyStatus.className = 'settings-status settings-status-info';
  } else if (status?.hasKey) {
    dom.openrouterKeyStatus.textContent = 'OpenRouter is connected. API key is stored locally (encrypted).';
    dom.openrouterKeyStatus.className = 'settings-status settings-status-success';
  } else {
    dom.openrouterKeyStatus.textContent = 'No API key saved.';
    dom.openrouterKeyStatus.className = 'settings-status settings-status-info';
  }

  const authInProgress = Boolean(status?.authInProgress);
  if (dom.connectOpenrouterOAuthBtn) {
    dom.connectOpenrouterOAuthBtn.disabled = authInProgress || !status?.encryptionAvailable;
    dom.connectOpenrouterOAuthBtn.textContent = authInProgress
      ? 'Connecting to OpenRouter...'
      : 'Connect with OpenRouter';
  }

  if (dom.cancelOpenrouterOAuthBtn) {
    dom.cancelOpenrouterOAuthBtn.style.display = authInProgress ? 'inline-flex' : 'none';
    dom.cancelOpenrouterOAuthBtn.disabled = !authInProgress;
  }
}

async function refreshOpenRouterAuthStatus() {
  const dom = getDomElements();
  if (!dom.openrouterKeyStatus) return;

  try {
    const status = await window.electronAPI.getOpenRouterAuthStatus();
    applyOpenRouterAuthStatusToUi(status);
  } catch (err) {
    dom.openrouterKeyStatus.textContent = 'Failed to check key status.';
    dom.openrouterKeyStatus.className = 'settings-status settings-status-error';
  }
}

async function handleConnectOpenRouterOAuth() {
  const result = await window.electronAPI.startOpenRouterOAuth();
  if (!result?.success) {
    showNotification(result?.error || 'OpenRouter login failed.', 'error');
  } else {
    showNotification('OpenRouter connected. Premium models are now available.', 'success');
  }
  await refreshOpenRouterAuthStatus();
}

async function handleCancelOpenRouterOAuth() {
  await window.electronAPI.cancelOpenRouterOAuth();
  await refreshOpenRouterAuthStatus();
}

async function handleClearOpenrouterKey() {
  const result = await window.electronAPI.setOpenRouterApiKey('');
  if (result?.success) {
    await refreshOpenRouterAuthStatus();
  } else {
    const dom = getDomElements();
    dom.openrouterKeyStatus.textContent = result?.error || 'Failed to clear API key.';
    dom.openrouterKeyStatus.className = 'settings-status settings-status-error';
  }
}

async function handleSaveLlmParams() {
  const dom = getDomElements();
  const temperature = dom.temperatureInput?.value !== '' ? Number(dom.temperatureInput.value) : null;
  const maxTokens = dom.maxTokensInput?.value !== '' ? Number(dom.maxTokensInput.value) : null;

  if (temperature !== null && (Number.isNaN(temperature) || temperature < 0 || temperature > 2)) {
    showNotification('Temperature must be between 0 and 2.', 'error');
    return;
  }

  if (maxTokens !== null && (Number.isNaN(maxTokens) || maxTokens < 1)) {
    showNotification('Max tokens must be a positive number.', 'error');
    return;
  }

  const result = await window.electronAPI.setLlmParams({ temperature, maxTokens });
  if (result?.success) {
    if (typeof result.temperature === 'number') setTemperature(result.temperature);
    if (typeof result.maxTokens === 'number') setMaxTokens(result.maxTokens);
    showNotification('LLM settings updated.', 'info');
  } else {
    showNotification(result?.error || 'Failed to update LLM settings.', 'error');
  }
}

/**
 * Setup settings modal event listeners
 */
export function setupSettingsModalListeners() {
  const dom = getDomElements();
  
  // Settings button
  dom.settingsBtn.addEventListener('click', openSettingsModal);
  
  // Close button
  dom.closeSettingsModalBtn.addEventListener('click', closeSettingsModal);
  
  // Click outside modal to close
  dom.settingsModal.addEventListener('click', (e) => {
    if (e.target === dom.settingsModal) {
      closeSettingsModal();
    }
  });
  
  // Record hotkey button
  dom.recordHotkeyBtn.addEventListener('click', startRecordingHotkey);
  
  // Save hotkey button
  dom.saveHotkeyBtn.addEventListener('click', handleSaveHotkey);
  
  // Reset hotkey button
  dom.resetHotkeyBtn.addEventListener('click', resetHotkey);
  
  // Hotkey input keydown listener
  dom.hotkeyInput.addEventListener('keydown', handleHotkeyInput);

  // Startup launch toggle
  dom.launchAtLoginCheckbox?.addEventListener('change', handleLaunchAtLoginToggle);

  // OpenRouter key management
  dom.connectOpenrouterOAuthBtn?.addEventListener('click', handleConnectOpenRouterOAuth);
  dom.cancelOpenrouterOAuthBtn?.addEventListener('click', handleCancelOpenRouterOAuth);
  dom.clearOpenrouterKeyBtn?.addEventListener('click', handleClearOpenrouterKey);
  if (!authStatusListenerAttached) {
    window.electronAPI.onOpenRouterAuthChanged((status) => {
      applyOpenRouterAuthStatusToUi(status || {});
    });
    authStatusListenerAttached = true;
  }

  // LLM params
  dom.saveLlmParamsBtn?.addEventListener('click', handleSaveLlmParams);
}
