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

const OPENROUTER_KEYS_URL = 'https://openrouter.ai/keys';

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
  if (dom.openrouterApiKeyInput) {
    dom.openrouterApiKeyInput.value = '';
  }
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
  if (!dom.openrouterApiKeyInput) return;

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

  await refreshOpenRouterKeyStatus();
}

async function refreshOpenRouterKeyStatus() {
  const dom = getDomElements();
  if (!dom.openrouterKeyStatus) return;

  try {
    const status = await window.electronAPI.getOpenRouterKeyStatus();
    if (!status?.encryptionAvailable) {
      dom.openrouterKeyStatus.textContent = 'Encryption unavailable on this system.';
      dom.openrouterKeyStatus.className = 'settings-status settings-status-error';
      return;
    }

    if (status?.hasKey) {
      dom.openrouterKeyStatus.textContent = 'API key saved locally (encrypted).';
      dom.openrouterKeyStatus.className = 'settings-status settings-status-success';
    } else {
      dom.openrouterKeyStatus.textContent = 'No API key saved.';
      dom.openrouterKeyStatus.className = 'settings-status settings-status-info';
    }
  } catch (err) {
    dom.openrouterKeyStatus.textContent = 'Failed to check key status.';
    dom.openrouterKeyStatus.className = 'settings-status settings-status-error';
  }
}

async function handleSaveOpenrouterKey() {
  const dom = getDomElements();
  const apiKey = dom.openrouterApiKeyInput?.value?.trim();
  if (!apiKey) {
    dom.openrouterKeyStatus.textContent = 'Enter an API key first.';
    dom.openrouterKeyStatus.className = 'settings-status settings-status-error';
    return;
  }

  const result = await window.electronAPI.setOpenRouterApiKey(apiKey);
  if (result?.success) {
    dom.openrouterApiKeyInput.value = '';
    await refreshOpenRouterKeyStatus();
  } else {
    dom.openrouterKeyStatus.textContent = result?.error || 'Failed to save API key.';
    dom.openrouterKeyStatus.className = 'settings-status settings-status-error';
  }
}

async function handleClearOpenrouterKey() {
  const dom = getDomElements();
  const result = await window.electronAPI.setOpenRouterApiKey('');
  if (result?.success) {
    dom.openrouterApiKeyInput.value = '';
    await refreshOpenRouterKeyStatus();
  } else {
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

async function handleOpenRouterGetKeyClick(event) {
  event.preventDefault();
  const result = await window.electronAPI.openExternalUrl(OPENROUTER_KEYS_URL);
  if (!result?.success) {
    showNotification(result?.error || 'Failed to open OpenRouter website.', 'error');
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

  // OpenRouter key management
  dom.saveOpenrouterKeyBtn?.addEventListener('click', handleSaveOpenrouterKey);
  dom.clearOpenrouterKeyBtn?.addEventListener('click', handleClearOpenrouterKey);
  dom.openrouterGetKeyLink?.addEventListener('click', handleOpenRouterGetKeyClick);

  // LLM params
  dom.saveLlmParamsBtn?.addEventListener('click', handleSaveLlmParams);
}
