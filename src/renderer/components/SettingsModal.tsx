import type { JSX } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { buildAcceleratorFromKeyboardEvent } from '../modules/accelerators.js';
import { formatHotkeyForDisplay, maskAccountLabel, maskEmail } from '../modules/utils.js';
import {
  formatProviderModelMeta,
  formatSyncDetails,
  getOverrideModelLabel,
  getProviderCatalogList,
  PROVIDER_OVERRIDE_ROWS,
  type SettingsStore
} from '../stores/settings-store';
import { useVanillaStore } from '../stores/use-store';
import { ApiKeyConnectionCard } from './ApiKeyConnectionCard';
import { WebSearchSettingsCard } from './WebSearchSettingsCard';

export interface SettingsModalProps {
  store: SettingsStore;
}

const SETTINGS_NAV_ITEMS: Array<{ key: string; label: string }> = [
  { key: 'hotkey', label: 'Shortcut' },
  { key: 'startup', label: 'Startup' },
  { key: 'appearance', label: 'Appearance' },
  { key: 'provider-models', label: 'Provider Models' },
  { key: 'openrouter', label: 'OpenRouter' },
  { key: 'chatgpt', label: 'ChatGPT Plan' },
  { key: 'api-keys', label: 'API Keys & Local' },
  { key: 'web-search', label: 'Web Search' },
  { key: 'tools-approvals', label: 'Tools & Approvals' },
  { key: 'cloud-sync', label: 'Cloud Sync' },
  { key: 'updates', label: 'Updates' },
  { key: 'support', label: 'Support the Project' },
  { key: 'history-cleanup', label: 'History Cleanup' }
];

/**
 * Compute the active settings section key from the content container scroll position.
 * @param {HTMLDivElement} container - Scrollable settings content element.
 * @returns {string}
 */
function resolveActiveSectionFromScroll(container: HTMLDivElement): string {
  const sections = Array.from(container.querySelectorAll<HTMLElement>('[data-settings-section]'));
  if (sections.length === 0) return '';

  if (container.scrollTop > 0 && container.scrollTop + container.clientHeight >= container.scrollHeight - 1) {
    return String(sections[sections.length - 1].dataset.settingsSection || '');
  }

  const marker = container.scrollTop + 40;
  let active = sections[0];
  for (const section of sections) {
    if (section.offsetTop <= marker) {
      active = section;
    } else {
      break;
    }
  }
  return String(active.dataset.settingsSection || '');
}

/**
 * Position the provider model picker popover clamped inside the current viewport.
 * @param {HTMLDivElement} popover - Popover container element.
 * @param {HTMLElement} triggerButton - Button that opened the popover.
 * @returns {void}
 */
function clampProviderPopoverToViewport(popover: HTMLDivElement, triggerButton: HTMLElement): void {
  const triggerRect = triggerButton.getBoundingClientRect();
  const desiredWidth = Math.min(280, window.innerWidth - 32);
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
 * Render the Settings modal backed by SettingsStore.
 * @param {SettingsModalProps} props - Component props.
 * @returns {JSX.Element}
 */
export function SettingsModal({ store }: SettingsModalProps): JSX.Element {
  const isOpen = useVanillaStore(store, (state) => state.settingsOpen);
  const activeSection = useVanillaStore(store, (state) => state.activeSection);
  const savedHotkey = useVanillaStore(store, (state) => state.savedHotkey);
  const recordedHotkey = useVanillaStore(store, (state) => state.recordedHotkey);
  const isRecordingHotkey = useVanillaStore(store, (state) => state.isRecordingHotkey);
  const recordingPreviewHotkey = useVanillaStore(store, (state) => state.recordingPreviewHotkey);
  const hotkeyStatus = useVanillaStore(store, (state) => state.hotkeyStatus);
  const launchAtLogin = useVanillaStore(store, (state) => state.launchAtLogin);
  const theme = useVanillaStore(store, (state) => state.theme);
  const usageDisplaySettings = useVanillaStore(store, (state) => state.usageDisplaySettings);
  const toolApprovalSettings = useVanillaStore(store, (state) => state.toolApprovalSettings);
  const providerModelOverrides = useVanillaStore(store, (state) => state.providerModelOverrides);
  const providerModelCatalog = useVanillaStore(store, (state) => state.providerModelCatalog);
  const providerModelCatalogSource = useVanillaStore(store, (state) => state.providerModelCatalogSource);
  const openProviderPopoverKey = useVanillaStore(store, (state) => state.openProviderPopoverKey);
  const openRouterStatus = useVanillaStore(store, (state) => state.openRouterStatus);
  const openRouterStatusError = useVanillaStore(store, (state) => state.openRouterStatusError);
  const chatGptStatus = useVanillaStore(store, (state) => state.chatGptStatus);
  const chatGptStatusError = useVanillaStore(store, (state) => state.chatGptStatusError);
  const selectedChatGptAccountId = useVanillaStore(store, (state) => state.selectedChatGptAccountId);
  const syncStatus = useVanillaStore(store, (state) => state.syncStatus);
  const syncActionInProgress = useVanillaStore(store, (state) => state.syncActionInProgress);
  const appUpdateStatus = useVanillaStore(store, (state) => state.appUpdateStatus);
  const cleanupPreset = useVanillaStore(store, (state) => state.cleanupPreset);
  const cleanupFromDate = useVanillaStore(store, (state) => state.cleanupFromDate);
  const cleanupToDate = useVanillaStore(store, (state) => state.cleanupToDate);
  const cleanupStatus = useVanillaStore(store, (state) => state.cleanupStatus);
  const pendingCleanupRange = useVanillaStore(store, (state) => state.pendingCleanupRange);
  const scrollSectionRequest = useVanillaStore(store, (state) => state.scrollSectionRequest);

  const contentRef = useRef<HTMLDivElement | null>(null);
  const hotkeyInputRef = useRef<HTMLInputElement | null>(null);
  const themeLightBtnRef = useRef<HTMLButtonElement | null>(null);
  const themeDarkBtnRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [blockedPatternsDraft, setBlockedPatternsDraft] = useState(
    toolApprovalSettings.blockedFilePatterns.join('\n')
  );
  const [blockedPatternsSaved, setBlockedPatternsSaved] = useState(false);

  useEffect(() => {
    setBlockedPatternsDraft(toolApprovalSettings.blockedFilePatterns.join('\n'));
  }, [toolApprovalSettings.blockedFilePatterns]);

  const scrollToSection = useCallback((sectionKey: string, behavior: ScrollBehavior) => {
    const container = contentRef.current;
    if (!container) return;
    const target = container.querySelector<HTMLElement>(`[data-settings-section="${sectionKey}"]`);
    if (!target) return;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    container.scrollTo({
      top: Math.max(0, target.offsetTop),
      behavior: reducedMotion ? 'auto' : behavior
    });
    store.getState().setActiveSection(sectionKey);
  }, [store]);

  useEffect(() => {
    if (isRecordingHotkey) {
      hotkeyInputRef.current?.focus();
    }
  }, [isRecordingHotkey]);

  useEffect(() => {
    const container = contentRef.current;
    if (!container) return;

    const handleScroll = (): void => {
      if (!store.getState().settingsOpen) return;
      const nextSection = resolveActiveSectionFromScroll(container);
      if (nextSection && nextSection !== store.getState().activeSection) {
        store.getState().setActiveSection(nextSection);
      }
    };

    const handleManualInteract = (): void => {
      store.getState().clearScrollSectionRequest();
    };

    container.addEventListener('scroll', handleScroll, { passive: true });
    container.addEventListener('wheel', handleManualInteract, { passive: true });
    container.addEventListener('pointerdown', handleManualInteract, { passive: true });
    container.addEventListener('touchstart', handleManualInteract, { passive: true });
    const observer = new ResizeObserver(() => {
      if (store.getState().settingsOpen) {
        handleScroll();
      }
    });
    observer.observe(container);
    container.querySelectorAll<HTMLElement>('[data-settings-section]').forEach((section) => {
      observer.observe(section);
    });

    return () => {
      container.removeEventListener('scroll', handleScroll);
      container.removeEventListener('wheel', handleManualInteract);
      container.removeEventListener('pointerdown', handleManualInteract);
      container.removeEventListener('touchstart', handleManualInteract);
      observer.disconnect();
    };
  }, [store]);

  useLayoutEffect(() => {
    if (isOpen && scrollSectionRequest) {
      scrollToSection(scrollSectionRequest.section, 'auto');
    }
  }, [isOpen, scrollSectionRequest, scrollToSection]);

  useLayoutEffect(() => {
    if (!openProviderPopoverKey || !popoverRef.current) return;
    const trigger = contentRef.current?.querySelector<HTMLElement>(
      `[data-provider-picker="${openProviderPopoverKey}"]`
    );
    if (trigger) {
      clampProviderPopoverToViewport(popoverRef.current, trigger);
    }
  }, [openProviderPopoverKey, providerModelCatalog]);

  useEffect(() => {
    if (!openProviderPopoverKey) return;

    const handleDocumentClick = (event: MouseEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (popoverRef.current?.contains(target)) return;
      if (target instanceof HTMLElement && target.closest('[data-provider-picker]')) return;
      store.getState().closeProviderPopover();
    };

    const handleResize = (): void => {
      if (!popoverRef.current) return;
      const trigger = contentRef.current?.querySelector<HTMLElement>(
        `[data-provider-picker="${openProviderPopoverKey}"]`
      );
      if (trigger) {
        clampProviderPopoverToViewport(popoverRef.current, trigger);
      }
    };

    document.addEventListener('click', handleDocumentClick);
    window.addEventListener('resize', handleResize);
    return () => {
      document.removeEventListener('click', handleDocumentClick);
      window.removeEventListener('resize', handleResize);
    };
  }, [openProviderPopoverKey, store]);

  const handleBackdropClick = (event: MouseEvent): void => {
    if (event.target === event.currentTarget) {
      void store.getState().closeSettings();
    }
  };

  const handleHotkeyKeyDown = (event: KeyboardEvent): void => {
    if (!isRecordingHotkey) return;
    event.preventDefault();
    event.stopPropagation();
    const parsed = buildAcceleratorFromKeyboardEvent(event);
    void store.getState().handleRecordedHotkey(parsed);
  };

  const handleThemeGroupKeyDown = (event: KeyboardEvent): void => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const nextTheme = event.key === 'Home'
      ? 'light'
      : event.key === 'End'
        ? 'dark'
        : theme === 'light'
          ? 'dark'
          : 'light';
    const targetBtn = nextTheme === 'dark' ? themeDarkBtnRef.current : themeLightBtnRef.current;
    targetBtn?.focus();
    void store.getState().changeTheme(nextTheme);
  };

  const hotkeyDisplayValue = isRecordingHotkey
    ? formatHotkeyForDisplay(recordingPreviewHotkey || '')
    : formatHotkeyForDisplay(recordedHotkey || savedHotkey || '');

  const isSaveHotkeyDisabled = !recordedHotkey || recordedHotkey === savedHotkey;

  const isDarkTheme = theme === 'dark';

  const catalogStatusText = providerModelCatalogSource === 'api'
    ? 'Catalog loaded from OpenRouter models.'
    : providerModelCatalogSource === 'missing-key'
      ? 'Connect OpenRouter to load model lists. Automatic mode still works.'
      : providerModelCatalogSource === 'error'
        ? 'Could not refresh model catalog. Existing overrides remain unchanged.'
        : 'Loading provider model catalog...';

  const catalogStatusClass = providerModelCatalogSource === 'api'
    ? 'settings-status settings-status-success'
    : providerModelCatalogSource === 'error'
      ? 'settings-status settings-status-error'
      : 'settings-status settings-status-info';

  const openRouterDotClass = openRouterStatusError || !openRouterStatus.encryptionAvailable
    ? 'status-indicator-dot error'
    : openRouterStatus.authInProgress
      ? 'status-indicator-dot pending'
      : openRouterStatus.hasKey
        ? 'status-indicator-dot connected'
        : 'status-indicator-dot disconnected';

  const openRouterStatusClass = openRouterStatusError || !openRouterStatus.encryptionAvailable
    ? 'settings-status settings-status-error'
    : openRouterStatus.hasKey && !openRouterStatus.authInProgress
      ? 'settings-status settings-status-success'
      : 'settings-status settings-status-info';

  const openRouterStatusMessage = openRouterStatusError
    ? openRouterStatusError
    : !openRouterStatus.encryptionAvailable
      ? 'Encryption unavailable on this system.'
      : openRouterStatus.authInProgress
        ? 'Waiting for OpenRouter login to complete in your browser...'
        : openRouterStatus.hasKey
          ? 'Connected'
          : 'Disconnected';

  const chatGptBusy = chatGptStatus.authInProgress || chatGptStatus.disconnecting;
  const chatGptDotClass = chatGptBusy
    ? 'status-indicator-dot pending'
    : chatGptStatus.connected
      ? 'status-indicator-dot connected'
      : 'status-indicator-dot disconnected';
  const chatGptStatusClass = chatGptStatus.connected && !chatGptBusy
    ? 'settings-status settings-status-success'
    : 'settings-status settings-status-info';
  const chatGptStatusMessage = chatGptStatusError
    ? chatGptStatusError
    : chatGptStatus.disconnecting
      ? 'Signing out of ChatGPT...'
      : chatGptStatus.authInProgress
        ? 'Waiting for ChatGPT sign-in in browser...'
        : chatGptStatus.connected
          ? (chatGptStatus.hasPlanUse
            ? 'Connected — plan usage enabled'
            : 'Signed in — reconnect to enable ChatGPT plan usage')
          : (chatGptStatus.error || 'Disconnected');

  const syncDotClass = !syncStatus.configured || (!syncStatus.syncing && syncStatus.lastError)
    ? 'status-indicator-dot error'
    : syncStatus.syncing
      ? 'status-indicator-dot pending'
      : syncStatus.connected
        ? 'status-indicator-dot connected'
        : 'status-indicator-dot disconnected';
  const syncStatusClass = !syncStatus.configured || (!syncStatus.syncing && syncStatus.lastError)
    ? 'settings-status settings-status-error'
    : syncStatus.connected && !syncStatus.syncing
      ? 'settings-status settings-status-success'
      : 'settings-status settings-status-info';
  const syncStatusMessage = !syncStatus.configured
    ? 'Google Drive sync is not configured.'
    : syncStatus.syncing
      ? 'Syncing actions and history with Google Drive...'
      : syncStatus.connected && !syncStatus.lastError
        ? (syncStatus.lastSyncAt
          ? `Connected (Last sync: ${new Date(syncStatus.lastSyncAt).toLocaleString()})`
          : 'Connected')
        : syncStatus.lastError
          ? `Sync error: ${syncStatus.lastError}`
          : 'Disconnected';
  const syncDisableAll = syncActionInProgress || syncStatus.syncing;

  const lastCheckedLabel = appUpdateStatus.lastCheckedAt
    ? new Date(appUpdateStatus.lastCheckedAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
    : null;
  const appUpdateDotClass = appUpdateStatus.phase === 'error'
    ? 'status-indicator-dot error'
    : appUpdateStatus.phase === 'checking' || appUpdateStatus.phase === 'available' || appUpdateStatus.phase === 'downloading'
      ? 'status-indicator-dot pending'
      : appUpdateStatus.phase === 'up-to-date' || appUpdateStatus.phase === 'downloaded'
        ? 'status-indicator-dot connected'
        : 'status-indicator-dot disconnected';
  const appUpdateStatusClass = appUpdateStatus.phase === 'error'
    ? 'settings-status settings-status-error'
    : appUpdateStatus.phase === 'up-to-date' || appUpdateStatus.phase === 'downloaded'
      ? 'settings-status settings-status-success'
      : 'settings-status settings-status-info';
  const appUpdateStatusMessage = appUpdateStatus.phase === 'checking'
    ? 'Checking for updates...'
    : appUpdateStatus.phase === 'up-to-date'
      ? (lastCheckedLabel ? `Up to date · Checked ${lastCheckedLabel}` : 'Up to date')
      : appUpdateStatus.phase === 'available'
        ? `Version ${appUpdateStatus.latestVersion} available`
        : appUpdateStatus.phase === 'downloading'
          ? `Downloading v${appUpdateStatus.latestVersion}...`
          : appUpdateStatus.phase === 'downloaded'
            ? `Version ${appUpdateStatus.latestVersion} ready to install`
            : appUpdateStatus.phase === 'error'
              ? (appUpdateStatus.error || 'Update check failed.')
              : 'Not checked yet';

  const activePopoverRow = openProviderPopoverKey
    ? PROVIDER_OVERRIDE_ROWS.find((row) => row.key === openProviderPopoverKey) || null
    : null;
  const activePopoverModels = openProviderPopoverKey
    ? getProviderCatalogList(providerModelCatalog, openProviderPopoverKey)
    : [];
  const activePopoverSelectedId = openProviderPopoverKey
    ? (providerModelOverrides[openProviderPopoverKey] || '')
    : '';

  const isCustomCleanup = cleanupPreset === 'custom';

  return (
    <div id="settingsModal" className={isOpen ? 'modal active' : 'modal'} onClick={handleBackdropClick}>
      <div className="modal-content settings-modal-content" role="dialog" aria-modal="true" aria-labelledby="settingsModalTitle">
        <div className="modal-header">
          <div className="settings-modal-header-left">
            <span className="settings-modal-header-icon" aria-hidden="true">
              <img className="theme-icon-light" src="../../assets/icons/day/ic_settings_wind.svg" alt="" />
              <img className="theme-icon-dark" src="../../assets/icons/night/ic_settings-wind.svg" alt="" />
            </span>
            <h3 className="settings-modal-title" id="settingsModalTitle">SETTINGS</h3>
          </div>
          <button
            type="button"
            className="close-btn"
            id="closeSettingsModal"
            aria-label="Close dialog"
            onClick={() => {
              void store.getState().closeSettings();
            }}
          >
            <img className="theme-icon-light" src="../../assets/icons/day/ic_wind-close.svg" alt="" />
            <img className="theme-icon-dark" src="../../assets/icons/night/ic_settings-close.svg" alt="" />
          </button>
        </div>

        <div className="modal-body settings-modal-layout">
          <nav id="settingsNav" className="settings-nav" aria-label="Settings sections">
            {SETTINGS_NAV_ITEMS.map((item) => {
              const isActive = activeSection === item.key;
              return (
                <button
                  key={item.key}
                  className={isActive ? 'settings-nav-item is-active' : 'settings-nav-item'}
                  type="button"
                  data-settings-nav-target={item.key}
                  aria-current={isActive ? 'location' : undefined}
                  onClick={() => {
                    store.getState().clearScrollSectionRequest();
                    scrollToSection(item.key, 'smooth');
                  }}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div id="settingsContent" ref={contentRef} className="settings-content">
            <div className="settings-section" data-settings-section="hotkey">
              <h4>Quick Access Shortcut</h4>
              <p className="settings-description">Choose a keyboard shortcut to open Quick Access from anywhere.</p>
              <div className="form-group">
                <label htmlFor="hotkeyInput">Keyboard shortcut</label>
                <div className="settings-shortcut-control-row">
                  <button
                    id="recordHotkeyBtn"
                    className={isRecordingHotkey ? 'btn btn-outline recording' : 'btn btn-outline'}
                    type="button"
                    onClick={() => {
                      void store.getState().toggleHotkeyRecording();
                    }}
                  >
                    {isRecordingHotkey ? 'Recording...' : 'Record'}
                  </button>
                  <div className="settings-shortcut-display-box" id="settingsShortcutDisplayBox">
                    <span className="settings-shortcut-bracket" aria-hidden="true">
                      <img className="theme-icon-light" src="../../assets/icons/day/ic_frame-left.svg" alt="" />
                      <img className="theme-icon-dark" src="../../assets/icons/night/ic_frame-left.svg" alt="" />
                    </span>
                    <input
                      ref={hotkeyInputRef}
                      type="text"
                      id="hotkeyInput"
                      readOnly
                      aria-label="Keyboard shortcut"
                      placeholder="Press keys..."
                      value={hotkeyDisplayValue}
                      className="settings-shortcut-input"
                      onKeyDown={handleHotkeyKeyDown}
                    />
                    <span className="settings-shortcut-bracket" aria-hidden="true">
                      <img className="theme-icon-light" src="../../assets/icons/day/ic_frame-right.svg" alt="" />
                      <img className="theme-icon-dark" src="../../assets/icons/night/ic_frame-right.svg" alt="" />
                    </span>
                  </div>
                  <button
                    id="resetHotkeyBtn"
                    className="btn btn-secondary"
                    type="button"
                    onClick={() => {
                      void store.getState().resetHotkey();
                    }}
                  >
                    Reset to Default
                  </button>
                  <button
                    id="saveHotkeyBtn"
                    className="btn btn-primary"
                    type="button"
                    disabled={isSaveHotkeyDisabled}
                    style={{ display: 'none' }}
                    onClick={() => {
                      void store.getState().saveHotkey();
                    }}
                  >
                    Save Hotkey
                  </button>
                </div>
              </div>
              <div
                id="hotkeyStatus"
                className={hotkeyStatus ? `hotkey-status hotkey-status-${hotkeyStatus.type}` : 'hotkey-status'}
                style={{ display: hotkeyStatus ? 'block' : 'none' }}
              >
                {hotkeyStatus?.message || ''}
              </div>
              <div className="settings-hint-stack">
                <span className="settings-subtext">Default: Ctrl+Space</span>
                <span className="settings-subtext">Works even when ActionSight is minimized or hidden in the tray.</span>
              </div>
            </div>

            <div className="settings-section" data-settings-section="startup">
              <h4>Startup</h4>
              <p className="settings-description">Launch ActionSight automatically when you sign in to Windows or macOS.</p>
              <div className="settings-startup-controls">
                <label className="custom-checkbox-row">
                  <input
                    type="checkbox"
                    id="launchAtLoginCheckbox"
                    className="custom-checkbox-input"
                    checked={launchAtLogin.enabled}
                    disabled={launchAtLogin.updating || !launchAtLogin.supported}
                    onChange={(event) => {
                      void store.getState().toggleLaunchAtLogin(event.currentTarget.checked);
                    }}
                  />
                  <span className="custom-checkbox-mark" aria-hidden="true">
                    <span className="settings-checkbox-unchecked">
                      <img className="theme-icon-light" src="../../assets/icons/day/ic_no-check.svg" alt="" />
                      <img className="theme-icon-dark" src="../../assets/icons/night/ic_no-check.svg" alt="" />
                    </span>
                    <span className="settings-checkbox-checked">
                      <img className="theme-icon-light" src="../../assets/icons/day/ic_check.svg" alt="" />
                      <img className="theme-icon-dark" src="../../assets/icons/night/ic_check.svg" alt="" />
                    </span>
                  </span>
                  <span className="custom-checkbox-label">Launch at login</span>
                </label>
                <div className="settings-subtext settings-startup-hint">Starts in the background.</div>
                <div
                  id="launchAtLoginStatus"
                  className={launchAtLogin.error ? 'settings-status settings-status-error' : 'settings-status settings-status-info'}
                  style={{ display: launchAtLogin.error || !launchAtLogin.supported ? 'block' : 'none' }}
                >
                  {launchAtLogin.error
                    ? launchAtLogin.error
                    : !launchAtLogin.supported
                      ? 'Available in installed Windows/macOS builds only.'
                      : ''}
                </div>
                <div className="settings-tour-action">
                  <button
                    id="revisitOnboardingBtn"
                    className="btn btn-secondary"
                    type="button"
                    onClick={() => {
                      void store.getState().closeSettings().then(() => store.getState().openOnboarding());
                    }}
                  >
                    Revisit Onboarding Setup &amp; UI Tour
                  </button>
                </div>
              </div>
            </div>

            <div className="settings-section" data-settings-section="appearance">
              <h4>Appearance</h4>
              <p className="settings-description">Choose a theme and usage display preferences for all app windows.</p>
              <div
                className="theme-segmented-group"
                id="themeSegmentedGroup"
                role="radiogroup"
                aria-label="Theme selection"
                onKeyDown={handleThemeGroupKeyDown}
              >
                <button
                  ref={themeLightBtnRef}
                  type="button"
                  className={!isDarkTheme ? 'theme-segment-btn is-active' : 'theme-segment-btn'}
                  id="themeSegmentLightBtn"
                  data-theme-val="light"
                  role="radio"
                  aria-checked={!isDarkTheme ? 'true' : 'false'}
                  tabIndex={isDarkTheme ? -1 : 0}
                  onClick={() => {
                    void store.getState().changeTheme('light');
                  }}
                >
                  Light
                </button>
                <button
                  ref={themeDarkBtnRef}
                  type="button"
                  className={isDarkTheme ? 'theme-segment-btn is-active' : 'theme-segment-btn'}
                  id="themeSegmentDarkBtn"
                  data-theme-val="dark"
                  role="radio"
                  aria-checked={isDarkTheme ? 'true' : 'false'}
                  tabIndex={isDarkTheme ? 0 : -1}
                  onClick={() => {
                    void store.getState().changeTheme('dark');
                  }}
                >
                  Dark
                </button>
                <select
                  id="appThemeSelect"
                  style={{ display: 'none' }}
                  aria-hidden="true"
                  value={theme}
                  onChange={(event) => {
                    void store.getState().changeTheme(event.currentTarget.value);
                  }}
                >
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </select>
              </div>
              <div className="settings-usage-display-controls">
                <label className="custom-checkbox-row">
                  <input
                    type="checkbox"
                    id="showPerMessageUsageCheckbox"
                    className="custom-checkbox-input"
                    checked={usageDisplaySettings.showPerMessageUsage}
                    onChange={(event) => {
                      void store.getState().updateUsageDisplaySettings({
                        showPerMessageUsage: event.currentTarget.checked
                      });
                    }}
                  />
                  <span className="custom-checkbox-mark" aria-hidden="true">
                    <span className="settings-checkbox-unchecked">
                      <img className="theme-icon-light" src="../../assets/icons/day/ic_no-check.svg" alt="" />
                      <img className="theme-icon-dark" src="../../assets/icons/night/ic_no-check.svg" alt="" />
                    </span>
                    <span className="settings-checkbox-checked">
                      <img className="theme-icon-light" src="../../assets/icons/day/ic_check.svg" alt="" />
                      <img className="theme-icon-dark" src="../../assets/icons/night/ic_check.svg" alt="" />
                    </span>
                  </span>
                  <span className="custom-checkbox-label">Show per-message usage &amp; cost</span>
                </label>
                <label className="custom-checkbox-row">
                  <input
                    type="checkbox"
                    id="showConversationUsageCheckbox"
                    className="custom-checkbox-input"
                    checked={usageDisplaySettings.showConversationUsage}
                    onChange={(event) => {
                      void store.getState().updateUsageDisplaySettings({
                        showConversationUsage: event.currentTarget.checked
                      });
                    }}
                  />
                  <span className="custom-checkbox-mark" aria-hidden="true">
                    <span className="settings-checkbox-unchecked">
                      <img className="theme-icon-light" src="../../assets/icons/day/ic_no-check.svg" alt="" />
                      <img className="theme-icon-dark" src="../../assets/icons/night/ic_no-check.svg" alt="" />
                    </span>
                    <span className="settings-checkbox-checked">
                      <img className="theme-icon-light" src="../../assets/icons/day/ic_check.svg" alt="" />
                      <img className="theme-icon-dark" src="../../assets/icons/night/ic_check.svg" alt="" />
                    </span>
                  </span>
                  <span className="custom-checkbox-label">Show conversation total usage &amp; cost</span>
                </label>
              </div>
            </div>

            <div className="settings-section" data-settings-section="provider-models">
              <h4>Provider Models</h4>
              <p className="settings-description">Select a model for each provider route.</p>
              <div className="provider-override-headings" aria-hidden="true">
                <span>Provider</span>
                <span>Model</span>
              </div>
              <div id="providerModelOverridesContainer" className="provider-overrides-container">
                {PROVIDER_OVERRIDE_ROWS.map((row) => {
                  const selectedModelId = providerModelOverrides[row.key] || '';
                  const labelText = selectedModelId
                    ? getOverrideModelLabel(providerModelCatalog, row.key, selectedModelId)
                    : 'Automatic';

                  return (
                    <div key={row.key} className="provider-override-row" data-provider-key={row.key}>
                      <div className="provider-override-label">{row.label}</div>
                      <button
                        type="button"
                        className="btn btn-secondary provider-override-model-btn"
                        data-provider-picker={row.key}
                        title={`${row.label}: ${labelText}`}
                        aria-label={`${row.label} model: ${labelText}`}
                        onClick={() => store.getState().openProviderPopover(row.key)}
                      >
                        <span className="provider-override-model-label">{labelText}</span>
                        <span className="provider-override-model-arrow" aria-hidden="true">
                          <img className="theme-icon-light" src="../../assets/icons/day/ic_arrow_list-open.svg" alt="" aria-hidden="true" />
                          <img className="theme-icon-dark" src="../../assets/icons/night/ic_arrow_list-open.svg" alt="" aria-hidden="true" />
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
              <div id="providerModelCatalogStatus" className={catalogStatusClass}>
                {catalogStatusText}
              </div>
              <div
                ref={popoverRef}
                id="providerModelPickerPopover"
                className="provider-model-popover"
                style={{ display: openProviderPopoverKey ? 'flex' : 'none' }}
              >
                <div className="provider-model-popover-header">
                  <span id="providerModelPopoverTitle">
                    {activePopoverRow ? `${activePopoverRow.label}: select model` : 'Select model'}
                  </span>
                  <button
                    type="button"
                    id="closeProviderModelPopoverBtn"
                    className="close-btn provider-model-popover-close"
                    title="Close"
                    aria-label="Close"
                    onClick={() => store.getState().closeProviderPopover()}
                  >
                    &times;
                  </button>
                </div>
                <div id="providerModelPopoverGrid" className="provider-model-popover-grid">
                  {openProviderPopoverKey ? (
                    <>
                      <button
                        type="button"
                        className={!activePopoverSelectedId
                          ? 'provider-model-card provider-model-card-automatic is-active'
                          : 'provider-model-card provider-model-card-automatic'}
                        onClick={() => {
                          void store.getState().setProviderOverride(openProviderPopoverKey, null);
                        }}
                      >
                        <div className="provider-model-card-id">Automatic</div>
                        <div className="provider-model-card-meta">Use startup prewarm routing.</div>
                      </button>
                      {activePopoverModels.length === 0 ? (
                        <div className="provider-model-card" style={{ cursor: 'default' }}>
                          No specific models available.
                        </div>
                      ) : (
                        activePopoverModels.map((model) => (
                          <button
                            key={model.id}
                            type="button"
                            className={activePopoverSelectedId === model.id
                              ? 'provider-model-card is-active'
                              : 'provider-model-card'}
                            onClick={() => {
                              void store.getState().setProviderOverride(openProviderPopoverKey, model.id);
                            }}
                          >
                            <div className="provider-model-card-id">{model.id}</div>
                            <div className="provider-model-card-meta">
                              Created: {formatProviderModelMeta(model)}
                            </div>
                          </button>
                        ))
                      )}
                    </>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="settings-section" data-settings-section="openrouter">
              <h4>OpenRouter Connection</h4>
              <p className="settings-description">Use OAuth login. Your key stays local and encrypted on this device.</p>
              <div className="oauth-connect-row">
                <button
                  id="connectOpenrouterOAuthBtn"
                  className="btn btn-outline"
                  type="button"
                  disabled={openRouterStatus.authInProgress || !openRouterStatus.encryptionAvailable}
                  onClick={() => {
                    void store.getState().connectOpenRouterOAuth('settings');
                  }}
                >
                  {openRouterStatus.authInProgress ? 'Connecting to OpenRouter...' : 'Connect with OpenRouter'}
                </button>
                <button
                  id="cancelOpenrouterOAuthBtn"
                  className="btn btn-secondary"
                  type="button"
                  style={{ display: openRouterStatus.authInProgress ? 'inline-flex' : 'none' }}
                  disabled={!openRouterStatus.authInProgress}
                  onClick={() => {
                    void store.getState().cancelOpenRouterOAuth();
                  }}
                >
                  Cancel Login
                </button>
                <button
                  id="clearOpenrouterKeyBtn"
                  className="btn btn-secondary"
                  type="button"
                  onClick={() => {
                    void store.getState().clearOpenRouterKey();
                  }}
                >
                  Disconnect
                </button>
              </div>
              <div id="openrouterKeyStatus" className={openRouterStatusClass}>
                <span className={openRouterDotClass} aria-hidden="true" />
                <span className="status-indicator-text">{openRouterStatusMessage}</span>
              </div>
            </div>

            <div className="settings-section" data-settings-section="chatgpt">
              <h4>ChatGPT Plan</h4>
              <p className="settings-description">Connect your ChatGPT Plus or Pro subscription to use your plan models directly.</p>
              <div
                id="chatGptSavedAccounts"
                className="settings-hint-stack"
                style={{ display: chatGptStatus.accounts.length > 0 ? 'block' : 'none', marginBottom: '10px' }}
              >
                <label htmlFor="chatGptAccountSelect" className="settings-subtext">Saved ChatGPT accounts</label>
                <select
                  id="chatGptAccountSelect"
                  aria-label="Saved ChatGPT accounts"
                  value={selectedChatGptAccountId}
                  disabled={chatGptBusy}
                  onChange={(event) => store.getState().setSelectedChatGptAccountId(event.currentTarget.value)}
                >
                  {chatGptStatus.accounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {maskAccountLabel(account.label)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="oauth-connect-row">
                <button
                  id="connectChatGptBtn"
                  className="btn btn-outline"
                  type="button"
                  style={{ display: chatGptStatus.connected ? 'none' : 'inline-flex' }}
                  disabled={chatGptBusy}
                  onClick={() => {
                    void store.getState().connectChatGpt({ newAccount: false, source: 'settings' });
                  }}
                >
                  {chatGptStatus.authInProgress ? 'Connecting...' : 'Continue with ChatGPT'}
                </button>
                <button
                  id="reconnectChatGptBtn"
                  className="btn btn-outline"
                  type="button"
                  style={{ display: chatGptStatus.connected ? 'inline-flex' : 'none' }}
                  disabled={chatGptBusy}
                  onClick={() => {
                    void store.getState().connectChatGpt({ newAccount: false, source: 'settings' });
                  }}
                >
                  Continue with ChatGPT
                </button>
                <button
                  id="addChatGptAccountBtn"
                  className="btn btn-outline"
                  type="button"
                  style={{ display: chatGptStatus.accounts.length > 0 ? 'inline-flex' : 'none' }}
                  disabled={chatGptBusy}
                  onClick={() => {
                    void store.getState().connectChatGpt({ newAccount: true, source: 'settings' });
                  }}
                >
                  Add another account
                </button>
                <button
                  id="cancelChatGptAuthBtn"
                  className="btn btn-secondary"
                  type="button"
                  style={{ display: chatGptStatus.authInProgress ? 'inline-flex' : 'none' }}
                  onClick={() => {
                    void store.getState().cancelChatGptAuth();
                  }}
                >
                  Cancel Sign-in
                </button>
                <button
                  id="disconnectChatGptBtn"
                  className="btn btn-secondary"
                  type="button"
                  style={{ display: chatGptStatus.connected ? 'inline-flex' : 'none' }}
                  disabled={chatGptBusy}
                  onClick={() => {
                    void store.getState().disconnectChatGpt();
                  }}
                >
                  Disconnect
                </button>
              </div>
              <div id="chatGptStatus" className={chatGptStatusClass}>
                <span className={chatGptDotClass} aria-hidden="true" />
                <span className="status-indicator-text" id="chatGptStatusText">{chatGptStatusMessage}</span>
              </div>
              <div
                id="chatGptAccountDetails"
                className="settings-hint-stack"
                style={{ display: chatGptStatus.connected ? 'block' : 'none', marginTop: '10px' }}
              >
                <div id="chatGptAccountEmail" className="settings-subtext">
                  {chatGptStatus.email ? `Account: ${maskEmail(chatGptStatus.email)}` : ''}
                </div>
                <div id="chatGptAccountPlan" className="settings-subtext">
                  {chatGptStatus.hasPlanUse ? 'ChatGPT plan usage enabled' : 'Plan usage permission required'}
                </div>
                <div style={{ marginTop: '6px' }}>
                  <a
                    href="https://chatgpt.com/#settings"
                    id="manageChatGptUsageLink"
                    className="settings-subtext"
                    style={{ color: 'var(--accent)', textDecoration: 'underline' }}
                    onClick={(event) => {
                      event.preventDefault();
                      void store.getState().openChatGptUsageSettings();
                    }}
                  >
                    Manage usage on ChatGPT.com &nearr;
                  </a>
                </div>
              </div>
            </div>

            <div className="settings-section" data-settings-section="api-keys">
              <h4>API Keys &amp; Local Models</h4>
              <p className="settings-description">Connect using an API key (OpenRouter, Alibaba Cloud, xAI, DeepSeek) or a local OpenAI-compatible server (Ollama, LM Studio, llama.cpp). Keys stay encrypted on this device and are not synced.</p>
              <ApiKeyConnectionCard
                store={store}
                mode="settings"
                openRouterInputId="manualOpenrouterKeyInput"
                openRouterSaveBtnId="saveManualOpenrouterKeyBtn"
              />
            </div>

            <div className="settings-section" data-settings-section="web-search">
              <h4>Web Search</h4>
              <WebSearchSettingsCard store={store} mode="settings" />
            </div>

            <div className="settings-section" data-settings-section="tools-approvals">
              <h4>Tools &amp; Approvals</h4>
              <p className="settings-description">Control how ActionSight approves tool actions and protects sensitive files on this device. These settings are not synced.</p>
              <label className="settings-checkbox-row" htmlFor="autoApproveWritesToggle">
                <input
                  id="autoApproveWritesToggle"
                  type="checkbox"
                  checked={toolApprovalSettings.autoApproveWrites}
                  onChange={(event) => {
                    void store.getState().updateToolApprovalSettings({
                      autoApproveWrites: event.currentTarget.checked
                    });
                  }}
                />
                <span>
                  <strong>Auto-approve edits and writes</strong>
                  <br />
                  <span className="settings-description">Run write tools without asking for confirmation. Destructive actions (such as deletes) always ask, and blocked file patterns are never bypassed.</span>
                </span>
              </label>

              <div className="tools-approvals-patterns-block">
                <label className="tools-approvals-patterns-label" htmlFor="blockedFilePatternsInput">
                  Blocked File Patterns
                </label>
                <p className="settings-description">
                  Files matching these patterns are strictly blocked from tool access (one pattern per line). Supports <code>*</code>, <code>?</code>, <code>**</code>, and <code>!</code> exceptions such as <code>!.env.example</code>.
                </p>
                <textarea
                  id="blockedFilePatternsInput"
                  className="tools-approvals-patterns-input"
                  rows={6}
                  spellcheck={false}
                  value={blockedPatternsDraft}
                  onInput={(event) => {
                    setBlockedPatternsDraft((event.currentTarget as HTMLTextAreaElement).value);
                    setBlockedPatternsSaved(false);
                  }}
                />
                <div className="tools-approvals-patterns-actions">
                  <button
                    id="saveBlockedFilePatternsBtn"
                    className="btn btn-primary"
                    type="button"
                    onClick={() => {
                      const lines = blockedPatternsDraft
                        .split(/\r?\n/)
                        .map((line) => line.trim())
                        .filter((line) => line.length > 0);
                      void store.getState().updateToolApprovalSettings({ blockedFilePatterns: lines }).then(() => {
                        setBlockedPatternsSaved(true);
                      });
                    }}
                  >
                    Save Patterns
                  </button>
                  <button
                    id="resetBlockedFilePatternsBtn"
                    className="btn btn-secondary"
                    type="button"
                    onClick={() => {
                      void store.getState().resetBlockedFilePatterns().then(() => {
                        setBlockedPatternsSaved(true);
                      });
                    }}
                  >
                    Reset to defaults
                  </button>
                  {blockedPatternsSaved ? (
                    <span className="tools-approvals-saved-hint">Saved</span>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="settings-section" data-settings-section="cloud-sync">
              <h4>Cloud Sync</h4>
              <p className="settings-description">Sync actions and chat history through Google Drive. Local settings and secrets stay on this device.</p>
              <div className="oauth-connect-row">
                <button
                  id="connectGoogleSyncBtn"
                  className="btn btn-outline"
                  type="button"
                  disabled={syncDisableAll || Boolean(syncStatus.connected && !syncStatus.lastError)}
                  onClick={() => {
                    void store.getState().connectGoogleSync('settings');
                  }}
                >
                  {syncStatus.lastError ? 'Reconnect' : 'Connect Google Drive'}
                </button>
                <button
                  id="disconnectGoogleSyncBtn"
                  className="btn btn-secondary"
                  type="button"
                  disabled={syncDisableAll || !syncStatus.connected}
                  onClick={() => {
                    void store.getState().disconnectGoogleSync();
                  }}
                >
                  Disconnect
                </button>
                <button
                  id="runGoogleSyncNowBtn"
                  className="btn btn-secondary"
                  type="button"
                  disabled={syncDisableAll || !syncStatus.connected || !syncStatus.syncEnabled}
                  onClick={() => {
                    void store.getState().runGoogleSyncNow();
                  }}
                >
                  Sync Now
                </button>
              </div>
              <div id="googleSyncStatus" className={syncStatusClass}>
                <span className={syncDotClass} aria-hidden="true" />
                <span className="status-indicator-text">{syncStatusMessage}</span>
              </div>
              <pre
                id="googleSyncDetails"
                className="settings-data-transfer-result"
                style={{ display: syncStatus.lastError ? 'block' : 'none' }}
              >
                {formatSyncDetails(syncStatus)}
              </pre>
            </div>

            <div className="settings-section" data-settings-section="updates">
              <h4>Updates</h4>
              <p className="settings-description">
                {appUpdateStatus.currentVersion ? `Current version v${appUpdateStatus.currentVersion}` : 'Current version unknown'}
              </p>
              <div className="oauth-connect-row">
                {appUpdateStatus.phase === 'available' && appUpdateStatus.canAutoUpdate ? (
                  <button
                    id="downloadUpdateBtn"
                    className="btn btn-primary"
                    type="button"
                    onClick={() => {
                      void store.getState().downloadAppUpdate();
                    }}
                  >
                    Download &amp; Update
                  </button>
                ) : null}
                {appUpdateStatus.phase === 'downloaded' ? (
                  <button
                    id="installUpdateBtn"
                    className="btn btn-primary"
                    type="button"
                    onClick={() => {
                      void store.getState().installAppUpdate();
                    }}
                  >
                    Restart &amp; Update
                  </button>
                ) : null}
                {appUpdateStatus.phase !== 'downloaded' ? (
                  <button
                    id="checkForUpdatesBtn"
                    className="btn btn-outline"
                    type="button"
                    disabled={appUpdateStatus.phase === 'checking' || appUpdateStatus.phase === 'downloading'}
                    onClick={() => {
                      void store.getState().checkForAppUpdates();
                    }}
                  >
                    {appUpdateStatus.phase === 'checking' ? 'Checking...' : 'Check for Updates'}
                  </button>
                ) : null}
                <button
                  id="openReleasesBtn"
                  className="btn btn-secondary"
                  type="button"
                  onClick={() => {
                    void store.getState().openAppUpdateReleases();
                  }}
                >
                  GitHub Releases
                </button>
              </div>
              <div id="appUpdateStatus" className={appUpdateStatusClass}>
                <span className={appUpdateDotClass} aria-hidden="true" />
                <span className="status-indicator-text">{appUpdateStatusMessage}</span>
              </div>
              {appUpdateStatus.phase === 'available' && !appUpdateStatus.canAutoUpdate && appUpdateStatus.autoUpdateDisabledReason ? (
                <p className="settings-subtext" style={{ marginTop: '6px' }}>
                  {appUpdateStatus.autoUpdateDisabledReason}
                </p>
              ) : null}
              {appUpdateStatus.latestVersion && appUpdateStatus.releaseNotes && appUpdateStatus.phase !== 'up-to-date' ? (
                <pre className="settings-data-transfer-result settings-update-notes">
                  {appUpdateStatus.releaseNotes}
                </pre>
              ) : null}
            </div>

            <div className="settings-section" data-settings-section="support">
              <h4>Support the Project</h4>
              <p className="settings-description">ActionSight is free and open source. Your support helps fund continued development.</p>
              <p className="settings-subtext">Sponsorship is optional. All app features are available to everyone.</p>
              <div className="form-actions" style={{ marginTop: '12px' }}>
                <button
                  id="supportProjectBtn"
                  className="btn btn-secondary"
                  type="button"
                  onClick={() => {
                    void store.getState().openProjectSupport();
                  }}
                >
                  Sponsor the Development
                </button>
              </div>
            </div>

            <div className="settings-section" data-settings-section="history-cleanup">
              <h4>History Cleanup</h4>
              <p className="settings-description">Delete chats by last activity date.</p>
              <div className="settings-history-bulk-controls">
                <div className="custom-select-wrap settings-history-preset-wrap">
                  <select
                    id="settingsHistoryBulkPreset"
                    className="settings-history-bulk-select"
                    aria-label="History cleanup time period"
                    value={cleanupPreset}
                    onChange={(event) => store.getState().setCleanupPreset(event.currentTarget.value)}
                  >
                    <option value="older-30d">Older than 30 days</option>
                    <option value="older-90d">Older than 90 days</option>
                    <option value="older-180d">Older than 180 days</option>
                    <option value="7d">Last 7 days</option>
                    <option value="30d">Last 30 days</option>
                    <option value="90d">Last 90 days</option>
                    <option value="custom">Custom range</option>
                  </select>
                </div>
                <button
                  id="settingsHistoryBulkPreviewBtn"
                  className="btn btn-secondary settings-history-bulk-preview-btn"
                  type="button"
                  onClick={() => {
                    void store.getState().previewHistoryCleanup();
                  }}
                >
                  Preview
                </button>
              </div>
              <div className="settings-history-bulk-dates">
                <input
                  id="settingsHistoryBulkFromDate"
                  className="settings-history-bulk-date"
                  type="date"
                  aria-label="History cleanup from date"
                  disabled={!isCustomCleanup}
                  value={cleanupFromDate}
                  onInput={(event) => store.getState().setCleanupDates({ fromDate: event.currentTarget.value })}
                />
                <input
                  id="settingsHistoryBulkToDate"
                  className="settings-history-bulk-date"
                  type="date"
                  aria-label="History cleanup to date"
                  disabled={!isCustomCleanup}
                  value={cleanupToDate}
                  onInput={(event) => store.getState().setCleanupDates({ toDate: event.currentTarget.value })}
                />
              </div>
              <div
                id="settingsHistoryBulkPreviewStatus"
                className={cleanupStatus ? `settings-status settings-status-${cleanupStatus.type}` : 'settings-status settings-status-info'}
                style={{ display: cleanupStatus ? 'block' : 'none' }}
              >
                {cleanupStatus?.message || ''}
              </div>
              <div
                id="settingsHistoryBulkConfirmRow"
                className="form-actions"
                style={{ display: pendingCleanupRange ? 'flex' : 'none' }}
              >
                <button
                  id="settingsHistoryBulkCancelBtn"
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => store.getState().cancelHistoryCleanup()}
                >
                  Cancel
                </button>
                <button
                  id="settingsHistoryBulkConfirmBtn"
                  type="button"
                  className="btn btn-primary settings-history-bulk-confirm-btn"
                  onClick={() => {
                    void store.getState().confirmHistoryCleanup();
                  }}
                >
                  Delete Chats
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
