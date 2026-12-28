import { createStore, type StoreApi } from 'zustand/vanilla';
import type {
  ActionTemplate,
  AppTheme,
  AppUpdateState,
  ConversationMetadata,
  DirectByokStatusMap,
  InteractionRecord,
  SyncStatus,
  UsageDisplaySettings
} from '../../types/electron-api';
import { createInitialAppUpdateState } from '../../shared/app-updates';
import { DEFAULT_USAGE_DISPLAY_SETTINGS } from '../../shared/token-usage';
import {
  getDefaultOrChatToolId,
  getOrderedToolsForSidebar,
  groupConversationsFromRows,
  isChatTool,
  normalizeTemplate,
  toTemplateId,
  type ConversationSummary,
  type NormalizedTemplate,
  type SidebarTab,
  type UiMode
} from './workspace-utils';

export interface ConnectStatusView {
  connected: boolean;
  label: string;
  targetSection?: 'openrouter' | 'chatgpt' | 'api-keys';
}

export interface SyncStatusView {
  enabled: boolean;
  syncing: boolean;
  error: boolean;
  label: string;
  title: string;
}

export interface WorkspaceApi {
  getTemplates: () => Promise<ActionTemplate[]>;
  getDefaultTemplateId: () => Promise<string | number | null>;
  setDefaultTemplateId: (id: string | number | null) => Promise<{ success?: boolean; id?: string | number | null; error?: string }>;
  deleteTemplate: (id: number) => Promise<{ success?: boolean; error?: string } | unknown>;
  getConversationsCount: () => Promise<number>;
  getConversationsMetadata: (limit: number, offset: number) => Promise<ConversationMetadata[]>;
  searchInteractions: (payload: { query: string; limit: number; offset: number }) => Promise<{
    interactions?: InteractionRecord[];
    matches?: Array<{ conversationId?: string; score?: number; snippet?: string }>;
  } | unknown>;
  deleteInteractionConversation: (conversationId: string) => Promise<{ success?: boolean; error?: string } | unknown>;
  showConfirmDialog: (payload: Record<string, unknown>) => Promise<{ confirmed?: boolean } | unknown>;
  getHotkey: () => Promise<string>;
  getAppVersion: () => Promise<string>;
  getAppUpdateStatus?: () => Promise<AppUpdateState | null>;
  onAppUpdateStatusChanged?: (callback: (status: AppUpdateState) => void) => void;
  getAppTheme: () => Promise<AppTheme>;
  setAppTheme: (theme: AppTheme) => Promise<{ success?: boolean; error?: string } | unknown>;
  applyTheme?: (theme: AppTheme) => void;
  getUsageDisplaySettings?: () => Promise<UsageDisplaySettings>;
  onUsageDisplaySettingsChanged?: (callback: (settings: UsageDisplaySettings) => void) => void;
  getOpenRouterAuthStatus: () => Promise<Record<string, unknown>>;
  getChatGptStatus?: () => Promise<Record<string, unknown>>;
  getOpenAiCompatProfiles?: () => Promise<unknown[]>;
  getDirectByokStatus?: () => Promise<DirectByokStatusMap>;
  getSyncStatus: () => Promise<SyncStatus>;
  isWindowMaximized?: () => Promise<boolean>;
  onOpenRouterAuthChanged?: (callback: () => void) => void;
  onChatGptStatusChanged?: (callback: () => void) => void;
  onOpenAiCompatProfilesChanged?: (callback: () => void) => void;
  onDirectByokChanged?: (callback: () => void) => void;
  onSyncStatusChanged?: (callback: (status: SyncStatus) => void) => void;
  onSyncDataChanged?: (callback: () => void) => void;
  onAppThemeChanged?: (callback: (theme: AppTheme) => void) => void;
  onWindowMaximizeStateChanged?: (callback: (isMaximized: boolean) => void) => void;
  notify?: (message: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
  onHistoryDeleted?: (conversationId: string) => void;
}

export interface WorkspaceState {
  templates: NormalizedTemplate[];
  defaultTemplateId: number | null;
  selectedToolId: number | null;
  selectedSidebarTab: SidebarTab;
  actionDisplayLimit: number;

  historyConversations: ConversationSummary[];
  activeHistoryQuery: string;
  selectedHistoryConversationId: string | null;
  historyPageLimit: number;
  historyPageOffset: number;
  historyConversationsTotalCount: number;
  historyLoading: boolean;
  historyHasMore: boolean;
  chatDisplayLimit: number;
  inlineSearchOpen: boolean;

  sidebarCollapsed: boolean;
  contextCollapsed: boolean;
  hasManualContextOverride: boolean;
  uiMode: UiMode;
  preReviewSidebarCollapsed: boolean;

  theme: AppTheme;
  themePreview: AppTheme | null;
  usageDisplaySettings: UsageDisplaySettings;
  globalHotkey: string;
  appVersion: string;
  appUpdateStatus: AppUpdateState;
  connectStatus: ConnectStatusView;
  syncStatus: SyncStatusView;
  syncOverlayVisible: boolean;
  isWindowMaximized: boolean;

  initialize: () => Promise<void>;
  refreshTemplates: (options?: { preserveSelection?: boolean }) => Promise<NormalizedTemplate[]>;
  setTemplates: (templates: ActionTemplate[]) => void;
  setSelectedToolId: (toolId: number | null) => void;
  toggleDefaultTemplate: (toolId: number) => Promise<void>;
  deleteTool: (toolId: number) => Promise<boolean>;
  showMoreActions: () => void;
  showLessActions: () => void;

  refreshHistoryList: (query?: string) => Promise<void>;
  loadMoreHistory: () => Promise<void>;
  setHistoryHasMore: (hasMore: boolean) => void;
  setSelectedHistoryConversationId: (conversationId: string | null) => void;
  upsertInteraction: (interaction: InteractionRecord) => void;
  deleteHistoryConversation: (conversationId: string) => Promise<boolean>;
  showMoreChats: () => Promise<void>;
  showLessChats: () => void;
  openInlineSearch: () => void;
  closeInlineSearch: () => Promise<void>;

  setSidebarCollapsed: (collapsed: boolean, persist?: boolean) => void;
  toggleSidebarCollapsed: () => void;
  setSidebarTab: (tab: SidebarTab) => void;
  setContextCollapsed: (collapsed: boolean, manual?: boolean) => void;
  toggleContextPanel: (manual?: boolean) => void;
  maybeAutoCollapseContextPanel: () => void;
  setUiMode: (mode: UiMode) => void;
  enterReviewUiLayout: (mode: 'review-compact' | 'review-expanded') => void;
  exitReviewUiLayout: () => void;

  setThemePreview: (preview: AppTheme | null) => void;
  applyTheme: (theme: AppTheme) => void;
  setUsageDisplaySettings: (settings: UsageDisplaySettings) => void;
  toggleTheme: () => Promise<void>;
  refreshHotkey: (overrideHotkey?: string) => Promise<void>;
  refreshConnectStatus: () => Promise<void>;
  refreshSyncStatus: (incoming?: SyncStatus | null) => Promise<void>;
  setSyncOverlayVisible: (visible: boolean) => void;
  getOrderedTools: () => NormalizedTemplate[];
  getSelectedTool: () => NormalizedTemplate | null;
  dispose: () => void;
}

export type WorkspaceStore = StoreApi<WorkspaceState>;

const INITIAL_ACTION_LIMIT = 7;
const ACTION_LIMIT_STEP = 10;
const INITIAL_CHAT_LIMIT = 10;
const CHAT_LIMIT_STEP = 25;
const HISTORY_PAGE_SIZE = 50;

/**
 * Safely read a boolean flag from sessionStorage.
 * @param {string} key - Storage key.
 * @param {boolean} fallback - Default value when unavailable.
 * @returns {boolean}
 */
function readSessionBool(key: string, fallback: boolean): boolean {
  try {
    if (typeof sessionStorage === 'undefined') {
      return fallback;
    }
    const raw = sessionStorage.getItem(key);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
  } catch {
    return fallback;
  }
  return fallback;
}

/**
 * Safely write a boolean flag to sessionStorage.
 * @param {string} key - Storage key.
 * @param {boolean} value - Flag value.
 * @returns {void}
 */
function writeSessionBool(key: string, value: boolean): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(key, value ? 'true' : 'false');
    }
  } catch {
    return;
  }
}

/**
 * Derive user-facing sync status pill state from raw IPC sync status.
 * @param {SyncStatus | null | undefined} status - Raw IPC sync status.
 * @returns {SyncStatusView}
 */
function mapSyncStatusView(status: SyncStatus | null | undefined): SyncStatusView {
  const isEnabled = Boolean(status && (status.syncEnabled ?? status.enabled ?? status.connected));
  if (!status || !isEnabled) {
    return {
      enabled: false,
      syncing: false,
      error: false,
      label: 'Sync Off',
      title: 'Open Cloud Sync settings'
    };
  }
  if (status.syncing || status.state === 'syncing') {
    return {
      enabled: true,
      syncing: true,
      error: false,
      label: 'Syncing...',
      title: 'Syncing actions and history with Google Drive...'
    };
  }
  const errorMessage = status.lastError || status.error || null;
  if (errorMessage || status.state === 'error') {
    return {
      enabled: true,
      syncing: false,
      error: true,
      label: 'Sync Error',
      title: String(errorMessage || 'Cloud sync error')
    };
  }
  return {
    enabled: true,
    syncing: false,
    error: false,
    label: 'Synced',
    title: 'Google Drive sync connected'
  };
}

/**
 * Extract conversation rows from either searchInteractions or getConversationsMetadata responses.
 * @param {unknown} response - IPC response payload.
 * @returns {Array<InteractionRecord | ConversationMetadata>}
 */
function extractHistoryRows(response: unknown): Array<InteractionRecord | ConversationMetadata> {
  if (Array.isArray(response)) {
    return response as Array<InteractionRecord | ConversationMetadata>;
  }
  if (response && typeof response === 'object') {
    const record = response as { interactions?: InteractionRecord[] };
    if (Array.isArray(record.interactions)) {
      return record.interactions;
    }
  }
  return [];
}

/**
 * Merge newly paginated conversation summaries into an existing list without duplicates.
 * @param {ConversationSummary[]} existing - Existing conversation summaries.
 * @param {ConversationSummary[]} incoming - Newly fetched conversation summaries.
 * @returns {ConversationSummary[]}
 */
function mergeConversationSummaries(
  existing: ConversationSummary[],
  incoming: ConversationSummary[]
): ConversationSummary[] {
  const byId = new Map<string, ConversationSummary>();
  for (const item of existing) {
    byId.set(item.id, item);
  }
  for (const item of incoming) {
    byId.set(item.id, item);
  }
  return Array.from(byId.values()).sort((a, b) => b.latestTime - a.latestTime);
}

/**
 * Create the deep framework-agnostic WorkspaceStore behind an injected WorkspaceApi seam.
 * @param {WorkspaceApi} api - Injected Electron IPC and UI adapter.
 * @returns {WorkspaceStore}
 */
export function createWorkspaceStore(api: WorkspaceApi): WorkspaceStore {
  let historyRequestId = 0;
  let subscribed = false;
  let disposed = false;

  const initialSidebarCollapsed = readSessionBool('main.sidebarCollapsed', false);
  const initialContextManual = readSessionBool('main.contextManual', false);
  const initialContextCollapsed = readSessionBool('main.contextCollapsed', false);

  return createStore<WorkspaceState>((set, get) => ({
    templates: [],
    defaultTemplateId: null,
    selectedToolId: null,
    selectedSidebarTab: 'tools',
    actionDisplayLimit: INITIAL_ACTION_LIMIT,

    historyConversations: [],
    activeHistoryQuery: '',
    selectedHistoryConversationId: null,
    historyPageLimit: HISTORY_PAGE_SIZE,
    historyPageOffset: 0,
    historyConversationsTotalCount: 0,
    historyLoading: false,
    historyHasMore: true,
    chatDisplayLimit: INITIAL_CHAT_LIMIT,
    inlineSearchOpen: false,

    sidebarCollapsed: initialSidebarCollapsed,
    contextCollapsed: initialContextCollapsed,
    hasManualContextOverride: initialContextManual,
    uiMode: 'main',
    preReviewSidebarCollapsed: false,

    theme: 'light',
    themePreview: null,
    usageDisplaySettings: { ...DEFAULT_USAGE_DISPLAY_SETTINGS },
    globalHotkey: 'CommandOrControl+Space',
    appVersion: '-',
    appUpdateStatus: createInitialAppUpdateState(''),
    connectStatus: { connected: false, label: 'Not Connected' },
    syncStatus: mapSyncStatusView(null),
    syncOverlayVisible: false,
    isWindowMaximized: false,

    async initialize(): Promise<void> {
      if (disposed) {
        return;
      }

      if (!subscribed) {
        subscribed = true;
        api.onOpenRouterAuthChanged?.(() => {
          if (!disposed) {
            void get().refreshConnectStatus();
          }
        });
        api.onChatGptStatusChanged?.(() => {
          if (!disposed) {
            void get().refreshConnectStatus();
          }
        });
        api.onOpenAiCompatProfilesChanged?.(() => {
          if (!disposed) {
            void get().refreshConnectStatus();
          }
        });
        api.onDirectByokChanged?.(() => {
          if (!disposed) {
            void get().refreshConnectStatus();
          }
        });
        api.onSyncStatusChanged?.((status) => {
          if (!disposed) {
            void get().refreshSyncStatus(status);
          }
        });
        api.onSyncDataChanged?.(() => {
          if (!disposed) {
            void get().refreshTemplates();
            void get().refreshHistoryList(get().activeHistoryQuery);
          }
        });
        api.onAppThemeChanged?.((nextTheme) => {
          if (!disposed) {
            get().applyTheme(nextTheme);
          }
        });
        api.onUsageDisplaySettingsChanged?.((nextSettings) => {
          if (!disposed && nextSettings) {
            get().setUsageDisplaySettings(nextSettings);
          }
        });
        api.onWindowMaximizeStateChanged?.((maximized) => {
          if (!disposed) {
            set({ isWindowMaximized: Boolean(maximized) });
          }
        });
        api.onAppUpdateStatusChanged?.((status) => {
          if (!disposed && status) {
            set({ appUpdateStatus: status });
          }
        });
      }

      try {
        const savedTheme = await api.getAppTheme();
        if (!disposed) {
          get().applyTheme(savedTheme === 'dark' ? 'dark' : 'light');
        }
      } catch {
        if (!disposed) {
          get().applyTheme('light');
        }
      }

      await Promise.all([
        get().refreshTemplates(),
        get().refreshHistoryList(''),
        get().refreshHotkey(),
        get().refreshConnectStatus(),
        get().refreshSyncStatus(),
        (async () => {
          try {
            if (api.getAppUpdateStatus) {
              const updateStatus = await api.getAppUpdateStatus();
              if (!disposed && updateStatus) {
                set({ appUpdateStatus: updateStatus });
              }
            }
          } catch {
            return;
          }
        })(),
        (async () => {
          try {
            if (api.getUsageDisplaySettings) {
              const savedUsageSettings = await api.getUsageDisplaySettings();
              if (!disposed && savedUsageSettings) {
                get().setUsageDisplaySettings(savedUsageSettings);
              }
            }
          } catch {
            return;
          }
        })(),
        (async () => {
          try {
            const version = await api.getAppVersion();
            if (!disposed && version) {
              set({ appVersion: String(version) });
            }
          } catch {
            return;
          }
        })(),
        (async () => {
          try {
            if (api.isWindowMaximized) {
              const maximized = await api.isWindowMaximized();
              if (!disposed) {
                set({ isWindowMaximized: Boolean(maximized) });
              }
            }
          } catch {
            return;
          }
        })()
      ]);
    },

    async refreshTemplates(options = {}): Promise<NormalizedTemplate[]> {
      try {
        const [rawTemplates, rawDefaultId] = await Promise.all([
          api.getTemplates(),
          api.getDefaultTemplateId().catch(() => null)
        ]);
        if (disposed) {
          return get().templates;
        }
        const templates = (Array.isArray(rawTemplates) ? rawTemplates : []).map(normalizeTemplate);
        const defaultTemplateId = toTemplateId(rawDefaultId);
        const currentSelectedId = get().selectedToolId;
        const preserveSelection = options.preserveSelection !== false;
        const hasCurrent = preserveSelection
          && currentSelectedId !== null
          && templates.some((t) => Number(t.id) === Number(currentSelectedId));
        const nextSelectedId = hasCurrent
          ? currentSelectedId
          : getDefaultOrChatToolId(templates, defaultTemplateId);

        set({
          templates,
          defaultTemplateId,
          selectedToolId: nextSelectedId
        });
        return templates;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn('[WorkspaceStore] Failed to load templates:', message);
        return get().templates;
      }
    },

    setTemplates(templates: ActionTemplate[]): void {
      const normalized = (Array.isArray(templates) ? templates : []).map(normalizeTemplate);
      set({ templates: normalized });
    },

    setSelectedToolId(toolId: number | null): void {
      set({ selectedToolId: toolId === null ? null : toTemplateId(toolId) });
    },

    async toggleDefaultTemplate(toolId: number): Promise<void> {
      const normalizedId = toTemplateId(toolId);
      if (!normalizedId) {
        return;
      }
      const nextId = get().defaultTemplateId === normalizedId ? '' : String(normalizedId);
      try {
        const result = await api.setDefaultTemplateId(nextId);
        if (!result?.success) {
          api.notify?.(result?.error || 'Failed to update default action.', 'error');
          return;
        }
        set({ defaultTemplateId: toTemplateId(result.id ?? nextId) });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to update default action.';
        api.notify?.(message, 'error');
      }
    },

    async deleteTool(toolId: number): Promise<boolean> {
      const target = get().templates.find((item) => Number(item.id) === Number(toolId));
      if (!target) {
        return false;
      }
      if (isChatTool(target)) {
        api.notify?.('The Chat action is built-in and cannot be deleted.', 'warning');
        return false;
      }

      const confirmResult = await api.showConfirmDialog({
        title: 'Delete Action',
        message: `Delete action "${target.name}"?`,
        detail: 'This action will be permanently removed from your library.',
        confirmLabel: 'Delete',
        cancelLabel: 'Cancel'
      }) as { confirmed?: boolean } | null;

      if (!confirmResult?.confirmed) {
        return false;
      }

      try {
        if (get().defaultTemplateId === target.id) {
          await api.setDefaultTemplateId('');
        }
        await api.deleteTemplate(target.id);
        await get().refreshTemplates();
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to delete action.';
        api.notify?.(message, 'error');
        return false;
      }
    },

    showMoreActions(): void {
      set((state) => ({ actionDisplayLimit: state.actionDisplayLimit + ACTION_LIMIT_STEP }));
    },

    showLessActions(): void {
      set({ actionDisplayLimit: INITIAL_ACTION_LIMIT });
    },

    async refreshHistoryList(query?: string): Promise<void> {
      const requestId = ++historyRequestId;
      const rawQuery = typeof query === 'string' ? query : get().activeHistoryQuery;
      const trimmedQuery = rawQuery.trim();
      const limit = get().historyPageLimit;

      set({
        activeHistoryQuery: rawQuery,
        historyLoading: true,
        historyPageOffset: 0
      });

      try {
        const totalCount = await api.getConversationsCount().catch(() => get().historyConversationsTotalCount);
        if (disposed || requestId !== historyRequestId) {
          return;
        }

        const response = trimmedQuery
          ? await api.searchInteractions({ query: trimmedQuery, limit, offset: 0 })
          : await api.getConversationsMetadata(limit, 0);

        if (disposed || requestId !== historyRequestId) {
          return;
        }

        const rows = extractHistoryRows(response);
        const summaries = groupConversationsFromRows(rows);
        const hasMore = trimmedQuery ? rows.length >= limit : summaries.length >= limit;

        set({
          historyConversations: summaries,
          historyConversationsTotalCount: Number.isFinite(Number(totalCount)) ? Number(totalCount) : summaries.length,
          historyPageOffset: 0,
          historyHasMore: hasMore,
          historyLoading: false
        });
      } catch (error) {
        if (disposed || requestId !== historyRequestId) {
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        console.warn('[WorkspaceStore] Failed to load history:', message);
        set({ historyLoading: false });
      }
    },

    async loadMoreHistory(): Promise<void> {
      const state = get();
      if (state.historyLoading || !state.historyHasMore || disposed) {
        return;
      }

      const requestId = historyRequestId;
      const query = state.activeHistoryQuery.trim();
      const limit = state.historyPageLimit;
      const nextOffset = state.historyPageOffset + limit;

      set({ historyLoading: true });

      try {
        const response = query
          ? await api.searchInteractions({ query, limit, offset: nextOffset })
          : await api.getConversationsMetadata(limit, nextOffset);

        if (disposed || requestId !== historyRequestId) {
          return;
        }

        const rows = extractHistoryRows(response);
        const incoming = groupConversationsFromRows(rows);
        const merged = mergeConversationSummaries(get().historyConversations, incoming);
        const hasMore = query ? rows.length >= limit : incoming.length >= limit;

        set({
          historyConversations: merged,
          historyPageOffset: nextOffset,
          historyHasMore: hasMore,
          historyLoading: false
        });
      } catch (error) {
        if (disposed || requestId !== historyRequestId) {
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        console.warn('[WorkspaceStore] Failed to paginate history:', message);
        set({ historyLoading: false });
      }
    },

    setHistoryHasMore(hasMore: boolean): void {
      set({ historyHasMore: Boolean(hasMore) });
    },

    setSelectedHistoryConversationId(conversationId: string | null): void {
      set({ selectedHistoryConversationId: conversationId });
    },

    upsertInteraction(interaction: InteractionRecord): void {
      if (!interaction || typeof interaction !== 'object') {
        return;
      }
      if (get().activeHistoryQuery.trim()) {
        void get().refreshHistoryList(get().activeHistoryQuery);
        return;
      }

      const conversationId = typeof interaction.conversation_id === 'string' && interaction.conversation_id.trim()
        ? interaction.conversation_id.trim()
        : (interaction.id ? `legacy-${interaction.id}` : '');
      if (!conversationId) {
        return;
      }

      const existingList = get().historyConversations;
      const existingIndex = existingList.findIndex((item) => item.id === conversationId);
      const nextTime = Date.parse(interaction.updated_at || interaction.created_at || '') || Date.now();

      let nextList: ConversationSummary[];
      if (existingIndex === -1) {
        const created: ConversationSummary = {
          id: conversationId,
          turns: [interaction],
          latest: interaction,
          latestTime: nextTime
        };
        nextList = [created, ...existingList];
        set((state) => ({
          historyConversations: nextList,
          historyConversationsTotalCount: state.historyConversationsTotalCount + 1
        }));
      } else {
        const existing = existingList[existingIndex];
        const nextTurns = [...existing.turns];
        const turnIdx = nextTurns.findIndex(
          (t) => 'id' in t && Number(t.id) === Number(interaction.id)
        );
        if (turnIdx === -1) {
          nextTurns.push(interaction);
        } else {
          nextTurns[turnIdx] = { ...nextTurns[turnIdx], ...interaction };
        }
        const updated: ConversationSummary = {
          id: conversationId,
          turns: nextTurns,
          latest: interaction,
          latestTime: Math.max(existing.latestTime, nextTime)
        };
        nextList = [...existingList];
        nextList[existingIndex] = updated;
        nextList.sort((a, b) => b.latestTime - a.latestTime);
        set({ historyConversations: nextList });
      }

      void api.getConversationsCount()
        .then((count) => {
          if (!disposed && Number.isFinite(Number(count))) {
            set({ historyConversationsTotalCount: Number(count) });
          }
        })
        .catch(() => undefined);
    },

    async deleteHistoryConversation(conversationId: string): Promise<boolean> {
      if (!conversationId) {
        return false;
      }
      const confirmResult = await api.showConfirmDialog({
        title: 'Delete Chat',
        message: 'Delete this chat from history?',
        detail: 'This conversation will be permanently removed.',
        confirmLabel: 'Delete',
        cancelLabel: 'Cancel'
      }) as { confirmed?: boolean } | null;

      if (!confirmResult?.confirmed) {
        return false;
      }

      try {
        const result = await api.deleteInteractionConversation(conversationId) as { success?: boolean; error?: string } | null;
        if (result && result.success === false) {
          api.notify?.(result.error || 'Failed to delete chat.', 'error');
          return false;
        }
        if (get().selectedHistoryConversationId === conversationId) {
          set({ selectedHistoryConversationId: null });
        }
        api.onHistoryDeleted?.(conversationId);
        await get().refreshHistoryList(get().activeHistoryQuery);
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to delete chat.';
        api.notify?.(message, 'error');
        return false;
      }
    },

    async showMoreChats(): Promise<void> {
      const nextLimit = get().chatDisplayLimit + CHAT_LIMIT_STEP;
      set({ chatDisplayLimit: nextLimit });
      if (get().historyConversations.length < nextLimit && get().historyHasMore) {
        await get().loadMoreHistory();
      }
    },

    showLessChats(): void {
      set({ chatDisplayLimit: INITIAL_CHAT_LIMIT });
    },

    openInlineSearch(): void {
      set({ inlineSearchOpen: true });
    },

    async closeInlineSearch(): Promise<void> {
      set({ inlineSearchOpen: false, activeHistoryQuery: '' });
      await get().refreshHistoryList('');
    },

    setSidebarCollapsed(collapsed: boolean, persist = true): void {
      const next = Boolean(collapsed);
      set({ sidebarCollapsed: next });
      if (persist) {
        writeSessionBool('main.sidebarCollapsed', next);
      }
    },

    toggleSidebarCollapsed(): void {
      get().setSidebarCollapsed(!get().sidebarCollapsed, true);
    },

    setSidebarTab(tab: SidebarTab): void {
      set({ selectedSidebarTab: tab === 'history' ? 'history' : 'tools' });
    },

    setContextCollapsed(collapsed: boolean, manual = false): void {
      const next = Boolean(collapsed);
      if (manual) {
        writeSessionBool('main.contextManual', true);
        writeSessionBool('main.contextCollapsed', next);
        set({ contextCollapsed: next, hasManualContextOverride: true });
      } else {
        writeSessionBool('main.contextCollapsed', next);
        set({ contextCollapsed: next });
      }
    },

    toggleContextPanel(manual = true): void {
      get().setContextCollapsed(!get().contextCollapsed, manual);
    },

    maybeAutoCollapseContextPanel(): void {
      if (!get().hasManualContextOverride) {
        get().setContextCollapsed(true, false);
      }
    },

    setUiMode(mode: UiMode): void {
      set({ uiMode: mode });
    },

    enterReviewUiLayout(mode: 'review-compact' | 'review-expanded'): void {
      const current = get();
      if (current.uiMode === 'main') {
        set({
          preReviewSidebarCollapsed: current.sidebarCollapsed,
          sidebarCollapsed: true,
          uiMode: mode
        });
      } else {
        set({ uiMode: mode });
      }
    },

    exitReviewUiLayout(): void {
      const current = get();
      if (current.uiMode === 'main') {
        return;
      }
      set({
        uiMode: 'main',
        sidebarCollapsed: current.preReviewSidebarCollapsed
      });
    },

    setThemePreview(preview: AppTheme | null): void {
      set({ themePreview: preview });
    },

    applyTheme(theme: AppTheme): void {
      const normalized: AppTheme = theme === 'dark' ? 'dark' : 'light';
      set((state) => ({
        theme: normalized,
        themePreview: state.themePreview !== null ? normalized : null
      }));
      api.applyTheme?.(normalized);
    },

    setUsageDisplaySettings(settings: UsageDisplaySettings): void {
      set({
        usageDisplaySettings: {
          showPerMessageUsage: Boolean(settings.showPerMessageUsage),
          showConversationUsage: Boolean(settings.showConversationUsage)
        }
      });
    },

    async toggleTheme(): Promise<void> {
      const previousTheme = get().theme;
      const nextTheme: AppTheme = previousTheme === 'dark' ? 'light' : 'dark';
      const hadPreview = get().themePreview !== null;

      set({
        theme: nextTheme,
        themePreview: hadPreview ? nextTheme : null
      });
      api.applyTheme?.(nextTheme);

      try {
        const result = await api.setAppTheme(nextTheme) as { success?: boolean; error?: string } | null;
        if (result && result.success === false) {
          throw new Error(result.error || 'Failed to save theme.');
        }
      } catch (error) {
        set((state) => ({
          theme: previousTheme,
          themePreview: state.themePreview !== null ? previousTheme : null
        }));
        api.applyTheme?.(previousTheme);
        const message = error instanceof Error ? error.message : 'Failed to save theme.';
        api.notify?.(message, 'error');
      }
    },

    async refreshHotkey(overrideHotkey?: string): Promise<void> {
      if (typeof overrideHotkey === 'string' && overrideHotkey.trim()) {
        set({ globalHotkey: overrideHotkey.trim() });
        return;
      }
      try {
        const hotkey = await api.getHotkey();
        if (!disposed && hotkey) {
          set({ globalHotkey: String(hotkey) });
        }
      } catch {
        return;
      }
    },

    async refreshConnectStatus(): Promise<void> {
      try {
        const [orStatus, cgStatus, compatProfiles, directByokStatus] = await Promise.all([
          api.getOpenRouterAuthStatus().catch(() => null),
          api.getChatGptStatus ? api.getChatGptStatus().catch(() => null) : Promise.resolve(null),
          api.getOpenAiCompatProfiles ? api.getOpenAiCompatProfiles().catch(() => []) : Promise.resolve([]),
          api.getDirectByokStatus ? api.getDirectByokStatus().catch(() => null) : Promise.resolve(null)
        ]);
        if (disposed) {
          return;
        }
        const orConnected = Boolean(orStatus?.connected || orStatus?.hasKey);
        const cgConnected = Boolean(cgStatus?.connected && (cgStatus?.hasPlanUse || cgStatus?.hasDirectUseGrant));
        const compatConnected = Array.isArray(compatProfiles) && compatProfiles.length > 0;
        const directConnected = Boolean(
          directByokStatus && Object.values(directByokStatus).some((entry) => Boolean(entry?.hasKey))
        );
        const connected = orConnected || cgConnected || compatConnected || directConnected;
        const targetSection: 'openrouter' | 'chatgpt' | 'api-keys' = orConnected
          ? 'openrouter'
          : (cgConnected ? 'chatgpt' : 'api-keys');
        set({
          connectStatus: {
            connected,
            label: connected ? 'Connected' : 'Not Connected',
            targetSection
          }
        });
      } catch {
        if (!disposed) {
          set({ connectStatus: { connected: false, label: 'Not Connected', targetSection: 'api-keys' } });
        }
      }
    },

    async refreshSyncStatus(incoming?: SyncStatus | null): Promise<void> {
      try {
        const status = incoming !== undefined ? incoming : await api.getSyncStatus();
        if (!disposed) {
          set({ syncStatus: mapSyncStatusView(status) });
        }
      } catch {
        if (!disposed) {
          set({ syncStatus: mapSyncStatusView(null) });
        }
      }
    },

    setSyncOverlayVisible(visible: boolean): void {
      set({ syncOverlayVisible: Boolean(visible) });
    },

    getOrderedTools(): NormalizedTemplate[] {
      const state = get();
      return getOrderedToolsForSidebar(state.templates, state.defaultTemplateId);
    },

    getSelectedTool(): NormalizedTemplate | null {
      const state = get();
      if (state.selectedToolId === null) {
        return null;
      }
      return state.templates.find((item) => Number(item.id) === Number(state.selectedToolId)) || null;
    },

    dispose(): void {
      disposed = true;
    }
  }));
}
