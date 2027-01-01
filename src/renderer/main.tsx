import 'katex/dist/katex.min.css';
import { render } from 'preact';
import { MainWindowApp } from './components/MainWindowApp';
import { setupDebugLogging } from './modules/debug-logging.js';
import { hideNotification, showNotification } from './modules/notifications.js';
import { applyThemeToDocument } from './modules/theme.js';
import { formatHotkeyForDisplay } from './modules/utils.js';
import { createActionModalsStore, type ActionModalsStore } from './stores/action-modals-store';
import { createChatSessionStore, type ChatSessionStore, type ReviewModePayload, type StreamCompletePayload, type StreamUpdatePayload } from './stores/chat-session-store';
import { createModelCatalogStore, type ModelCatalogStore } from './stores/model-catalog-store';
import { createSettingsStore, type SettingsStore } from './stores/settings-store';
import { createWorkspaceStore, type WorkspaceStore } from './stores/workspace-store';
import { createEmptyWebSearchStatus } from '../shared/web-search-providers';
import type { ActionTemplate, DirectByokStatusMap } from '../types/electron-api';

const EMPTY_DIRECT_BYOK_STATUS: DirectByokStatusMap = {
  openai: { hasKey: false, updatedAt: null },
  anthropic: { hasKey: false, updatedAt: null },
  google: { hasKey: false, updatedAt: null }
};

export interface ActionSightAppHandle {
  workspaceStore: WorkspaceStore;
  chatSessionStore: ChatSessionStore;
  modelCatalogStore: ModelCatalogStore;
  actionModalsStore: ActionModalsStore;
  settingsStore: SettingsStore;
  openParamsPopover: () => void;
  startGuidedTour: (onComplete?: () => void) => void;
}

export interface ActionSightModalsHandle {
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
}

/**
 * Mount and initialize the full Preact + Zustand Main Window application.
 * @returns {Promise<void>}
 */
async function bootstrapMainWindow(): Promise<void> {
  setupDebugLogging({ label: 'MainWindow' });

  const container = document.getElementById('app');
  if (!container) {
    throw new Error('Missing #app mount container.');
  }

  const electronApi = window.electronAPI;
  let tourActive = false;
  let tourCompleteCallback: (() => void) | null = null;
  let paramsOpenSignal = 0;

  const modelCatalogStore = createModelCatalogStore({
    getLlmSettings: () => electronApi.getLlmSettings(),
    setSelectedModel: (modelId) => electronApi.setSelectedModel(modelId),
    getChatGptStatus: () => electronApi.getChatGptStatus(),
    getChatGptModels: () => electronApi.getChatGptModels(),
    getDirectByokModels: () => electronApi.getDirectByokModels?.() ?? Promise.resolve([]),
    getOpenAiCompatModels: () => electronApi.getOpenAiCompatModels?.() ?? Promise.resolve([]),
    onSelectedModelChanged: (cb) => electronApi.onSelectedModelChanged?.(cb),
    onChatGptStatusChanged: (cb) => electronApi.onChatGptStatusChanged?.(cb),
    onDirectByokChanged: (cb) => electronApi.onDirectByokChanged?.(cb),
    onOpenAiCompatProfilesChanged: (cb) => electronApi.onOpenAiCompatProfilesChanged?.(cb),
    onModelsUpdated: (cb) => electronApi.onModelsUpdated?.(cb)
  });

  electronApi.onModelDiscoveryWarning?.((payload) => {
    if (payload?.message) {
      showNotification(payload.message, 'warning');
    }
  });

  void electronApi.consumeModelDiscoveryWarnings?.().then((warnings) => {
    for (const item of warnings || []) {
      if (item?.message) {
        showNotification(item.message, 'warning');
      }
    }
  });

  const workspaceStore = createWorkspaceStore({
    getTemplates: () => electronApi.getTemplates(),
    getDefaultTemplateId: () => electronApi.getDefaultTemplateId(),
    setDefaultTemplateId: (id) => electronApi.setDefaultTemplateId(id),
    deleteTemplate: (id) => electronApi.deleteTemplate(id),
    getConversationsCount: () => electronApi.getConversationsCount(),
    getConversationsMetadata: (limit, offset) => electronApi.getConversationsMetadata(limit, offset),
    getRegularConversationsCount: () => electronApi.getRegularConversationsCount(),
    getRegularConversationsMetadata: (limit, offset) => electronApi.getRegularConversationsMetadata(limit, offset),
    getOneOffActionFolders: () => electronApi.getOneOffActionFolders(),
    getOneOffFolderConversations: (folderKey, limit, offset) => electronApi.getOneOffFolderConversations(folderKey, limit, offset),
    searchInteractions: (payload) => electronApi.searchInteractions(payload),
    deleteInteractionConversation: (id) => electronApi.deleteInteractionConversation(id),
    showConfirmDialog: (payload) => electronApi.showConfirmDialog(payload),
    getHotkey: () => electronApi.getHotkey(),
    getAppVersion: () => electronApi.getAppVersion(),
    getAppUpdateStatus: () => electronApi.getAppUpdateStatus?.() ?? Promise.resolve(null),
    onAppUpdateStatusChanged: (cb) => electronApi.onAppUpdateStatusChanged?.(cb),
    getAppTheme: () => electronApi.getAppTheme(),
    setAppTheme: (theme) => electronApi.setAppTheme(theme),
    applyTheme: (theme) => applyThemeToDocument(theme),
    getUsageDisplaySettings: () => electronApi.getUsageDisplaySettings?.() ?? Promise.resolve({
      showPerMessageUsage: true,
      showConversationUsage: true
    }),
    onUsageDisplaySettingsChanged: (cb) => electronApi.onUsageDisplaySettingsChanged?.(cb),
    getOpenRouterAuthStatus: () => electronApi.getOpenRouterAuthStatus(),
    getChatGptStatus: () => electronApi.getChatGptStatus() as unknown as Promise<Record<string, unknown>>,
    getOpenAiCompatProfiles: () => electronApi.getOpenAiCompatProfiles?.() ?? Promise.resolve([]),
    getDirectByokStatus: () => electronApi.getDirectByokStatus?.() ?? Promise.resolve(EMPTY_DIRECT_BYOK_STATUS),
    getSyncStatus: () => electronApi.getSyncStatus(),
    isWindowMaximized: () => electronApi.isWindowMaximized?.() ?? Promise.resolve(false),
    onOpenRouterAuthChanged: (cb) => electronApi.onOpenRouterAuthChanged?.(cb),
    onChatGptStatusChanged: (cb) => electronApi.onChatGptStatusChanged?.(cb),
    onOpenAiCompatProfilesChanged: (cb) => electronApi.onOpenAiCompatProfilesChanged?.(cb),
    onDirectByokChanged: (cb) => electronApi.onDirectByokChanged?.(cb),
    onSyncStatusChanged: (cb) => electronApi.onSyncStatusChanged?.(cb),
    onSyncDataChanged: (cb) => electronApi.onSyncDataChanged?.(cb),
    onAppThemeChanged: (cb) => electronApi.onAppThemeChanged?.(cb),
    onWindowMaximizeStateChanged: (cb) => electronApi.onWindowMaximizeStateChanged?.(cb),
    notify: (message, type) => showNotification(message, type || 'info'),
    onHistoryDeleted: (conversationId) => {
      if (chatSessionStore.getState().detailConversationId === conversationId) {
        const selected = workspaceStore.getState().getSelectedTool();
        if (selected) {
          chatSessionStore.getState().openToolAsNewChat(selected);
        }
      }
    }
  });

  const chatSessionStore = createChatSessionStore({
    getLlmSettings: () => electronApi.getLlmSettings(),
    requestLlmResponse: (payload) => electronApi.requestLlmResponse(payload),
    cancelResponseStreaming: () => electronApi.cancelResponseStreaming(),
    resolveToolApproval: (decision) => electronApi.resolveToolApproval(decision),
    replaceTextAndClose: (text) => electronApi.replaceTextAndClose(text),
    getInteractionConversation: (id) => electronApi.getInteractionConversation(id),
    forkInteractionConversation: (payload) => electronApi.forkInteractionConversation(payload),
    resolveAttachmentFile: (payload) => electronApi.resolveAttachmentFile(payload) as Promise<{
      success?: boolean;
      error?: string;
      attachment?: { dataUrl?: string; name?: string; type?: string };
    }>,
    inspectAttachmentFile: (payload) => electronApi.inspectAttachmentFile(payload),
    captureScreenshotAttachment: () => electronApi.captureScreenshotAttachment(),
    copyTextToClipboard: (text) => electronApi.copyTextToClipboard(text),
    getOpenRouterKeyStatus: () => electronApi.getOpenRouterKeyStatus() as Promise<{ hasKey?: boolean }>,
    getChatGptStatus: () => electronApi.getChatGptStatus(),
    getDirectByokStatus: () => electronApi.getDirectByokStatus?.() ?? Promise.resolve(EMPTY_DIRECT_BYOK_STATUS),
    transcribeAudio: (buf) => electronApi.transcribeAudio(buf) as Promise<{ success?: boolean; text?: string; error?: string }>,
    notify: (message, type) => showNotification(message, type || 'info'),
    onMainStreamCompleted: () => {
      void workspaceStore.getState().refreshHistoryList(workspaceStore.getState().activeHistoryQuery);
    },
    onConversationForked: (conversationId) => {
      void workspaceStore.getState().refreshHistoryList(workspaceStore.getState().activeHistoryQuery);
      workspaceStore.getState().setSelectedHistoryConversationId(conversationId);
      workspaceStore.getState().exitReviewUiLayout();
      void chatSessionStore
        .getState()
        .openHistoryConversation(conversationId, workspaceStore.getState().templates)
        .then((result) => {
          if (result.success && result.resolvedToolId !== null) {
            workspaceStore.getState().setSelectedToolId(result.resolvedToolId);
          }
        });
    },
    onAutoCollapseContext: () => {
      workspaceStore.getState().maybeAutoCollapseContextPanel();
    },
    onOpenSettingsSection: (section) => {
      void settingsStore.getState().openSettings({ section });
    }
  });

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
      await workspaceStore.getState().refreshTemplates();
      await actionModalsStore.getState().refreshInstalledTemplates();
      const workspaceState = workspaceStore.getState();
      if (
        editedTemplateId &&
        workspaceState.selectedToolId === editedTemplateId &&
        !workspaceState.selectedHistoryConversationId &&
        !chatSessionStore.getState().reviewInlineTemplate
      ) {
        const updatedTool = workspaceState.templates.find((item) => item.id === editedTemplateId);
        if (updatedTool) {
          chatSessionStore.getState().setDetailTemplateName(updatedTool.name);
        }
      }
    }
  });

  const renderTree = (): void => {
    render(
      <MainWindowApp
        workspaceStore={workspaceStore}
        chatSessionStore={chatSessionStore}
        modelCatalogStore={modelCatalogStore}
        actionModalsStore={actionModalsStore}
        settingsStore={settingsStore}
        tourActive={tourActive}
        paramsOpenSignal={paramsOpenSignal}
        onTourComplete={() => {
          tourActive = false;
          renderTree();
          const cb = tourCompleteCallback;
          tourCompleteCallback = null;
          cb?.();
        }}
      />,
      container
    );
  };

  const startGuidedTour = (onComplete?: () => void): void => {
    tourCompleteCallback = onComplete || null;
    tourActive = true;
    renderTree();
  };

  const settingsStore = createSettingsStore({
    getHotkey: () => electronApi.getHotkey(),
    updateHotkey: (hotkey) => electronApi.updateHotkey(hotkey),
    disableHotkey: () => electronApi.disableHotkey(),
    enableHotkey: () => electronApi.enableHotkey(),
    getLaunchAtLogin: () => electronApi.getLaunchAtLogin(),
    setLaunchAtLogin: (enabled) => electronApi.setLaunchAtLogin(enabled),
    getAppTheme: () => electronApi.getAppTheme(),
    setAppTheme: (theme) => electronApi.setAppTheme(theme),
    applyTheme: (theme) => workspaceStore.getState().applyTheme(theme),
    getUsageDisplaySettings: () => electronApi.getUsageDisplaySettings?.() ?? Promise.resolve({
      showPerMessageUsage: true,
      showConversationUsage: true
    }),
    setUsageDisplaySettings: (patch) => electronApi.setUsageDisplaySettings?.(patch) ?? Promise.resolve({ success: false }),
    applyUsageDisplaySettings: (settings) => workspaceStore.getState().setUsageDisplaySettings(settings),
    getToolApprovalSettings: () => electronApi.getToolApprovalSettings?.() ?? Promise.resolve({
      autoApproveWrites: false,
      blockedFilePatterns: []
    }),
    setToolApprovalSettings: (patch) => electronApi.setToolApprovalSettings?.(patch) ?? Promise.resolve({ success: false }),
    resetBlockedFilePatterns: () => electronApi.resetBlockedFilePatterns?.() ?? Promise.resolve({ success: false }),
    onToolApprovalSettingsChanged: (cb) => electronApi.onToolApprovalSettingsChanged?.(cb),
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
    getOpenAiCompatProfiles: () => electronApi.getOpenAiCompatProfiles?.() ?? Promise.resolve([]),
    saveOpenAiCompatProfile: (input) => electronApi.saveOpenAiCompatProfile?.(input) ?? Promise.resolve({ success: false }),
    deleteOpenAiCompatProfile: (profileId) => electronApi.deleteOpenAiCompatProfile?.(profileId) ?? Promise.resolve({ success: false }),
    testOpenAiCompatConnection: (input) => electronApi.testOpenAiCompatConnection?.(input) ?? Promise.resolve({
      ok: false,
      modelCount: 0,
      models: [],
      latencyMs: 0,
      error: 'Unavailable'
    }),
    onOpenAiCompatProfilesChanged: (cb) => electronApi.onOpenAiCompatProfilesChanged?.(cb),
    getDirectByokStatus: () => electronApi.getDirectByokStatus?.() ?? Promise.resolve(EMPTY_DIRECT_BYOK_STATUS),
    saveDirectByokKey: (providerId, apiKey) => electronApi.saveDirectByokKey?.(providerId, apiKey) ?? Promise.resolve({ success: false }),
    clearDirectByokKey: (providerId) => electronApi.clearDirectByokKey?.(providerId) ?? Promise.resolve({ success: false }),
    testDirectByokConnection: (providerId, apiKey) => electronApi.testDirectByokConnection?.(providerId, apiKey) ?? Promise.resolve({
      ok: false,
      modelCount: 0,
      models: [],
      latencyMs: 0,
      error: 'Unavailable'
    }),
    onDirectByokChanged: (cb) => electronApi.onDirectByokChanged?.(cb),
    getWebSearchStatus: () => electronApi.getWebSearchStatus?.() ?? Promise.resolve(createEmptyWebSearchStatus()),
    setWebSearchMode: (mode) => electronApi.setWebSearchMode?.(mode) ?? Promise.resolve({ success: false }),
    saveWebSearchProviderConfig: (providerId, config) => electronApi.saveWebSearchProviderConfig?.(providerId, config) ?? Promise.resolve({ success: false }),
    clearWebSearchProviderConfig: (providerId) => electronApi.clearWebSearchProviderConfig?.(providerId) ?? Promise.resolve({ success: false }),
    testWebSearchProvider: (providerId, overrideConfig, query) => electronApi.testWebSearchProvider?.(providerId, overrideConfig, query) ?? Promise.resolve({
      ok: false,
      providerId,
      providerLabel: providerId,
      resultCount: 0,
      results: [],
      latencyMs: 0,
      error: 'Unavailable'
    }),
    onWebSearchChanged: (cb) => electronApi.onWebSearchChanged?.(cb),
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
    getSupportUrl: () => electronApi.getSupportUrl(),
    getAppUpdateStatus: () => electronApi.getAppUpdateStatus?.() ?? Promise.resolve(null),
    checkForAppUpdates: (options) => electronApi.checkForAppUpdates?.(options) ?? Promise.resolve(null),
    downloadAppUpdate: () => electronApi.downloadAppUpdate?.() ?? Promise.resolve({ success: false, state: null, error: 'Unavailable' }),
    installAppUpdate: () => electronApi.installAppUpdate?.() ?? Promise.resolve({ success: false, error: 'Unavailable' }),
    openAppUpdateReleases: () => electronApi.openAppUpdateReleases?.() ?? Promise.resolve({ success: false, error: 'Unavailable' }),
    onAppUpdateStatusChanged: (cb) => electronApi.onAppUpdateStatusChanged?.(cb),
    openExternalUrl: (url) => electronApi.openExternalUrl?.(url) ?? Promise.resolve(),
    previewDeleteInteractionsByPeriod: (payload) => electronApi.previewDeleteInteractionsByPeriod(payload),
    deleteInteractionsByPeriod: (payload) => electronApi.deleteInteractionsByPeriod(payload),
    setOnboardingSeen: (seen) => electronApi.setOnboardingSeen(seen),
    checkAccessibilityPermission: () => electronApi.checkAccessibilityPermission(),
    onShowOnboarding: (cb) => electronApi.onShowOnboarding?.(cb),
    formatHotkeyForDisplay: (hotkey) => formatHotkeyForDisplay(hotkey),
    notify: (message, type) => showNotification(message, type || 'info'),
    onHotkeyUpdated: (hotkey) => {
      void workspaceStore.getState().refreshHotkey(hotkey);
    },
    onHistoryBulkDeleted: (deletedConversationIds) => {
      if (Array.isArray(deletedConversationIds) && deletedConversationIds.length > 0) {
        const deletedSet = new Set(deletedConversationIds);
        const selectedHistoryId = workspaceStore.getState().selectedHistoryConversationId;
        if (selectedHistoryId && deletedSet.has(selectedHistoryId)) {
          workspaceStore.setState({ selectedHistoryConversationId: null });
        }
        const activeConversationId = chatSessionStore.getState().detailConversationId;
        if (activeConversationId && deletedSet.has(activeConversationId)) {
          const selectedTool = workspaceStore.getState().getSelectedTool();
          if (selectedTool) {
            chatSessionStore.getState().openToolAsNewChat(selectedTool);
          }
        }
      }
      void workspaceStore.getState().refreshHistoryList(workspaceStore.getState().activeHistoryQuery);
    },
    onTemplatesChanged: () => {
      void workspaceStore.getState().refreshTemplates();
      void actionModalsStore.getState().refreshInstalledTemplates();
    },
    onSyncOverlayChange: (visible) => {
      workspaceStore.getState().setSyncOverlayVisible(visible);
    },
    onStartGuidedTour: (onComplete) => {
      startGuidedTour(onComplete);
    }
  });

  renderTree();

  const appHandle: ActionSightAppHandle = {
    workspaceStore,
    chatSessionStore,
    modelCatalogStore,
    actionModalsStore,
    settingsStore,
    openParamsPopover: () => {
      paramsOpenSignal += 1;
      renderTree();
    },
    startGuidedTour
  };

  const modalsHandle: ActionSightModalsHandle = {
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
    closeOnboardingModal: () => settingsStore.getState().closeOnboarding()
  };

  const win = window as unknown as {
    __actionSightApp?: ActionSightAppHandle;
    __actionSightModals?: ActionSightModalsHandle;
  };
  win.__actionSightApp = appHandle;
  win.__actionSightModals = modalsHandle;

  electronApi.onSelectedTextCaptured?.(() => {
    hideNotification();
  });
  electronApi.onTextCaptureFailed?.(() => {
    showNotification('Could not capture selected text.', 'error');
  });
  electronApi.onProcessTemplateBackground?.((payload) => {
    void chatSessionStore
      .getState()
      .handleProcessTemplateBackground(
        payload,
        workspaceStore.getState().templates,
        modelCatalogStore.getState().selectedModelId,
        workspaceStore.getState().selectedToolId
      )
      .then(({ resolvedToolId, shouldClearSelectedHistory }) => {
        if (resolvedToolId !== null) {
          workspaceStore.getState().setSelectedToolId(resolvedToolId);
        }
        if (shouldClearSelectedHistory) {
          workspaceStore.getState().setSelectedHistoryConversationId(null);
        }
      });
  });
  electronApi.onMainResponseUpdate?.((payload) => {
    chatSessionStore.getState().handleMainStreamUpdate(payload as StreamUpdatePayload);
  });
  electronApi.onMainResponseComplete?.((payload) => {
    chatSessionStore.getState().handleMainStreamComplete(payload as StreamCompletePayload);
  });
  electronApi.onEnterReviewMode?.((payload) => {
    void chatSessionStore
      .getState()
      .handleEnterReviewMode(
        payload as ReviewModePayload,
        workspaceStore.getState().templates,
        workspaceStore.getState().selectedToolId
      )
      .then(({ resolvedToolId, layoutMode, shouldClearSelectedHistory }) => {
        if (resolvedToolId !== null) {
          workspaceStore.getState().setSelectedToolId(resolvedToolId);
        }
        if (shouldClearSelectedHistory) {
          workspaceStore.getState().setSelectedHistoryConversationId(null);
        }
        workspaceStore.getState().enterReviewUiLayout(layoutMode);
      });
  });
  electronApi.onExitReviewMode?.((payload) => {
    const exitPayload = payload as { reason?: string; clearChat?: boolean } | undefined;
    chatSessionStore.getState().handleExitReviewMode(exitPayload);
    if (exitPayload?.clearChat) {
      workspaceStore.getState().setSelectedHistoryConversationId(null);
    }
    workspaceStore.getState().exitReviewUiLayout();
  });
  electronApi.onReviewResponseUpdate?.((payload) => {
    chatSessionStore.getState().handleReviewStreamUpdate(payload as StreamUpdatePayload);
  });
  electronApi.onReviewResponseComplete?.((payload) => {
    chatSessionStore.getState().handleReviewStreamComplete(payload as StreamCompletePayload);
  });
  electronApi.onReviewLayoutUpdated?.((payload) => {
    if (chatSessionStore.getState().isReviewSession) {
      const mode = payload?.mode === 'expanded' ? 'review-expanded' : 'review-compact';
      workspaceStore.getState().setUiMode(mode);
    }
  });
  electronApi.onOpenConversationInMain?.((payload) => {
    const conversationId = String(payload?.conversationId || '').trim();
    if (!conversationId) return;
    workspaceStore.getState().setSelectedHistoryConversationId(conversationId);
    workspaceStore.getState().exitReviewUiLayout();
    void chatSessionStore
      .getState()
      .openHistoryConversation(conversationId, workspaceStore.getState().templates)
      .then((result) => {
        if (result.success && result.resolvedToolId !== null) {
          workspaceStore.getState().setSelectedToolId(result.resolvedToolId);
        }
        if (result.success && result.oneOffFolderKey) {
          void workspaceStore.getState().revealOneOffConversation(conversationId, result.oneOffFolderKey);
        }
      });
  });
  electronApi.onInteractionCreated?.((interaction) => {
    workspaceStore.getState().upsertInteraction(interaction);
  });
  electronApi.onInteractionUpdated?.((interaction) => {
    workspaceStore.getState().upsertInteraction(interaction);
    const activeConvId = chatSessionStore.getState().detailConversationId;
    if (activeConvId && interaction.conversation_id === activeConvId && interaction.title) {
      chatSessionStore.getState().setDetailTemplateName(interaction.title);
    }
  });
  electronApi.onLlmError?.((payload) => {
    chatSessionStore.getState().handleLlmError(payload as { error?: string; message?: string });
  });
  electronApi.onToolLifecycleEvent?.((event) => {
    chatSessionStore.getState().handleToolLifecycleEvent(event);
  });

  window.addEventListener('templates-changed', () => {
    void workspaceStore.getState().refreshTemplates();
    void actionModalsStore.getState().refreshInstalledTemplates();
  });
  window.addEventListener('hotkey-updated', (event) => {
    const detail = (event as CustomEvent<{ hotkey?: string }>).detail;
    void workspaceStore.getState().refreshHotkey(detail?.hotkey);
  });
  window.addEventListener('history-bulk-deleted', () => {
    void workspaceStore.getState().refreshHistoryList(workspaceStore.getState().activeHistoryQuery);
  });
  window.addEventListener('history-imported', () => {
    void workspaceStore.getState().refreshHistoryList(workspaceStore.getState().activeHistoryQuery);
  });

  settingsStore.getState().initializeSubscriptions();
  await Promise.all([
    modelCatalogStore.getState().initialize(),
    workspaceStore.getState().initialize(),
    actionModalsStore.getState().initializeCatalog()
  ]);

  const initialTool = workspaceStore.getState().getSelectedTool();
  if (initialTool && !chatSessionStore.getState().isReviewSession && !chatSessionStore.getState().detailConversationId) {
    chatSessionStore.getState().openToolAsNewChat(initialTool);
  }

  try {
    const onboarding = await electronApi.checkOnboarding?.();
    if (onboarding?.shouldShow) {
      await settingsStore.getState().openOnboarding(workspaceStore.getState().globalHotkey);
    }
  } catch {
    return;
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    void bootstrapMainWindow().catch((error) => {
      const message = error instanceof Error ? error.message : 'Failed to initialize main window.';
      showNotification(message, 'error');
      console.error('[MainWindow] Startup failed:', error);
    });
  });
} else {
  void bootstrapMainWindow().catch((error) => {
    const message = error instanceof Error ? error.message : 'Failed to initialize main window.';
    showNotification(message, 'error');
    console.error('[MainWindow] Startup failed:', error);
  });
}
