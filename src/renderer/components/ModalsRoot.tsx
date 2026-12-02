import { render, type JSX } from 'preact';
import { CatalogModal } from './CatalogModal';
import { OnboardingModal } from './OnboardingModal';
import { SettingsModal } from './SettingsModal';
import { TemplateModal } from './TemplateModal';
import { showNotification } from '../modules/notifications.js';
import { applyThemeToDocument } from '../modules/theme.js';
import { formatHotkeyForDisplay } from '../modules/utils.js';
import { createActionModalsStore, type ActionModalsStore } from '../stores/action-modals-store';
import { createSettingsStore, type SettingsStore } from '../stores/settings-store';
import type { ActionTemplate } from '../../types/electron-api';

export interface ModalsBridgeCallbacks {
  onStartGuidedTour?: (onComplete: () => void) => void;
  onTemplatesChanged?: (editedTemplateId?: number | null) => Promise<void> | void;
}

export interface ModalsBridge {
  actionModalsStore: ActionModalsStore;
  settingsStore: SettingsStore;
  openCatalogModal: () => Promise<void>;
  closeCatalogModal: () => void;
  openAddTemplateModal: () => Promise<void>;
  openEditTemplateModal: (template: ActionTemplate) => Promise<void>;
  closeTemplateModal: () => Promise<void>;
  openSettingsModal: (options?: { section?: string }) => Promise<void>;
  closeSettingsModal: () => Promise<void>;
  openOnboardingModal: (hotkey?: string | null) => Promise<void>;
  closeOnboardingModal: () => Promise<void>;
  dispose: () => void;
}

interface ModalsRootProps {
  actionModalsStore: ActionModalsStore;
  settingsStore: SettingsStore;
}

/**
 * Render all four Phase 1 Preact modals inside a single mounted root.
 * @param {ModalsRootProps} props - Store instances.
 * @returns {JSX.Element}
 */
function ModalsRoot({ actionModalsStore, settingsStore }: ModalsRootProps): JSX.Element {
  return (
    <>
      <CatalogModal store={actionModalsStore} />
      <TemplateModal store={actionModalsStore} />
      <SettingsModal store={settingsStore} />
      <OnboardingModal store={settingsStore} />
    </>
  );
}

/**
 * Mount the Preact modals tree into #modalRoot and return a typed imperative bridge for MainWindowController.
 * @param {HTMLElement} container - Target DOM element (#modalRoot).
 * @param {ModalsBridgeCallbacks} [callbacks] - Optional callbacks into the main window runtime.
 * @returns {ModalsBridge}
 */
export function mountModalsRoot(
  container: HTMLElement,
  callbacks: ModalsBridgeCallbacks = {}
): ModalsBridge {
  const electronApi = window.electronAPI;

  const actionModalsStore = createActionModalsStore({
    getTemplates: () => electronApi.getTemplates(),
    addTemplate: (template) => electronApi.addTemplate(template),
    updateTemplate: (id, template) => electronApi.updateTemplate(id, template),
    getPromptTemplateCatalog: () => electronApi.getPromptTemplateCatalog(),
    onPromptTemplateCatalogUpdated: (cb) => electronApi.onPromptTemplateCatalogUpdated?.(cb),
    disableHotkey: () => electronApi.disableHotkey(),
    enableHotkey: () => electronApi.enableHotkey(),
    notify: (message, type) => showNotification(message, type || 'info'),
    onTemplatesChanged: async (editedTemplateId) => {
      window.dispatchEvent(new CustomEvent('templates-changed'));
      await callbacks.onTemplatesChanged?.(editedTemplateId);
    }
  });

  const settingsStore = createSettingsStore({
    getHotkey: () => electronApi.getHotkey(),
    updateHotkey: (hotkey) => electronApi.updateHotkey(hotkey),
    disableHotkey: () => electronApi.disableHotkey(),
    enableHotkey: () => electronApi.enableHotkey(),
    getLaunchAtLogin: () => electronApi.getLaunchAtLogin(),
    setLaunchAtLogin: (enabled) => electronApi.setLaunchAtLogin(enabled),
    getAppTheme: () => electronApi.getAppTheme(),
    setAppTheme: (theme) => electronApi.setAppTheme(theme),
    applyTheme: (theme) => applyThemeToDocument(theme),
    getOpenRouterAuthStatus: () => electronApi.getOpenRouterAuthStatus(),
    getOpenRouterKeyStatus: () => electronApi.getOpenRouterKeyStatus(),
    startOpenRouterOAuth: () => electronApi.startOpenRouterOAuth(),
    cancelOpenRouterOAuth: () => electronApi.cancelOpenRouterOAuth(),
    setOpenRouterApiKey: (apiKey) => electronApi.setOpenRouterApiKey(apiKey),
    onOpenRouterAuthChanged: (cb) => electronApi.onOpenRouterAuthChanged?.(cb),
    getChatGptStatus: () => electronApi.getChatGptStatus(),
    startChatGptAuth: (opts) => electronApi.startChatGptAuth?.(opts) ?? Promise.resolve({ success: false }),
    cancelChatGptAuth: () => electronApi.cancelChatGptAuth?.() ?? Promise.resolve(),
    disconnectChatGpt: () => electronApi.disconnectChatGpt?.() ?? Promise.resolve({ success: false }),
    onChatGptStatusChanged: (cb) => electronApi.onChatGptStatusChanged?.((payload) => cb(payload as unknown as Record<string, unknown>)),
    getSyncStatus: () => electronApi.getSyncStatus(),
    connectGoogleSync: () => electronApi.connectGoogleSync(),
    disconnectGoogleSync: () => electronApi.disconnectGoogleSync(),
    runSyncNow: () => electronApi.runSyncNow(),
    onSyncStatusChanged: (cb) => electronApi.onSyncStatusChanged?.((payload) => cb(payload as unknown as Record<string, unknown>)),
    onSyncDataChanged: (cb) => electronApi.onSyncDataChanged?.(cb),
    getProviderModelOverrides: () => electronApi.getProviderModelOverrides(),
    setProviderModelOverride: (providerKey, modelId) => electronApi.setProviderModelOverride(providerKey, modelId),
    getProviderModelCatalog: () => electronApi.getProviderModelCatalog() as Promise<{
      source?: string;
      modelCatalog?: { providers: Record<string, Array<{ id: string; name?: string; created?: number | null }>>; free: Array<{ id: string; name?: string; created?: number | null }> };
    }>,
    onProviderModelOverridesChanged: (cb) => electronApi.onProviderModelOverridesChanged?.(cb as (payload: Record<string, unknown>) => void),
    onProviderModelCatalogChanged: (cb) => electronApi.onProviderModelCatalogChanged?.(cb as (payload: Record<string, unknown>) => void),
    openProjectSupport: () => electronApi.openProjectSupport(),
    getSupportCheckoutUrl: () => electronApi.getSupportCheckoutUrl(),
    openExternalUrl: (url) => electronApi.openExternalUrl?.(url) ?? Promise.resolve(),
    previewDeleteInteractionsByPeriod: (payload) => electronApi.previewDeleteInteractionsByPeriod(payload),
    deleteInteractionsByPeriod: (payload) => electronApi.deleteInteractionsByPeriod(payload),
    setOnboardingSeen: (seen) => electronApi.setOnboardingSeen(seen),
    checkAccessibilityPermission: () => electronApi.checkAccessibilityPermission(),
    onShowOnboarding: (cb) => electronApi.onShowOnboarding?.(cb),
    formatHotkeyForDisplay: (hotkey) => formatHotkeyForDisplay(hotkey),
    notify: (message, type) => showNotification(message, type || 'info'),
    onHotkeyUpdated: (hotkey) => {
      window.dispatchEvent(new CustomEvent('hotkey-updated', { detail: { hotkey } }));
    },
    onHistoryBulkDeleted: () => {
      window.dispatchEvent(new CustomEvent('history-bulk-deleted'));
    },
    onTemplatesChanged: () => {
      window.dispatchEvent(new CustomEvent('templates-changed'));
    },
    onSyncOverlayChange: (visible) => {
      const overlay = document.getElementById('syncActivityOverlay');
      if (overlay) {
        overlay.hidden = !visible;
      }
    },
    onStartGuidedTour: (onComplete) => {
      callbacks.onStartGuidedTour?.(onComplete);
    }
  });

  render(
    <ModalsRoot actionModalsStore={actionModalsStore} settingsStore={settingsStore} />,
    container
  );

  settingsStore.getState().initializeSubscriptions();
  void actionModalsStore.getState().initializeCatalog();

  const handleOpenEditModalEvent = (event: Event): void => {
    const customEvent = event as CustomEvent<ActionTemplate>;
    if (customEvent.detail) {
      void actionModalsStore.getState().openEditTemplate(customEvent.detail);
    }
  };
  const handleTemplatesChangedEvent = (): void => {
    void actionModalsStore.getState().refreshInstalledTemplates();
  };

  window.addEventListener('openEditModal', handleOpenEditModalEvent);
  window.addEventListener('templates-changed', handleTemplatesChangedEvent);

  const addTemplateBtn = document.getElementById('addTemplateBtn');
  const catalogTemplateBtn = document.getElementById('catalogTemplateBtn');
  const settingsBtn = document.getElementById('settingsBtn');

  const handleAddTemplateClick = (): void => {
    void actionModalsStore.getState().openAddTemplate();
  };
  const handleCatalogClick = (): void => {
    void actionModalsStore.getState().openCatalog();
  };
  const handleSettingsClick = (): void => {
    void settingsStore.getState().openSettings();
  };

  addTemplateBtn?.addEventListener('click', handleAddTemplateClick);
  catalogTemplateBtn?.addEventListener('click', handleCatalogClick);
  settingsBtn?.addEventListener('click', handleSettingsClick);

  const bridge: ModalsBridge = {
    actionModalsStore,
    settingsStore,
    openCatalogModal: () => actionModalsStore.getState().openCatalog(),
    closeCatalogModal: () => actionModalsStore.getState().closeCatalog(),
    openAddTemplateModal: () => actionModalsStore.getState().openAddTemplate(),
    openEditTemplateModal: (template) => actionModalsStore.getState().openEditTemplate(template),
    closeTemplateModal: () => actionModalsStore.getState().closeTemplateModal(),
    openSettingsModal: (options) => settingsStore.getState().openSettings(options),
    closeSettingsModal: () => settingsStore.getState().closeSettings(),
    openOnboardingModal: (hotkey) => settingsStore.getState().openOnboarding(hotkey),
    closeOnboardingModal: () => settingsStore.getState().closeOnboarding(),
    dispose: () => {
      window.removeEventListener('openEditModal', handleOpenEditModalEvent);
      window.removeEventListener('templates-changed', handleTemplatesChangedEvent);
      addTemplateBtn?.removeEventListener('click', handleAddTemplateClick);
      catalogTemplateBtn?.removeEventListener('click', handleCatalogClick);
      settingsBtn?.removeEventListener('click', handleSettingsClick);
      render(null, container);
    }
  };

  (window as unknown as { __actionSightModals?: ModalsBridge }).__actionSightModals = bridge;
  return bridge;
}
