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
import { PROVIDER_CATALOG } from '../../config/providers.js';

let authStatusListenerAttached = false;
let launchAtLoginUpdateInProgress = false;
let providerModelListenersAttached = false;
let providerModelOverrides = {};
let providerOverrideModes = {};
let providerModelCatalog = { providers: {}, free: [] };
let providerModelCatalogSource = 'not-started';
let openProviderModelPopoverKey = null;

const PROVIDER_OVERRIDE_ROWS = PROVIDER_CATALOG.map((provider) => ({
  key: provider.key,
  label: provider.overrideLabel
}));

/**
 * Rebuild provider mode state from currently stored overrides.
 * @returns {void}
 */
function rebuildProviderOverrideModes() {
  const nextModes = {};
  for (const row of PROVIDER_OVERRIDE_ROWS) {
    nextModes[row.key] = providerModelOverrides[row.key] ? 'specific' : 'automatic';
  }
  providerOverrideModes = nextModes;
}

/**
 * Open settings modal.
 * @returns {Promise<void>}
 */
export async function openSettingsModal() {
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
    const dom = getDomElements();
    dom.settingsModal.classList.add('active');
    await loadLlmSettings();
  }
}

/**
 * Close settings modal.
 * @returns {void}
 */
export function closeSettingsModal() {
  const dom = getDomElements();
  dom.settingsModal.classList.remove('active');
  dom.recordHotkeyBtn.textContent = 'Record';
  dom.recordHotkeyBtn.classList.remove('recording');
  dom.saveHotkeyBtn.disabled = true;
  setRecordedHotkey(null);
  clearHotkeyStatus();
  closeProviderModelPopover();
}

/**
 * Handle save hotkey action.
 * @returns {Promise<void>}
 */
async function handleSaveHotkey() {
  const result = await saveHotkey();
  if (result && result.success) {
    closeSettingsModal();
  }
}

/**
 * Load settings values for all settings sections.
 * @returns {Promise<void>}
 */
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
  await refreshProviderModelOverridesSection();
}

/**
 * Apply launch-at-login settings state to the UI.
 * @param {Object} state - Launch setting payload.
 * @returns {void}
 */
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

/**
 * Refresh launch-at-login section from main process.
 * @returns {Promise<void>}
 */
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

/**
 * Handle launch-at-login toggle.
 * @returns {Promise<void>}
 */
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

/**
 * Apply OpenRouter auth state to UI elements.
 * @param {Object} status - Auth payload.
 * @returns {void}
 */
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

/**
 * Refresh OpenRouter auth status in settings.
 * @returns {Promise<void>}
 */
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

/**
 * Trigger OpenRouter OAuth connect action.
 * @returns {Promise<void>}
 */
async function handleConnectOpenRouterOAuth() {
  const result = await window.electronAPI.startOpenRouterOAuth();
  if (!result?.success) {
    showNotification(result?.error || 'OpenRouter login failed.', 'error');
  } else {
    showNotification('OpenRouter connected. Premium models are now available.', 'success');
  }
  await refreshOpenRouterAuthStatus();
}

/**
 * Trigger OpenRouter OAuth cancel action.
 * @returns {Promise<void>}
 */
async function handleCancelOpenRouterOAuth() {
  await window.electronAPI.cancelOpenRouterOAuth();
  await refreshOpenRouterAuthStatus();
}

/**
 * Clear stored OpenRouter API key.
 * @returns {Promise<void>}
 */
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

/**
 * Save temperature and max tokens values.
 * @returns {Promise<void>}
 */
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
 * Return model list for one provider override row.
 * @param {string} providerKey - Provider key.
 * @returns {Array<{id: string, name: string, created: number|null}>}
 */
function getProviderCatalogList(providerKey) {
  if (providerKey === 'free') {
    return Array.isArray(providerModelCatalog?.free) ? providerModelCatalog.free : [];
  }

  const providers = providerModelCatalog?.providers;
  if (!providers || typeof providers !== 'object') {
    return [];
  }

  const list = providers[providerKey];
  return Array.isArray(list) ? list : [];
}

/**
 * Format model metadata line for picker cards.
 * @param {{created: number|null}} model - Model descriptor.
 * @returns {string}
 */
function formatModelMeta(model) {
  const created = Number(model?.created);
  if (!Number.isFinite(created) || created <= 0) {
    return 'No date';
  }

  const date = new Date(created * 1000);
  if (Number.isNaN(date.getTime())) {
    return 'No date';
  }

  return date.toISOString().slice(0, 10);
}

/**
 * Resolve display label for selected override model id.
 * @param {string} providerKey - Provider key.
 * @param {string} modelId - Selected model id.
 * @returns {string}
 */
function getOverrideModelLabel(providerKey, modelId) {
  const list = getProviderCatalogList(providerKey);
  const match = list.find((item) => item?.id === modelId);
  if (match?.name) {
    return match.name;
  }
  return modelId;
}

/**
 * Update provider catalog loading/status message.
 * @returns {void}
 */
function updateProviderCatalogStatus() {
  const dom = getDomElements();
  if (!dom.providerModelCatalogStatus) return;

  if (providerModelCatalogSource === 'api') {
    dom.providerModelCatalogStatus.textContent = 'Catalog loaded from OpenRouter models.';
    dom.providerModelCatalogStatus.className = 'settings-status settings-status-success';
    return;
  }

  if (providerModelCatalogSource === 'missing-key') {
    dom.providerModelCatalogStatus.textContent = 'Connect OpenRouter to load model lists. Automatic mode still works.';
    dom.providerModelCatalogStatus.className = 'settings-status settings-status-info';
    return;
  }

  if (providerModelCatalogSource === 'error') {
    dom.providerModelCatalogStatus.textContent = 'Could not refresh model catalog. Existing overrides remain unchanged.';
    dom.providerModelCatalogStatus.className = 'settings-status settings-status-error';
    return;
  }

  dom.providerModelCatalogStatus.textContent = 'Loading provider model catalog...';
  dom.providerModelCatalogStatus.className = 'settings-status settings-status-info';
}

/**
 * Render provider override rows.
 * @returns {void}
 */
function renderProviderOverrideRows() {
  const dom = getDomElements();
  if (!dom.providerModelOverridesContainer) return;

  dom.providerModelOverridesContainer.innerHTML = '';

  for (const row of PROVIDER_OVERRIDE_ROWS) {
    const selectedModelId = providerModelOverrides[row.key] || '';
    const hasSpecific = providerOverrideModes[row.key] === 'specific';

    const rowEl = document.createElement('div');
    rowEl.className = 'provider-override-row';
    rowEl.dataset.providerKey = row.key;

    const labelEl = document.createElement('div');
    labelEl.className = 'provider-override-label';
    labelEl.textContent = row.label;

    const modeSelect = document.createElement('select');
    modeSelect.className = 'provider-override-mode';
    modeSelect.dataset.providerMode = row.key;

    const automaticOption = document.createElement('option');
    automaticOption.value = 'automatic';
    automaticOption.textContent = 'Automatic';
    modeSelect.appendChild(automaticOption);

    const specificOption = document.createElement('option');
    specificOption.value = 'specific';
    specificOption.textContent = 'Specific';
    modeSelect.appendChild(specificOption);

    modeSelect.value = hasSpecific ? 'specific' : 'automatic';

    const modelButton = document.createElement('button');
    modelButton.type = 'button';
    modelButton.className = 'btn btn-secondary provider-override-model-btn';
    modelButton.dataset.providerPicker = row.key;
    modelButton.disabled = !hasSpecific;
    modelButton.textContent = hasSpecific
      ? (selectedModelId ? getOverrideModelLabel(row.key, selectedModelId) : 'Select model')
      : 'Select model';

    rowEl.appendChild(labelEl);
    rowEl.appendChild(modeSelect);
    rowEl.appendChild(modelButton);
    dom.providerModelOverridesContainer.appendChild(rowEl);
  }
}

/**
 * Position model picker popover near its trigger button.
 * @param {HTMLElement} triggerButton - Button that opened the popover.
 * @returns {void}
 */
function positionProviderModelPopover(triggerButton) {
  const dom = getDomElements();
  const popover = dom.providerModelPickerPopover;
  if (!popover || !triggerButton) return;

  const triggerRect = triggerButton.getBoundingClientRect();
  const maxWidth = Math.min(720, window.innerWidth - 32);
  const desiredWidth = Math.max(320, maxWidth);
  popover.style.width = `${desiredWidth}px`;

  const popoverRect = popover.getBoundingClientRect();
  const left = Math.min(
    Math.max(16, triggerRect.left),
    Math.max(16, window.innerWidth - popoverRect.width - 16)
  );

  const topBelow = triggerRect.bottom + 8;
  const topAbove = triggerRect.top - popoverRect.height - 8;
  const hasSpaceBelow = topBelow + popoverRect.height <= window.innerHeight - 16;
  const top = hasSpaceBelow ? topBelow : Math.max(16, topAbove);

  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

/**
 * Close provider model popover.
 * @returns {void}
 */
function closeProviderModelPopover() {
  const dom = getDomElements();
  if (!dom.providerModelPickerPopover) return;
  dom.providerModelPickerPopover.style.display = 'none';
  dom.providerModelPopoverGrid.innerHTML = '';
  openProviderModelPopoverKey = null;
}

/**
 * Persist provider override value and refresh rows.
 * @param {string} providerKey - Provider key.
 * @param {string|null} modelId - Model ID or null.
 * @returns {Promise<void>}
 */
async function persistProviderOverride(providerKey, modelId) {
  const result = await window.electronAPI.setProviderModelOverride(providerKey, modelId);
  if (!result?.success) {
    showNotification(result?.error || 'Failed to save provider override.', 'error');
    return;
  }

  providerModelOverrides = result.overrides || {};
  providerOverrideModes[providerKey] = modelId ? 'specific' : 'automatic';
  renderProviderOverrideRows();
}

/**
 * Open provider model popover for a given row.
 * @param {string} providerKey - Provider key.
 * @param {HTMLElement} triggerButton - Trigger element.
 * @returns {void}
 */
function openProviderModelPopover(providerKey, triggerButton) {
  const dom = getDomElements();
  const popover = dom.providerModelPickerPopover;
  const popoverTitle = dom.providerModelPopoverTitle;
  const grid = dom.providerModelPopoverGrid;

  if (!popover || !grid || !popoverTitle) return;

  const row = PROVIDER_OVERRIDE_ROWS.find((entry) => entry.key === providerKey);
  if (!row) return;

  const list = getProviderCatalogList(providerKey);
  popoverTitle.textContent = `${row.label}: select model`;
  grid.innerHTML = '';

  if (list.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'provider-model-card';
    empty.textContent = 'No models available.';
    empty.style.cursor = 'default';
    grid.appendChild(empty);
  } else {
    const selectedModelId = providerModelOverrides[providerKey] || '';

    for (const model of list) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'provider-model-card';
      if (selectedModelId === model.id) {
        card.classList.add('is-active');
      }

      const idLine = document.createElement('div');
      idLine.className = 'provider-model-card-id';
      idLine.textContent = model.id;

      const metaLine = document.createElement('div');
      metaLine.className = 'provider-model-card-meta';
      metaLine.textContent = `Created: ${formatModelMeta(model)}`;

      card.appendChild(idLine);
      card.appendChild(metaLine);

      card.addEventListener('click', async () => {
        await persistProviderOverride(providerKey, model.id);
        closeProviderModelPopover();
      });

      grid.appendChild(card);
    }
  }

  popover.style.display = 'block';
  openProviderModelPopoverKey = providerKey;
  positionProviderModelPopover(triggerButton);
}

/**
 * Attach provider override row and popover event listeners.
 * @returns {void}
 */
function ensureProviderModelListeners() {
  if (providerModelListenersAttached) return;

  document.addEventListener('change', async (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.tagName !== 'SELECT') return;

    const providerKey = target.dataset.providerMode;
    if (!providerKey) return;

    const mode = target.value;
    if (mode === 'automatic') {
      providerOverrideModes[providerKey] = 'automatic';
      await persistProviderOverride(providerKey, null);
      closeProviderModelPopover();
      return;
    }

    providerOverrideModes[providerKey] = 'specific';
    renderProviderOverrideRows();

    const button = document.querySelector(`[data-provider-picker="${providerKey}"]`);
    if (button instanceof HTMLElement) {
      openProviderModelPopover(providerKey, button);
    }
  });

  document.addEventListener('click', async (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    const pickerButton = target.closest('[data-provider-picker]');
    if (pickerButton instanceof HTMLElement) {
      const providerKey = pickerButton.dataset.providerPicker;
      if (providerKey) {
        openProviderModelPopover(providerKey, pickerButton);
      }
      return;
    }

    const dom = getDomElements();
    const popover = dom.providerModelPickerPopover;
    const closeBtn = dom.closeProviderModelPopoverBtn;
    if (closeBtn && (target === closeBtn || closeBtn.contains(target))) {
      closeProviderModelPopover();
      return;
    }

    if (!popover || popover.style.display === 'none') return;
    if (popover.contains(target)) return;
    closeProviderModelPopover();
  });

  window.addEventListener('resize', () => {
    if (!openProviderModelPopoverKey) return;
    const trigger = document.querySelector(`[data-provider-picker="${openProviderModelPopoverKey}"]`);
    if (trigger instanceof HTMLElement) {
      positionProviderModelPopover(trigger);
    }
  });

  if (window.electronAPI?.onProviderModelOverridesChanged) {
    window.electronAPI.onProviderModelOverridesChanged((payload) => {
      providerModelOverrides = payload && typeof payload === 'object' ? payload : {};
      rebuildProviderOverrideModes();
      renderProviderOverrideRows();
    });
  }

  if (window.electronAPI?.onProviderModelCatalogChanged) {
    window.electronAPI.onProviderModelCatalogChanged((payload) => {
      providerModelCatalogSource = payload?.source || 'not-started';
      providerModelCatalog = payload?.modelCatalog || { providers: {}, free: [] };
      updateProviderCatalogStatus();
      renderProviderOverrideRows();
    });
  }

  providerModelListenersAttached = true;
}

/**
 * Refresh provider model overrides and catalog from main process.
 * @returns {Promise<void>}
 */
async function refreshProviderModelOverridesSection() {
  ensureProviderModelListeners();

  try {
    const [overrides, catalogPayload] = await Promise.all([
      window.electronAPI.getProviderModelOverrides(),
      window.electronAPI.getProviderModelCatalog()
    ]);

    providerModelOverrides = overrides && typeof overrides === 'object' ? overrides : {};
    rebuildProviderOverrideModes();
    providerModelCatalogSource = catalogPayload?.source || 'not-started';
    providerModelCatalog = catalogPayload?.modelCatalog || { providers: {}, free: [] };
    updateProviderCatalogStatus();
    renderProviderOverrideRows();
  } catch (error) {
    providerModelOverrides = {};
    rebuildProviderOverrideModes();
    providerModelCatalogSource = 'error';
    providerModelCatalog = { providers: {}, free: [] };
    updateProviderCatalogStatus();
    renderProviderOverrideRows();
  }
}

/**
 * Setup settings modal event listeners.
 * @returns {void}
 */
export function setupSettingsModalListeners() {
  const dom = getDomElements();

  dom.settingsBtn.addEventListener('click', openSettingsModal);
  dom.closeSettingsModalBtn.addEventListener('click', closeSettingsModal);

  dom.settingsModal.addEventListener('click', (e) => {
    if (e.target === dom.settingsModal) {
      closeSettingsModal();
    }
  });

  dom.recordHotkeyBtn.addEventListener('click', startRecordingHotkey);
  dom.saveHotkeyBtn.addEventListener('click', handleSaveHotkey);
  dom.resetHotkeyBtn.addEventListener('click', resetHotkey);
  dom.hotkeyInput.addEventListener('keydown', handleHotkeyInput);

  dom.launchAtLoginCheckbox?.addEventListener('change', handleLaunchAtLoginToggle);

  dom.connectOpenrouterOAuthBtn?.addEventListener('click', handleConnectOpenRouterOAuth);
  dom.cancelOpenrouterOAuthBtn?.addEventListener('click', handleCancelOpenRouterOAuth);
  dom.clearOpenrouterKeyBtn?.addEventListener('click', handleClearOpenrouterKey);

  if (!authStatusListenerAttached) {
    window.electronAPI.onOpenRouterAuthChanged((status) => {
      applyOpenRouterAuthStatusToUi(status || {});
    });
    authStatusListenerAttached = true;
  }

  dom.saveLlmParamsBtn?.addEventListener('click', handleSaveLlmParams);
}
