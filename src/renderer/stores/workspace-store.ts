import { createStore, type StoreApi } from 'zustand/vanilla';
import type {
  ActionTemplate,
  AppTheme,
  AppUpdateState,
  ConversationMetadata,
  DirectByokStatusMap,
  InteractionRecord,
  OneOffActionFolderSummary,
  SyncStatus,
  UsageDisplaySettings
} from '../../types/electron-api';
import { createInitialAppUpdateState } from '../../shared/app-updates';
import { DEFAULT_USAGE_DISPLAY_SETTINGS } from '../../shared/token-usage';
import {
  getConversationTimestamp,
  getDefaultOrChatToolId,
  getOrderedToolsForSidebar,
  groupConversationsFromRows,
  isChatTool,
  normalizeTemplate,
  resolveOneOffFolderMeta,
  sortOneOffActionFolders,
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
  getRegularConversationsCount?: () => Promise<number>;
  getRegularConversationsMetadata?: (limit: number, offset: number) => Promise<ConversationMetadata[]>;
  getOneOffActionFolders?: () => Promise<OneOffActionFolderSummary[]>;
  getOneOffFolderConversations?: (folderKey: string, limit: number, offset: number) => Promise<ConversationMetadata[]>;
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

  oneOffFolders: OneOffActionFolderSummary[];
  folderDisplayLimit: number;
  expandedFolderKeys: string[];
  folderItemsByKey: Record<string, ConversationSummary[]>;
  folderItemDisplayLimits: Record<string, number>;
  folderLoadingByKey: Record<string, boolean>;
  folderHasMoreByKey: Record<string, boolean>;
  folderPageOffsetByKey: Record<string, number>;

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
  refreshOneOffFolders: () => Promise<void>;
  toggleFolderExpanded: (folderKey: string) => Promise<void>;
  loadFolderConversations: (folderKey: string, options?: { reset?: boolean }) => Promise<void>;
  showMoreFolders: () => void;
  showLessFolders: () => void;
  showMoreFolderItems: (folderKey: string) => Promise<void>;
  showLessFolderItems: (folderKey: string) => void;
  revealOneOffConversation: (conversationId: string, folderKeyHint?: string | null) => Promise<void>;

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
const INITIAL_FOLDER_LIMIT = 5;
const FOLDER_LIMIT_STEP = 10;
const INITIAL_FOLDER_ITEM_LIMIT = 5;
const FOLDER_ITEM_LIMIT_STEP = 10;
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
 * Partition mixed conversation summaries into regular chats and one-off action folders.
 * Used as a fallback when dedicated folder IPC methods are not provided by a test harness.
 * @param {ConversationSummary[]} summaries - All grouped conversation summaries.
 * @param {NormalizedTemplate[]} templates - Active templates.
 * @returns {{ regular: ConversationSummary[], folders: OneOffActionFolderSummary[], itemsByKey: Record<string, ConversationSummary[]> }}
 */
function partitionSummariesClientSide(
  summaries: ConversationSummary[],
  templates: NormalizedTemplate[]
): {
  regular: ConversationSummary[];
  folders: OneOffActionFolderSummary[];
  itemsByKey: Record<string, ConversationSummary[]>;
} {
  const regular: ConversationSummary[] = [];
  const itemsByKey: Record<string, ConversationSummary[]> = {};
  const folderMap = new Map<string, OneOffActionFolderSummary>();

  for (const summary of summaries) {
    const meta = resolveOneOffFolderMeta(summary.latest, templates);
    if (!meta) {
      regular.push(summary);
      continue;
    }
    const bucket = itemsByKey[meta.folderKey] || [];
    bucket.push(summary);
    itemsByKey[meta.folderKey] = bucket;

    const latestIso = getConversationTimestamp(summary.latest);
    const existing = folderMap.get(meta.folderKey);
    if (!existing) {
      folderMap.set(meta.folderKey, {
        folderKey: meta.folderKey,
        templateId: meta.templateId,
        name: meta.name,
        isDeletedGroup: meta.isDeletedGroup,
        count: 1,
        latestTime: latestIso
      });
    } else {
      existing.count += 1;
      const existingTs = Date.parse(existing.latestTime || '') || 0;
      const nextTs = Date.parse(latestIso || '') || 0;
      if (nextTs > existingTs) {
        existing.latestTime = latestIso;
      }
    }
  }

  return {
    regular,
    folders: sortOneOffActionFolders(Array.from(folderMap.values())),
    itemsByKey
  };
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
  let lastKnownSelectedFolderKey: string | null = null;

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

    oneOffFolders: [],
    folderDisplayLimit: INITIAL_FOLDER_LIMIT,
    expandedFolderKeys: [],
    folderItemsByKey: {},
    folderItemDisplayLimits: {},
    folderLoadingByKey: {},
    folderHasMoreByKey: {},
    folderPageOffsetByKey: {},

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
        if (!get().activeHistoryQuery.trim()) {
          void get().refreshOneOffFolders();
        }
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
        if (trimmedQuery) {
          const [totalCount, response] = await Promise.all([
            (api.getRegularConversationsCount ? api.getRegularConversationsCount() : api.getConversationsCount())
              .catch(() => get().historyConversationsTotalCount),
            api.searchInteractions({ query: trimmedQuery, limit, offset: 0 })
          ]);
          if (disposed || requestId !== historyRequestId) {
            return;
          }
          const rows = extractHistoryRows(response);
          const summaries = groupConversationsFromRows(rows);
          set({
            historyConversations: summaries,
            historyConversationsTotalCount: Number.isFinite(Number(totalCount)) ? Number(totalCount) : summaries.length,
            historyPageOffset: 0,
            historyHasMore: rows.length >= limit,
            historyLoading: false
          });
          return;
        }

        const hasDedicatedApis = Boolean(
          api.getRegularConversationsMetadata
          && api.getRegularConversationsCount
          && api.getOneOffActionFolders
        );

        if (hasDedicatedApis) {
          const [totalCount, regularRows, rawFolders] = await Promise.all([
            api.getRegularConversationsCount!().catch(() => get().historyConversationsTotalCount),
            api.getRegularConversationsMetadata!(limit, 0),
            api.getOneOffActionFolders!().catch(() => get().oneOffFolders)
          ]);
          if (disposed || requestId !== historyRequestId) {
            return;
          }
          const summaries = groupConversationsFromRows(extractHistoryRows(regularRows));
          const sortedFolders = sortOneOffActionFolders(Array.isArray(rawFolders) ? rawFolders : []);
          const validFolderKeys = new Set(sortedFolders.map((folder) => folder.folderKey));
          const nextExpanded = get().expandedFolderKeys.filter((key) => validFolderKeys.has(key));
          const nextItemsByKey: Record<string, ConversationSummary[]> = {};
          const nextHasMore: Record<string, boolean> = {};
          const nextOffsets: Record<string, number> = {};
          for (const key of Object.keys(get().folderItemsByKey)) {
            if (validFolderKeys.has(key)) {
              nextItemsByKey[key] = get().folderItemsByKey[key];
              nextHasMore[key] = get().folderHasMoreByKey[key] ?? true;
              nextOffsets[key] = get().folderPageOffsetByKey[key] ?? 0;
            }
          }

          set({
            historyConversations: summaries,
            historyConversationsTotalCount: Number.isFinite(Number(totalCount)) ? Number(totalCount) : summaries.length,
            historyPageOffset: 0,
            historyHasMore: summaries.length >= limit,
            historyLoading: false,
            oneOffFolders: sortedFolders,
            expandedFolderKeys: nextExpanded,
            folderItemsByKey: nextItemsByKey,
            folderHasMoreByKey: nextHasMore,
            folderPageOffsetByKey: nextOffsets
          });

          if (nextExpanded.length > 0 && api.getOneOffFolderConversations) {
            await Promise.all(
              nextExpanded.map((folderKey) => get().loadFolderConversations(folderKey, { reset: true }))
            );
          }
          return;
        }

        const [totalCount, response] = await Promise.all([
          api.getConversationsCount().catch(() => get().historyConversationsTotalCount),
          api.getConversationsMetadata(limit, 0)
        ]);
        if (disposed || requestId !== historyRequestId) {
          return;
        }
        const rows = extractHistoryRows(response);
        const allSummaries = groupConversationsFromRows(rows);
        const partitioned = partitionSummariesClientSide(allSummaries, get().templates);
        const validKeys = new Set(partitioned.folders.map((folder) => folder.folderKey));
        const nextExpanded = get().expandedFolderKeys.filter((key) => validKeys.has(key));

        set({
          historyConversations: partitioned.regular,
          historyConversationsTotalCount: partitioned.folders.length > 0
            ? partitioned.regular.length
            : (Number.isFinite(Number(totalCount)) ? Number(totalCount) : partitioned.regular.length),
          historyPageOffset: 0,
          historyHasMore: allSummaries.length >= limit,
          historyLoading: false,
          oneOffFolders: partitioned.folders,
          folderItemsByKey: partitioned.itemsByKey,
          expandedFolderKeys: nextExpanded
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
          : await (api.getRegularConversationsMetadata
            ? api.getRegularConversationsMetadata(limit, nextOffset)
            : api.getConversationsMetadata(limit, nextOffset));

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
      if (!conversationId) {
        lastKnownSelectedFolderKey = null;
      }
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

      const folderMeta = resolveOneOffFolderMeta(interaction, get().templates);
      const nextTime = Date.parse(getConversationTimestamp(interaction)) || Date.now();
      const existingRegular = get().historyConversations;
      const existingFolderItems = get().folderItemsByKey;

      if (folderMeta === null) {
        const nextFolderItems: Record<string, ConversationSummary[]> = {};
        let removedFromFolderKey: string | null = null;
        for (const [key, items] of Object.entries(existingFolderItems)) {
          const filtered = items.filter((item) => item.id !== conversationId);
          if (filtered.length !== items.length) {
            removedFromFolderKey = key;
          }
          nextFolderItems[key] = filtered;
        }

        const existingIndex = existingRegular.findIndex((item) => item.id === conversationId);
        let nextRegular: ConversationSummary[];
        let totalDelta = 0;
        if (existingIndex === -1) {
          const created: ConversationSummary = {
            id: conversationId,
            turns: [interaction],
            latest: interaction,
            latestTime: nextTime
          };
          nextRegular = [created, ...existingRegular].sort((a, b) => b.latestTime - a.latestTime);
          totalDelta = 1;
        } else {
          const existing = existingRegular[existingIndex];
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
          nextRegular = [...existingRegular];
          nextRegular[existingIndex] = updated;
          nextRegular.sort((a, b) => b.latestTime - a.latestTime);
        }

        let nextFolders = get().oneOffFolders;
        if (removedFromFolderKey) {
          nextFolders = nextFolders
            .map((folder) => (
              folder.folderKey === removedFromFolderKey
                ? { ...folder, count: Math.max(0, folder.count - 1) }
                : folder
            ))
            .filter((folder) => folder.count > 0);
          if (lastKnownSelectedFolderKey === removedFromFolderKey && get().selectedHistoryConversationId === conversationId) {
            lastKnownSelectedFolderKey = null;
          }
        }

        set((state) => ({
          historyConversations: nextRegular,
          historyConversationsTotalCount: state.historyConversationsTotalCount + totalDelta,
          folderItemsByKey: nextFolderItems,
          oneOffFolders: nextFolders
        }));

        if (api.getRegularConversationsCount) {
          void api.getRegularConversationsCount()
            .then((count) => {
              if (!disposed && Number.isFinite(Number(count))) {
                set({ historyConversationsTotalCount: Number(count) });
              }
            })
            .catch(() => undefined);
        } else {
          void api.getConversationsCount()
            .then((count) => {
              if (!disposed && Number.isFinite(Number(count)) && get().oneOffFolders.length === 0) {
                set({ historyConversationsTotalCount: Number(count) });
              }
            })
            .catch(() => undefined);
        }

        if (removedFromFolderKey || api.getOneOffActionFolders) {
          void get().refreshOneOffFolders();
        }
        return;
      }

      const nextRegular = existingRegular.filter((item) => item.id !== conversationId);
      const nextFolderItems = { ...existingFolderItems };
      const targetItems = nextFolderItems[folderMeta.folderKey];
      let addedToLoadedFolder = false;
      if (targetItems || get().expandedFolderKeys.includes(folderMeta.folderKey) || !api.getOneOffActionFolders) {
        const list = targetItems ? [...targetItems] : [];
        const existingIdx = list.findIndex((item) => item.id === conversationId);
        if (existingIdx === -1) {
          list.unshift({
            id: conversationId,
            turns: [interaction],
            latest: interaction,
            latestTime: nextTime
          });
          addedToLoadedFolder = true;
        } else {
          const existing = list[existingIdx];
          list[existingIdx] = {
            ...existing,
            latest: interaction,
            latestTime: Math.max(existing.latestTime, nextTime)
          };
        }
        list.sort((a, b) => b.latestTime - a.latestTime);
        nextFolderItems[folderMeta.folderKey] = list;
      }

      const latestIso = getConversationTimestamp(interaction) || new Date(nextTime).toISOString();
      const existingFolderIndex = get().oneOffFolders.findIndex((f) => f.folderKey === folderMeta.folderKey);
      let nextFolders = [...get().oneOffFolders];
      if (existingFolderIndex === -1) {
        nextFolders.push({
          folderKey: folderMeta.folderKey,
          templateId: folderMeta.templateId,
          name: folderMeta.name,
          isDeletedGroup: folderMeta.isDeletedGroup,
          count: 1,
          latestTime: latestIso
        });
      } else {
        const existingFolder = nextFolders[existingFolderIndex];
        nextFolders[existingFolderIndex] = {
          ...existingFolder,
          name: folderMeta.name,
          count: addedToLoadedFolder ? existingFolder.count + 1 : existingFolder.count,
          latestTime: latestIso
        };
      }
      nextFolders = sortOneOffActionFolders(nextFolders);

      set({
        historyConversations: nextRegular,
        folderItemsByKey: nextFolderItems,
        oneOffFolders: nextFolders
      });

      if (api.getOneOffActionFolders) {
        void get().refreshOneOffFolders();
      }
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
      const selectedId = get().selectedHistoryConversationId;
      if (selectedId && !get().historyConversations.some((item) => item.id === selectedId)) {
        await get().revealOneOffConversation(selectedId, lastKnownSelectedFolderKey);
      }
    },

    async refreshOneOffFolders(): Promise<void> {
      if (!api.getOneOffActionFolders || disposed) {
        return;
      }
      try {
        const rawFolders = await api.getOneOffActionFolders();
        if (disposed) {
          return;
        }
        const sortedFolders = sortOneOffActionFolders(Array.isArray(rawFolders) ? rawFolders : []);
        const validKeys = new Set(sortedFolders.map((folder) => folder.folderKey));
        const nextExpanded = get().expandedFolderKeys.filter((key) => validKeys.has(key));
        const nextItemsByKey: Record<string, ConversationSummary[]> = {};
        const nextHasMore: Record<string, boolean> = {};
        const nextOffsets: Record<string, number> = {};
        for (const key of Object.keys(get().folderItemsByKey)) {
          if (validKeys.has(key)) {
            nextItemsByKey[key] = get().folderItemsByKey[key];
            nextHasMore[key] = get().folderHasMoreByKey[key] ?? true;
            nextOffsets[key] = get().folderPageOffsetByKey[key] ?? 0;
          }
        }
        set({
          oneOffFolders: sortedFolders,
          expandedFolderKeys: nextExpanded,
          folderItemsByKey: nextItemsByKey,
          folderHasMoreByKey: nextHasMore,
          folderPageOffsetByKey: nextOffsets
        });
        if (nextExpanded.length > 0 && api.getOneOffFolderConversations) {
          await Promise.all(
            nextExpanded.map((folderKey) => get().loadFolderConversations(folderKey, { reset: true }))
          );
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn('[WorkspaceStore] Failed to load action folders:', message);
      }
    },

    async toggleFolderExpanded(folderKey: string): Promise<void> {
      if (!folderKey) {
        return;
      }
      const isExpanded = get().expandedFolderKeys.includes(folderKey);
      if (isExpanded) {
        set((state) => ({
          expandedFolderKeys: state.expandedFolderKeys.filter((key) => key !== folderKey)
        }));
        return;
      }
      set((state) => ({
        expandedFolderKeys: [...state.expandedFolderKeys, folderKey],
        folderItemDisplayLimits: state.folderItemDisplayLimits[folderKey]
          ? state.folderItemDisplayLimits
          : { ...state.folderItemDisplayLimits, [folderKey]: INITIAL_FOLDER_ITEM_LIMIT }
      }));
      if (!get().folderItemsByKey[folderKey] && api.getOneOffFolderConversations) {
        await get().loadFolderConversations(folderKey, { reset: true });
      }
    },

    async loadFolderConversations(folderKey: string, options = {}): Promise<void> {
      if (!folderKey || !api.getOneOffFolderConversations || disposed) {
        return;
      }
      const reset = options.reset === true;
      if (!reset && get().folderLoadingByKey[folderKey]) {
        return;
      }
      if (!reset && get().folderHasMoreByKey[folderKey] === false) {
        return;
      }
      const limit = get().historyPageLimit;
      const offset = reset ? 0 : (get().folderPageOffsetByKey[folderKey] ?? 0) + limit;

      set((state) => ({
        folderLoadingByKey: { ...state.folderLoadingByKey, [folderKey]: true }
      }));

      try {
        const rows = await api.getOneOffFolderConversations(folderKey, limit, offset);
        if (disposed) {
          return;
        }
        const incoming = groupConversationsFromRows(extractHistoryRows(rows));
        set((state) => {
          const existing = reset ? [] : (state.folderItemsByKey[folderKey] || []);
          const merged = reset ? incoming : mergeConversationSummaries(existing, incoming);
          return {
            folderItemsByKey: { ...state.folderItemsByKey, [folderKey]: merged },
            folderPageOffsetByKey: { ...state.folderPageOffsetByKey, [folderKey]: offset },
            folderHasMoreByKey: { ...state.folderHasMoreByKey, [folderKey]: incoming.length >= limit },
            folderLoadingByKey: { ...state.folderLoadingByKey, [folderKey]: false }
          };
        });
      } catch (error) {
        if (disposed) {
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        console.warn('[WorkspaceStore] Failed to load folder conversations:', message);
        set((state) => ({
          folderLoadingByKey: { ...state.folderLoadingByKey, [folderKey]: false }
        }));
      }
    },

    showMoreFolders(): void {
      set((state) => ({ folderDisplayLimit: state.folderDisplayLimit + FOLDER_LIMIT_STEP }));
    },

    showLessFolders(): void {
      set({ folderDisplayLimit: INITIAL_FOLDER_LIMIT });
    },

    async showMoreFolderItems(folderKey: string): Promise<void> {
      const currentLimit = get().folderItemDisplayLimits[folderKey] ?? INITIAL_FOLDER_ITEM_LIMIT;
      const nextLimit = currentLimit + FOLDER_ITEM_LIMIT_STEP;
      set((state) => ({
        folderItemDisplayLimits: { ...state.folderItemDisplayLimits, [folderKey]: nextLimit }
      }));
      const loadedCount = (get().folderItemsByKey[folderKey] || []).length;
      if (loadedCount < nextLimit && get().folderHasMoreByKey[folderKey] !== false && api.getOneOffFolderConversations) {
        await get().loadFolderConversations(folderKey, { reset: false });
      }
    },

    showLessFolderItems(folderKey: string): void {
      set((state) => ({
        folderItemDisplayLimits: { ...state.folderItemDisplayLimits, [folderKey]: INITIAL_FOLDER_ITEM_LIMIT }
      }));
    },

    async revealOneOffConversation(conversationId: string, folderKeyHint?: string | null): Promise<void> {
      if (!conversationId || disposed) {
        return;
      }
      if (folderKeyHint) {
        lastKnownSelectedFolderKey = folderKeyHint;
      }
      let targetKey = folderKeyHint || null;
      if (!targetKey || !get().oneOffFolders.some((f) => f.folderKey === targetKey)) {
        if (api.getOneOffActionFolders) {
          await get().refreshOneOffFolders();
        }
      }
      if (!targetKey) {
        for (const [key, items] of Object.entries(get().folderItemsByKey)) {
          if (items.some((item) => item.id === conversationId)) {
            targetKey = key;
            break;
          }
        }
      }
      if (!targetKey) {
        return;
      }
      const folderIndex = get().oneOffFolders.findIndex((folder) => folder.folderKey === targetKey);
      if (folderIndex === -1) {
        return;
      }
      lastKnownSelectedFolderKey = targetKey;
      set((state) => ({
        expandedFolderKeys: state.expandedFolderKeys.includes(targetKey!)
          ? state.expandedFolderKeys
          : [...state.expandedFolderKeys, targetKey!],
        folderDisplayLimit: Math.max(state.folderDisplayLimit, folderIndex + 1),
        folderItemDisplayLimits: {
          ...state.folderItemDisplayLimits,
          [targetKey!]: state.folderItemDisplayLimits[targetKey!] ?? INITIAL_FOLDER_ITEM_LIMIT
        }
      }));

      if (api.getOneOffFolderConversations) {
        await get().loadFolderConversations(targetKey, { reset: true });
        let foundIndex = (get().folderItemsByKey[targetKey] || []).findIndex((item) => item.id === conversationId);
        while (foundIndex === -1 && get().folderHasMoreByKey[targetKey] && !disposed) {
          await get().loadFolderConversations(targetKey, { reset: false });
          foundIndex = (get().folderItemsByKey[targetKey] || []).findIndex((item) => item.id === conversationId);
        }
        if (foundIndex !== -1) {
          set((state) => ({
            folderItemDisplayLimits: {
              ...state.folderItemDisplayLimits,
              [targetKey!]: Math.max(
                state.folderItemDisplayLimits[targetKey!] ?? INITIAL_FOLDER_ITEM_LIMIT,
                foundIndex + 1
              )
            }
          }));
        }
      } else {
        const foundIndex = (get().folderItemsByKey[targetKey] || []).findIndex((item) => item.id === conversationId);
        if (foundIndex !== -1) {
          set((state) => ({
            folderItemDisplayLimits: {
              ...state.folderItemDisplayLimits,
              [targetKey!]: Math.max(
                state.folderItemDisplayLimits[targetKey!] ?? INITIAL_FOLDER_ITEM_LIMIT,
                foundIndex + 1
              )
            }
          }));
        }
      }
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
