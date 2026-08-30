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
import { applyThemeToDocument, normalizeTheme } from '../theme.js';

let authStatusListenerAttached = false;
let launchAtLoginUpdateInProgress = false;
let providerModelListenersAttached = false;
let providerModelOverrides = {};
let providerModelCatalog = { providers: {}, free: [] };
let providerModelCatalogSource = 'not-started';
let openProviderModelPopoverKey = null;
let syncStatusListenersAttached = false;
let syncActionInProgress = false;
let manualSyncOverlayVisible = false;
let currentSyncStatus = null;
let pendingHistoryBulkDeleteRange = null;
let dataTransferInProgress = false;
let settingsNavListenersAttached = false;

const PROVIDER_OVERRIDE_ROWS = PROVIDER_CATALOG.map((provider) => ({
  key: provider.key,
  label: provider.overrideLabel
}));

/**
 * Open settings modal.
 * @returns {Promise<void>}
 */
export async function openSettingsModal(options = {}) {
  try {
    const currentHotkey = await window.electronAPI.getHotkey();
    const dom = getDomElements();
    dom.hotkeyInput.value = currentHotkey;
    setCurrentSavedHotkey(currentHotkey);
    setRecordedHotkey(currentHotkey);
    dom.settingsModal.classList.add('active');
    clearHotkeyStatus();
    setSettingsDataTransferBusy(false);
    resetSettingsDataTransferFeedback();
    syncSettingsHistoryCleanupDateInputsState();
    resetSettingsHistoryCleanupConfirmationState();
    setSettingsHistoryCleanupStatus('', 'info');
    await loadLlmSettings();
    const initialSection = normalizeSettingsSectionKey(options?.section) || 'hotkey';
    focusSettingsSection(initialSection, { behavior: 'auto' });
    syncActiveSettingsNavFromScroll();
  } catch (error) {
    console.error('Error loading hotkey:', error);
    const dom = getDomElements();
    dom.settingsModal.classList.add('active');
    setSettingsDataTransferBusy(false);
    resetSettingsDataTransferFeedback();
    syncSettingsHistoryCleanupDateInputsState();
    resetSettingsHistoryCleanupConfirmationState();
    setSettingsHistoryCleanupStatus('', 'info');
    await loadLlmSettings();
    const initialSection = normalizeSettingsSectionKey(options?.section) || 'hotkey';
    focusSettingsSection(initialSection, { behavior: 'auto' });
    syncActiveSettingsNavFromScroll();
  }
}

/**
 * Resolve a normalized settings section key.
 * @param {string|undefined|null} section
 * @returns {string}
 */
function normalizeSettingsSectionKey(section) {
  return typeof section === 'string' ? section.trim().toLowerCase() : '';
}

/**
 * Return all settings section elements in display order.
 * @returns {HTMLElement[]}
 */
function getOrderedSettingsSections() {
  const root = getDomElements().settingsModal;
  if (!root) return [];
  return Array.from(root.querySelectorAll('[data-settings-section]'))
    .filter((section) => section instanceof HTMLElement);
}

/**
 * Return one settings section element by key.
 * @param {string|undefined|null} section
 * @returns {HTMLElement|null}
 */
function getSettingsSectionElement(section) {
  const normalized = normalizeSettingsSectionKey(section);
  if (!normalized) return null;

  const root = getDomElements().settingsModal;
  if (!root) return null;

  const target = root.querySelector(`[data-settings-section="${normalized}"]`);
  return target instanceof HTMLElement ? target : null;
}

/**
 * Return one section key using current settings content scroll position.
 * @returns {string}
 */
function getActiveSettingsSectionFromScroll() {
  const dom = getDomElements();
  const container = dom.settingsContent;
  if (!(container instanceof HTMLElement)) {
    return '';
  }

  const sections = getOrderedSettingsSections();
  if (sections.length === 0) {
    return '';
  }

  const marker = container.scrollTop + 40;
  let activeSection = sections[0];

  for (const section of sections) {
    if (section.offsetTop <= marker) {
      activeSection = section;
    } else {
      break;
    }
  }

  return String(activeSection.dataset.settingsSection || '');
}

/**
 * Apply active-state styling for one settings nav item key.
 * @param {string|undefined|null} section
 * @returns {void}
 */
function setActiveSettingsNavItem(section) {
  const normalized = normalizeSettingsSectionKey(section);
  const nav = getDomElements().settingsNav;
  if (!(nav instanceof HTMLElement)) return;

  const navItems = nav.querySelectorAll('[data-settings-nav-target]');
  navItems.forEach((item) => {
    if (!(item instanceof HTMLElement)) return;
    const target = normalizeSettingsSectionKey(item.dataset.settingsNavTarget);
    item.classList.toggle('is-active', Boolean(normalized) && target === normalized);
  });
}

/**
 * Focus one settings section by id.
 * @param {string|undefined|null} section
 * @param {{ behavior?: ScrollBehavior }} [options]
 * @returns {void}
 */
function focusSettingsSection(section, options = {}) {
  const normalized = normalizeSettingsSectionKey(section);
  if (!normalized) return;

  const dom = getDomElements();
  const target = getSettingsSectionElement(normalized);
  if (!(target instanceof HTMLElement)) return;
  const container = dom.settingsContent;
  if (container instanceof HTMLElement) {
    const behavior = options.behavior || 'smooth';
    container.scrollTo({ top: Math.max(0, target.offsetTop - 8), behavior });
  } else {
    const behavior = options.behavior || 'smooth';
    target.scrollIntoView({ behavior, block: 'start' });
  }
  setActiveSettingsNavItem(normalized);
}

/**
 * Sync settings nav active state from content scroll position.
 * @returns {void}
 */
function syncActiveSettingsNavFromScroll() {
  const activeSection = getActiveSettingsSectionFromScroll();
  if (!activeSection) return;
  setActiveSettingsNavItem(activeSection);
}

/**
 * Attach settings sidebar navigation listeners.
 * @returns {void}
 */
function ensureSettingsNavListeners() {
  if (settingsNavListenersAttached) return;

  const dom = getDomElements();
  const nav = dom.settingsNav;
  const content = dom.settingsContent;

  if (nav instanceof HTMLElement) {
    nav.addEventListener('click', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const navItem = target.closest('[data-settings-nav-target]');
      if (!(navItem instanceof HTMLElement)) return;
      const section = navItem.dataset.settingsNavTarget;
      focusSettingsSection(section, { behavior: 'smooth' });
    });
  }

  if (content instanceof HTMLElement) {
    content.addEventListener('scroll', syncActiveSettingsNavFromScroll, { passive: true });
  }

  settingsNavListenersAttached = true;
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
  setSettingsDataTransferBusy(false);
  resetSettingsDataTransferFeedback();
  resetSettingsHistoryCleanupConfirmationState();
  setSettingsHistoryCleanupStatus('', 'info');
  setSyncOverlayVisible(false);
  window.dispatchEvent(new CustomEvent('licensing-status-changed'));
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
  await refreshAppThemeSetting();
  await refreshOpenRouterAuthStatus();
  await refreshSyncStatus();
  await refreshLicensingStatus();
  await refreshProviderModelOverridesSection();
}

/**
 * Refresh licensing status UI from main process.
 * @returns {Promise<void>}
 */
async function refreshLicensingStatus() {
  const dom = getDomElements();
  if (!dom.licensingBadge) return;

  try {
    const status = await window.electronAPI.getLicensingStatus();
    applyLicensingStatusToUi(status);
  } catch (error) {
    applyLicensingStatusToUi({
      isLicensed: false,
      isMajorVersionMatch: false,
      trialStatus: { isTrial: false, daysRemaining: 0, expired: true }
    });
  }
}

/**
 * Apply licensing status payload to settings UI.
 * @param {object} status 
 * @returns {void}
 */
function applyLicensingStatusToUi(status) {
  const dom = getDomElements();
  if (!dom.licensingBadge) return;

  const isLicensed = Boolean(status?.isLicensed);
  const licenseData = status?.licenseData;
  const trial = status?.trialStatus || {};
  const licenseStatus = status?.licenseStatus;

  if (isLicensed) {
    dom.licensingBadge.textContent = 'Active License (Activated on this device).';
    dom.licensingBadge.className = 'settings-status settings-status-success';
    if (dom.deactivateLicenseBtn) dom.deactivateLicenseBtn.style.display = 'inline-flex';
    if (dom.buyLicenseLink) dom.buyLicenseLink.style.display = 'none';
    if (dom.licenseKeyInput) dom.licenseKeyInput.value = licenseData?.key || '';
  } else {
    if (dom.deactivateLicenseBtn) dom.deactivateLicenseBtn.style.display = 'none';
    if (dom.buyLicenseLink) {
      dom.buyLicenseLink.href = status?.buyCheckoutUrl || 'https://polar.sh';
      dom.buyLicenseLink.textContent = 'Get License';
      dom.buyLicenseLink.style.display = 'inline-flex';
    }

    if (licenseStatus === 'subscription_expired') {
      dom.licensingBadge.textContent = 'Subscription Expired. Please renew your subscription to continue using PromptCatcher.';
      dom.licensingBadge.className = 'settings-status settings-status-error';
    } else if (trial.isTrial) {
      dom.licensingBadge.textContent = `Free Trial Active: ${trial.daysRemaining} ${trial.daysRemaining === 1 ? 'day' : 'days'} remaining.`;
      dom.licensingBadge.className = 'settings-status settings-status-info';
    } else {
      dom.licensingBadge.textContent = 'Free Trial Expired. Please enter a license key to continue.';
      dom.licensingBadge.className = 'settings-status settings-status-error';
    }
  }
}

/**
 * Handle license key activation button click.
 * @returns {Promise<void>}
 */
async function handleActivateLicense() {
  const dom = getDomElements();
  if (!dom.licenseKeyInput || !dom.activateLicenseBtn) return;

  const key = String(dom.licenseKeyInput.value || '').trim();
  if (!key) {
    showNotification('Please enter a license key.', 'error');
    return;
  }

  dom.activateLicenseBtn.disabled = true;
  dom.activateLicenseBtn.textContent = 'Activating...';

  try {
    const result = await window.electronAPI.activateLicenseKey(key);
    if (!result?.success) {
      showNotification(result?.error || 'License key activation failed.', 'error');
    } else {
      showNotification('License key activated successfully!', 'success');
    }
  } finally {
    dom.activateLicenseBtn.disabled = false;
    dom.activateLicenseBtn.textContent = 'Activate';
    await refreshLicensingStatus();
    window.dispatchEvent(new CustomEvent('licensing-status-changed'));
  }
}

/**
 * Handle license deactivation.
 * @returns {Promise<void>}
 */
async function handleDeactivateLicense() {
  const dom = getDomElements();
  try {
    await window.electronAPI.deactivateLicenseKey();
    if (dom.licenseKeyInput) dom.licenseKeyInput.value = '';
    showNotification('License key deactivated.', 'info');
  } finally {
    await refreshLicensingStatus();
    window.dispatchEvent(new CustomEvent('licensing-status-changed'));
  }
}

/**
 * Refresh app theme setting from main process and sync settings control.
 * @returns {Promise<void>}
 */
async function refreshAppThemeSetting() {
  const dom = getDomElements();
  if (!dom.appThemeSelect) return;

  try {
    const theme = await window.electronAPI.getAppTheme();
    dom.appThemeSelect.value = normalizeTheme(theme);
  } catch {
    dom.appThemeSelect.value = 'light';
  }
}

/**
 * Persist and apply selected app theme from settings.
 * @returns {Promise<void>}
 */
async function handleAppThemeChange() {
  const dom = getDomElements();
  if (!dom.appThemeSelect) return;

  const nextTheme = normalizeTheme(dom.appThemeSelect.value);
  const result = await window.electronAPI.setAppTheme(nextTheme);
  if (!result?.success) {
    showNotification(result?.error || 'Failed to update app theme.', 'error');
    await refreshAppThemeSetting();
    return;
  }

  applyThemeToDocument(result.theme || nextTheme);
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
  } catch {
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
  } catch {
    dom.openrouterKeyStatus.textContent = 'Failed to check key status.';
    dom.openrouterKeyStatus.className = 'settings-status settings-status-error';
  }
}

/**
 * Toggle the blocking manual-sync overlay.
 * @param {boolean} visible
 * @returns {void}
 */
function setSyncOverlayVisible(visible) {
  const dom = getDomElements();
  manualSyncOverlayVisible = Boolean(visible);
  if (!dom.syncActivityOverlay) return;
  dom.syncActivityOverlay.hidden = !manualSyncOverlayVisible;
}

/**
 * Build one compact sync details summary.
 * @param {object} status
 * @returns {string}
 */
function formatSyncDetails(status) {
  const lines = [
    `Provider: Google Drive`,
    `Connected: ${status?.connected ? 'Yes' : 'No'}`,
    `Configured: ${status?.configured ? 'Yes' : 'No'}`,
    `Sync enabled: ${status?.syncEnabled ? 'Yes' : 'No'}`,
    `Pending local changes: ${status?.pendingLocalChanges ? 'Yes' : 'No'}`
  ];

  if (status?.lastSyncAt) {
    lines.push(`Last sync: ${new Date(status.lastSyncAt).toLocaleString()}`);
  }
  if (status?.lastRemoteRevision) {
    lines.push(`Remote revision: ${status.lastRemoteRevision}`);
  }
  if (status?.lastError) {
    lines.push(`Last error: ${status.lastError}`);
  }

  return lines.join('\n');
}

/**
 * Apply sync status to the settings UI.
 * @param {object} status
 * @returns {void}
 */
function applySyncStatusToUi(status) {
  const dom = getDomElements();
  currentSyncStatus = status || null;

  if (dom.googleSyncStatus) {
    if (!status?.configured) {
      dom.googleSyncStatus.textContent = 'Google Drive sync is not configured. Set a Google OAuth client id in environment or build config.';
      dom.googleSyncStatus.className = 'settings-status settings-status-error';
    } else if (status?.syncing) {
      dom.googleSyncStatus.textContent = 'Syncing actions and history with Google Drive...';
      dom.googleSyncStatus.className = 'settings-status settings-status-info';
    } else if (status?.connected && !status?.lastError) {
      dom.googleSyncStatus.textContent = status?.lastSyncAt
        ? `Connected. Last sync: ${new Date(status.lastSyncAt).toLocaleString()}.`
        : 'Connected. Ready to sync.';
      dom.googleSyncStatus.className = 'settings-status settings-status-success';
    } else if (status?.lastError) {
      dom.googleSyncStatus.textContent = status.lastError;
      dom.googleSyncStatus.className = 'settings-status settings-status-error';
    } else {
      dom.googleSyncStatus.textContent = 'Google Drive is not connected.';
      dom.googleSyncStatus.className = 'settings-status settings-status-info';
    }
  }

  if (dom.googleSyncDetails) {
    const details = formatSyncDetails(status);
    dom.googleSyncDetails.textContent = details;
    dom.googleSyncDetails.style.display = details ? 'block' : 'none';
  }

  const disableAll = syncActionInProgress || Boolean(status?.syncing);
  if (dom.connectGoogleSyncBtn) {
    dom.connectGoogleSyncBtn.disabled = disableAll || Boolean(status?.connected);
    dom.connectGoogleSyncBtn.textContent = status?.configured ? 'Connect Google Drive' : 'Configure Google Drive';
    dom.connectGoogleSyncBtn.title = status?.configured
      ? 'Connect PromptCatcher to Google Drive'
      : 'Google Drive client id is missing. Click to see the exact configuration error.';
  }
  if (dom.disconnectGoogleSyncBtn) {
    dom.disconnectGoogleSyncBtn.disabled = disableAll || !status?.connected;
  }
  if (dom.runGoogleSyncNowBtn) {
    dom.runGoogleSyncNowBtn.disabled = disableAll || !status?.connected || !status?.syncEnabled;
  }
}

/**
 * Refresh sync status from the main process.
 * @returns {Promise<void>}
 */
async function refreshSyncStatus() {
  try {
    const status = await window.electronAPI.getSyncStatus();
    applySyncStatusToUi(status);
  } catch (error) {
    applySyncStatusToUi({
      configured: false,
      connected: false,
      syncEnabled: false,
      syncing: false,
      lastError: error?.message || 'Failed to load sync status.'
    });
  }
}

/**
 * Persist sync busy state across connect/disconnect/manual sync actions.
 * @param {boolean} busy
 * @param {{showOverlay?: boolean}} options
 * @returns {void}
 */
function setSyncActionBusy(busy, options = {}) {
  syncActionInProgress = Boolean(busy);
  setSyncOverlayVisible(Boolean(syncActionInProgress && options?.showOverlay));
  applySyncStatusToUi(currentSyncStatus || {});
}

/**
 * Connect Google Drive sync through the main process.
 * @returns {Promise<void>}
 */
async function handleConnectGoogleSync() {
  setSyncActionBusy(true);
  try {
    const result = await window.electronAPI.connectGoogleSync();
    if (!result?.success) {
      showNotification(result?.error || 'Failed to connect Google Drive sync.', 'error');
    } else {
      showNotification('Google Drive sync connected.', 'success');
    }
  } finally {
    setSyncActionBusy(false);
    await refreshSyncStatus();
  }
}

/**
 * Disconnect Google Drive sync.
 * @returns {Promise<void>}
 */
async function handleDisconnectGoogleSync() {
  setSyncActionBusy(true);
  try {
    const result = await window.electronAPI.disconnectGoogleSync();
    if (!result?.success) {
      showNotification(result?.error || 'Failed to disconnect Google Drive sync.', 'error');
    } else {
      showNotification('Google Drive sync disconnected.', 'info');
    }
  } finally {
    setSyncActionBusy(false);
    await refreshSyncStatus();
  }
}

/**
 * Run one interactive sync immediately.
 * @returns {Promise<void>}
 */
async function handleRunGoogleSyncNow() {
  setSyncActionBusy(true, { showOverlay: true });
  try {
    const result = await window.electronAPI.runSyncNow();
    if (!result?.success) {
      showNotification(result?.error || 'Sync failed.', 'error');
    } else {
      showNotification('Cloud sync completed.', 'success');
    }
  } finally {
    setSyncActionBusy(false);
    await refreshSyncStatus();
  }
}

/**
 * Attach sync status listeners once.
 * @returns {void}
 */
function ensureSyncStatusListeners() {
  if (syncStatusListenersAttached) return;

  if (window.electronAPI?.onSyncStatusChanged) {
    window.electronAPI.onSyncStatusChanged((status) => {
      applySyncStatusToUi(status || {});
    });
  }

  if (window.electronAPI?.onSyncDataChanged) {
    window.electronAPI.onSyncDataChanged(() => {
      window.dispatchEvent(new CustomEvent('templates-changed'));
      window.dispatchEvent(new CustomEvent('history-bulk-deleted'));
    });
  }

  syncStatusListenersAttached = true;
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
 * Resolve selected app-data scope from settings controls.
 * @returns {'templates'|'history'|'both'}
 */
function getSettingsDataTransferScope() {
  const dom = getDomElements();
  const scope = String(dom.settingsDataTransferScope?.value || 'both').trim().toLowerCase();
  if (scope === 'templates' || scope === 'history') {
    return scope;
  }
  return 'both';
}

/**
 * Build import/export payload scope flags.
 * @returns {{scope: 'templates'|'history'|'both', includeTemplates: boolean, includeHistory: boolean}}
 */
function buildSettingsDataTransferScopePayload() {
  const scope = getSettingsDataTransferScope();
  if (scope === 'templates') {
    return { scope, includeTemplates: true, includeHistory: false };
  }
  if (scope === 'history') {
    return { scope, includeTemplates: false, includeHistory: true };
  }
  return { scope: 'both', includeTemplates: true, includeHistory: true };
}

/**
 * Show or hide app-data transfer status message.
 * @param {string} message
 * @param {'info'|'success'|'error'} type
 * @returns {void}
 */
function setSettingsDataTransferStatus(message, type) {
  const dom = getDomElements();
  if (!dom.settingsDataTransferStatus) return;
  if (!message) {
    dom.settingsDataTransferStatus.style.display = 'none';
    dom.settingsDataTransferStatus.textContent = '';
    return;
  }
  dom.settingsDataTransferStatus.style.display = 'block';
  dom.settingsDataTransferStatus.textContent = message;
  dom.settingsDataTransferStatus.className = `settings-status settings-status-${type}`;
}

/**
 * Show or hide app-data transfer result panel.
 * @param {string} message
 * @returns {void}
 */
function setSettingsDataTransferResult(message) {
  const dom = getDomElements();
  if (!dom.settingsDataTransferResult) return;
  if (!message) {
    dom.settingsDataTransferResult.style.display = 'none';
    dom.settingsDataTransferResult.textContent = '';
    return;
  }
  dom.settingsDataTransferResult.style.display = 'block';
  dom.settingsDataTransferResult.textContent = message;
}

/**
 * Reset app-data transfer status and result UI.
 * @returns {void}
 */
function resetSettingsDataTransferFeedback() {
  setSettingsDataTransferStatus('', 'info');
  setSettingsDataTransferResult('');
}

/**
 * Toggle app-data transfer controls between idle and busy states.
 * @param {boolean} isBusy
 * @returns {void}
 */
function setSettingsDataTransferBusy(isBusy) {
  const dom = getDomElements();
  dataTransferInProgress = Boolean(isBusy);
  if (dom.settingsDataTransferScope) {
    dom.settingsDataTransferScope.disabled = dataTransferInProgress;
  }
  if (dom.settingsExportDataBtn) {
    dom.settingsExportDataBtn.disabled = dataTransferInProgress;
  }
  if (dom.settingsImportDataBtn) {
    dom.settingsImportDataBtn.disabled = dataTransferInProgress;
  }
}

/**
 * Build one multiline import summary string for settings display.
 * @param {object} result
 * @returns {string}
 */
function formatSettingsImportSummary(result) {
  const summary = result?.summary || {};
  const collisions = Array.isArray(result?.collisions) ? result.collisions : [];
  const lines = [
    `Actions inserted: ${Number(summary.templatesInserted || 0)}`,
    `Actions skipped: ${Number(summary.templatesSkipped || 0)}`,
    `History inserted: ${Number(summary.historyInserted || 0)}`,
    `History duplicates skipped: ${Number(summary.historyDuplicatesSkipped || 0)}`,
    `History collisions: ${Number(summary.historyCollisions || 0)}`
  ];

  if (collisions.length > 0) {
    lines.push('');
    lines.push('Collision details:');
    collisions.slice(0, 10).forEach((collision) => {
      const conversationId = String(collision?.conversationId || '');
      const turnIndex = Number(collision?.turnIndex || 0);
      const reason = String(collision?.reason || 'Content mismatch');
      lines.push(`- ${conversationId} / turn ${turnIndex}: ${reason}`);
    });
    if (collisions.length > 10) {
      lines.push(`- ...and ${collisions.length - 10} more`);
    }
  }

  return lines.join('\n');
}

/**
 * Handle settings export flow.
 * @returns {Promise<void>}
 */
async function handleSettingsExportData() {
  if (dataTransferInProgress) return;
  const scopePayload = buildSettingsDataTransferScopePayload();
  setSettingsDataTransferBusy(true);
  resetSettingsDataTransferFeedback();
  setSettingsDataTransferStatus('Choose where to save the export file.', 'info');

  try {
    const pickResult = await window.electronAPI.pickExportFile(scopePayload);
    if (!pickResult?.success) {
      if (pickResult?.cancelled) {
        setSettingsDataTransferStatus('Export cancelled.', 'info');
      } else {
        setSettingsDataTransferStatus(pickResult?.error || 'Failed to choose export file.', 'error');
      }
      return;
    }

    setSettingsDataTransferStatus('Exporting data...', 'info');
    const result = await window.electronAPI.exportAppData({
      filePath: pickResult.filePath,
      ...scopePayload
    });

    if (!result?.success) {
      setSettingsDataTransferStatus(result?.error || 'Export failed.', 'error');
      return;
    }

    const templateCount = Number(result?.summary?.templateCount || 0);
    const interactionCount = Number(result?.summary?.interactionCount || 0);
    const durationMs = Number(result?.durationMs || 0);
    setSettingsDataTransferStatus(`Export completed in ${durationMs}ms.`, 'success');
    setSettingsDataTransferResult(
      `File: ${result.filePath}\nActions exported: ${templateCount}\nHistory rows exported: ${interactionCount}`
    );
    showNotification('Data export completed.', 'success');
  } catch (error) {
    setSettingsDataTransferStatus(`Export failed: ${error?.message || error}`, 'error');
  } finally {
    setSettingsDataTransferBusy(false);
  }
}

/**
 * Handle settings import flow.
 * @returns {Promise<void>}
 */
async function handleSettingsImportData() {
  if (dataTransferInProgress) return;
  const scopePayload = buildSettingsDataTransferScopePayload();
  setSettingsDataTransferBusy(true);
  resetSettingsDataTransferFeedback();
  setSettingsDataTransferStatus('Choose an import file.', 'info');

  try {
    const pickResult = await window.electronAPI.pickImportFile();
    if (!pickResult?.success) {
      if (pickResult?.cancelled) {
        setSettingsDataTransferStatus('Import cancelled.', 'info');
      } else {
        setSettingsDataTransferStatus(pickResult?.error || 'Failed to choose import file.', 'error');
      }
      return;
    }

    setSettingsDataTransferStatus('Importing data...', 'info');
    const result = await window.electronAPI.importAppData({
      filePath: pickResult.filePath,
      ...scopePayload
    });

    if (!result?.success) {
      setSettingsDataTransferStatus(result?.error || 'Import failed.', 'error');
      return;
    }

    setSettingsDataTransferStatus('Import completed.', 'success');
    setSettingsDataTransferResult(formatSettingsImportSummary(result));
    if (scopePayload.includeHistory) {
      window.dispatchEvent(new CustomEvent('history-imported'));
    }
    showNotification('Data import completed.', 'success');
  } catch (error) {
    setSettingsDataTransferStatus(`Import failed: ${error?.message || error}`, 'error');
  } finally {
    setSettingsDataTransferBusy(false);
  }
}

/**
 * Convert one date input value to ISO start-of-day timestamp.
 * @param {string} value - Date input value.
 * @returns {string|null}
 */
function toIsoStartOfDay(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(`${value.trim()}T00:00:00.000`);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString();
}

/**
 * Convert one date input value to ISO end-of-day timestamp.
 * @param {string} value - Date input value.
 * @returns {string|null}
 */
function toIsoEndOfDay(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(`${value.trim()}T23:59:59.999`);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString();
}

/**
 * Format date input value for user-facing labels.
 * @param {string} value - Raw date input value.
 * @returns {string}
 */
function formatDateInputLabel(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  const parsed = Date.parse(`${value.trim()}T00:00:00.000`);
  if (Number.isNaN(parsed)) return value;
  return new Date(parsed).toLocaleDateString();
}

/**
 * Apply custom-range enablement state for settings cleanup controls.
 * @returns {void}
 */
function syncSettingsHistoryCleanupDateInputsState() {
  const dom = getDomElements();
  const isCustom = String(dom.settingsHistoryBulkPreset?.value || '') === 'custom';
  if (dom.settingsHistoryBulkFromDate) {
    dom.settingsHistoryBulkFromDate.disabled = !isCustom;
  }
  if (dom.settingsHistoryBulkToDate) {
    dom.settingsHistoryBulkToDate.disabled = !isCustom;
  }
}

/**
 * Reset pending settings cleanup confirmation state.
 * @returns {void}
 */
function resetSettingsHistoryCleanupConfirmationState() {
  const dom = getDomElements();
  pendingHistoryBulkDeleteRange = null;
  if (dom.settingsHistoryBulkConfirmRow) {
    dom.settingsHistoryBulkConfirmRow.style.display = 'none';
  }
}

/**
 * Set settings history cleanup status message visibility and style.
 * @param {string} message - Status message.
 * @param {string} type - Status type class suffix.
 * @returns {void}
 */
function setSettingsHistoryCleanupStatus(message, type) {
  const dom = getDomElements();
  if (!dom.settingsHistoryBulkPreviewStatus) return;
  if (!message) {
    dom.settingsHistoryBulkPreviewStatus.style.display = 'none';
    dom.settingsHistoryBulkPreviewStatus.textContent = '';
    return;
  }
  dom.settingsHistoryBulkPreviewStatus.style.display = 'block';
  dom.settingsHistoryBulkPreviewStatus.textContent = message;
  dom.settingsHistoryBulkPreviewStatus.className = `settings-status settings-status-${type}`;
}

/**
 * Build the selected history cleanup range payload from settings controls.
 * @returns {{success: boolean, range?: {dateFrom: string|null, dateTo: string|null, label: string}, error?: string}}
 */
function buildSettingsHistoryCleanupRange() {
  const dom = getDomElements();
  const preset = String(dom.settingsHistoryBulkPreset?.value || '').trim();
  const now = Date.now();

  if (preset === '7d' || preset === '30d' || preset === '90d') {
    const days = Number(preset.replace('d', ''));
    return {
      success: true,
      range: {
        dateFrom: new Date(now - (days * 24 * 60 * 60 * 1000)).toISOString(),
        dateTo: new Date(now).toISOString(),
        label: `Last ${days} days`
      }
    };
  }

  if (preset !== 'custom') {
    return { success: false, error: 'Please select a valid cleanup range.' };
  }

  const fromValue = String(dom.settingsHistoryBulkFromDate?.value || '').trim();
  const toValue = String(dom.settingsHistoryBulkToDate?.value || '').trim();
  const dateFrom = toIsoStartOfDay(fromValue);
  const dateTo = toIsoEndOfDay(toValue);

  if (!dateFrom && !dateTo) {
    return { success: false, error: 'Choose a custom from date, to date, or both.' };
  }
  if (fromValue && !dateFrom) {
    return { success: false, error: 'Invalid custom "from" date.' };
  }
  if (toValue && !dateTo) {
    return { success: false, error: 'Invalid custom "to" date.' };
  }
  if (dateFrom && dateTo && Date.parse(dateFrom) > Date.parse(dateTo)) {
    return { success: false, error: '"From" date must be earlier than or equal to "To" date.' };
  }

  const fromLabel = formatDateInputLabel(fromValue);
  const toLabel = formatDateInputLabel(toValue);
  const label = fromLabel && toLabel
    ? `${fromLabel} to ${toLabel}`
    : fromLabel
      ? `From ${fromLabel}`
      : `Until ${toLabel}`;

  return {
    success: true,
    range: { dateFrom, dateTo, label }
  };
}

/**
 * Preview cleanup scope and require explicit confirmation in settings.
 * @returns {Promise<void>}
 */
async function handlePreviewSettingsHistoryCleanup() {
  const rangeResult = buildSettingsHistoryCleanupRange();
  if (!rangeResult.success) {
    resetSettingsHistoryCleanupConfirmationState();
    setSettingsHistoryCleanupStatus(rangeResult.error || 'Invalid cleanup range.', 'error');
    return;
  }

  try {
    const preview = await window.electronAPI.previewDeleteInteractionsByPeriod({
      dateFrom: rangeResult.range.dateFrom,
      dateTo: rangeResult.range.dateTo
    });
    if (!preview?.success) {
      resetSettingsHistoryCleanupConfirmationState();
      setSettingsHistoryCleanupStatus(preview?.error || 'Failed to preview cleanup scope.', 'error');
      return;
    }

    const conversationCount = Number(preview?.conversationCount || 0);
    if (conversationCount <= 0) {
      resetSettingsHistoryCleanupConfirmationState();
      setSettingsHistoryCleanupStatus(`No chats matched "${rangeResult.range.label}".`, 'info');
      return;
    }

    pendingHistoryBulkDeleteRange = {
      ...rangeResult.range,
      conversationCount
    };

    setSettingsHistoryCleanupStatus(
      `Found ${conversationCount} chat${conversationCount === 1 ? '' : 's'} in "${rangeResult.range.label}". Click "Delete Chats" to confirm.`,
      'info'
    );

    const dom = getDomElements();
    if (dom.settingsHistoryBulkConfirmRow) {
      dom.settingsHistoryBulkConfirmRow.style.display = 'flex';
    }
  } catch (error) {
    resetSettingsHistoryCleanupConfirmationState();
    setSettingsHistoryCleanupStatus(`Cleanup preview failed: ${error?.message || error}`, 'error');
  }
}

/**
 * Cancel pending settings cleanup confirmation.
 * @returns {void}
 */
function handleCancelSettingsHistoryCleanup() {
  resetSettingsHistoryCleanupConfirmationState();
  setSettingsHistoryCleanupStatus('', 'info');
}

/**
 * Execute confirmed history cleanup from settings.
 * @returns {Promise<void>}
 */
async function handleConfirmSettingsHistoryCleanup() {
  if (!pendingHistoryBulkDeleteRange) {
    resetSettingsHistoryCleanupConfirmationState();
    setSettingsHistoryCleanupStatus('', 'info');
    return;
  }

  try {
    const result = await window.electronAPI.deleteInteractionsByPeriod({
      dateFrom: pendingHistoryBulkDeleteRange.dateFrom,
      dateTo: pendingHistoryBulkDeleteRange.dateTo
    });
    if (!result?.success) {
      setSettingsHistoryCleanupStatus(result?.error || 'Failed to delete chats by time period.', 'error');
      return;
    }

    const deletedConversationCount = Number(result?.deletedConversationCount || 0);
    const deletedInteractionCount = Number(result?.deletedInteractionCount || 0);
    resetSettingsHistoryCleanupConfirmationState();
    setSettingsHistoryCleanupStatus(
      `Deleted ${deletedConversationCount} chat${deletedConversationCount === 1 ? '' : 's'} and ${deletedInteractionCount} message${deletedInteractionCount === 1 ? '' : 's'}.`,
      'success'
    );
    window.dispatchEvent(new CustomEvent('history-bulk-deleted'));
    showNotification('History cleanup completed.', 'success');
  } catch (error) {
    setSettingsHistoryCleanupStatus(`History cleanup failed: ${error?.message || error}`, 'error');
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

    const rowEl = document.createElement('div');
    rowEl.className = 'provider-override-row';
    rowEl.dataset.providerKey = row.key;

    const labelEl = document.createElement('div');
    labelEl.className = 'provider-override-label';
    labelEl.textContent = row.label;

    const modelButton = document.createElement('button');
    modelButton.type = 'button';
    modelButton.className = 'btn btn-secondary provider-override-model-btn';
    modelButton.dataset.providerPicker = row.key;
    modelButton.textContent = selectedModelId
      ? getOverrideModelLabel(row.key, selectedModelId)
      : 'Automatic';

    rowEl.appendChild(labelEl);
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
  const selectedModelId = providerModelOverrides[providerKey] || '';
  popoverTitle.textContent = `${row.label}: select model`;
  grid.innerHTML = '';

  const automaticCard = document.createElement('button');
  automaticCard.type = 'button';
  automaticCard.className = 'provider-model-card provider-model-card-automatic';
  if (!selectedModelId) {
    automaticCard.classList.add('is-active');
  }

  const automaticTitle = document.createElement('div');
  automaticTitle.className = 'provider-model-card-id';
  automaticTitle.textContent = 'Automatic';

  const automaticMeta = document.createElement('div');
  automaticMeta.className = 'provider-model-card-meta';
  automaticMeta.textContent = 'Use startup prewarm routing.';

  automaticCard.appendChild(automaticTitle);
  automaticCard.appendChild(automaticMeta);
  automaticCard.addEventListener('click', async () => {
    await persistProviderOverride(providerKey, null);
    closeProviderModelPopover();
  });
  grid.appendChild(automaticCard);

  if (list.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'provider-model-card';
    empty.textContent = 'No specific models available.';
    empty.style.cursor = 'default';
    grid.appendChild(empty);
  } else {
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
    providerModelCatalogSource = catalogPayload?.source || 'not-started';
    providerModelCatalog = catalogPayload?.modelCatalog || { providers: {}, free: [] };
    updateProviderCatalogStatus();
    renderProviderOverrideRows();
  } catch {
    providerModelOverrides = {};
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
  ensureSettingsNavListeners();
  ensureSyncStatusListeners();

  dom.settingsBtn.addEventListener('click', openSettingsModal);
  dom.closeSettingsModalBtn.addEventListener('click', closeSettingsModal);

  dom.settingsModal.addEventListener('click', (e) => {
    if (e.target === dom.settingsModal) {
      closeSettingsModal();
    }
  });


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
  dom.revisitOnboardingBtn?.addEventListener('click', async () => {
    closeSettingsModal();
    const fallbackHotkey = await window.electronAPI.getHotkey().catch(() => null);
    const overlay = document.getElementById('onboardingOverlay');
    const hotkeyEl = document.getElementById('onboardingHotkey');
    if (hotkeyEl) hotkeyEl.textContent = fallbackHotkey || 'Control+Space';
    overlay?.classList.add('active');
    overlay?.setAttribute('aria-hidden', 'false');
  });
  dom.appThemeSelect?.addEventListener('change', () => {
    void handleAppThemeChange();
  });

  dom.connectOpenrouterOAuthBtn?.addEventListener('click', handleConnectOpenRouterOAuth);
  dom.cancelOpenrouterOAuthBtn?.addEventListener('click', handleCancelOpenRouterOAuth);
  dom.clearOpenrouterKeyBtn?.addEventListener('click', handleClearOpenrouterKey);
  dom.connectGoogleSyncBtn?.addEventListener('click', () => {
    void handleConnectGoogleSync();
  });
  dom.disconnectGoogleSyncBtn?.addEventListener('click', () => {
    void handleDisconnectGoogleSync();
  });
  dom.runGoogleSyncNowBtn?.addEventListener('click', () => {
    void handleRunGoogleSyncNow();
  });
  dom.activateLicenseBtn?.addEventListener('click', () => {
    void handleActivateLicense();
  });
  dom.deactivateLicenseBtn?.addEventListener('click', () => {
    void handleDeactivateLicense();
  });

  if (!authStatusListenerAttached) {
    window.electronAPI.onOpenRouterAuthChanged((status) => {
      applyOpenRouterAuthStatusToUi(status || {});
    });
    authStatusListenerAttached = true;
  }

  dom.saveLlmParamsBtn?.addEventListener('click', handleSaveLlmParams);
  dom.settingsExportDataBtn?.addEventListener('click', () => {
    void handleSettingsExportData();
  });
  dom.settingsImportDataBtn?.addEventListener('click', () => {
    void handleSettingsImportData();
  });
  dom.settingsDataTransferScope?.addEventListener('change', () => {
    resetSettingsDataTransferFeedback();
  });
  dom.settingsHistoryBulkPreset?.addEventListener('change', () => {
    syncSettingsHistoryCleanupDateInputsState();
    handleCancelSettingsHistoryCleanup();
  });
  dom.settingsHistoryBulkPreviewBtn?.addEventListener('click', () => {
    void handlePreviewSettingsHistoryCleanup();
  });
  dom.settingsHistoryBulkCancelBtn?.addEventListener('click', handleCancelSettingsHistoryCleanup);
  dom.settingsHistoryBulkConfirmBtn?.addEventListener('click', () => {
    void handleConfirmSettingsHistoryCleanup();
  });
}
