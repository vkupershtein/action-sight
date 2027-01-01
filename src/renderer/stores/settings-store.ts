import { createStore, type StoreApi } from 'zustand/vanilla';
import { PROVIDER_CATALOG } from '../../shared/openrouter-providers';
import { createEmptyWebSearchStatus } from '../../shared/web-search-providers';
import {
  DEFAULT_BLOCKED_FILE_PATTERNS,
  DEFAULT_TOOL_APPROVAL_SETTINGS,
  normalizeBlockedFilePatterns,
  type ToolApprovalSettings
} from '../../shared/tool-runtime';
import type {
  AppTheme,
  AppUpdateState,
  ChatGptStatus,
  DirectByokProviderId,
  DirectByokStatusMap,
  DirectByokTestResult,
  OpenAiCompatProfile,
  OpenAiCompatSaveInput,
  OpenAiCompatTestResult,
  SyncStatus,
  UsageDisplaySettings,
  WebSearchMode,
  WebSearchProviderId,
  WebSearchSaveConfigInput,
  WebSearchStatus,
  WebSearchTestResult
} from '../../types/electron-api';
import { createInitialAppUpdateState } from '../../shared/app-updates';
import { DEFAULT_USAGE_DISPLAY_SETTINGS } from '../../shared/token-usage';

const EMPTY_DIRECT_BYOK_STATUS: DirectByokStatusMap = {
  openai: { hasKey: false, updatedAt: null },
  anthropic: { hasKey: false, updatedAt: null },
  google: { hasKey: false, updatedAt: null }
};

export interface ProviderOverrideRow {
  key: string;
  label: string;
}

export interface ProviderModelDescriptor {
  id: string;
  name?: string;
  created?: number | null;
}

export interface ProviderModelCatalogData {
  providers: Record<string, ProviderModelDescriptor[]>;
  free: ProviderModelDescriptor[];
}

export interface OpenRouterAuthState {
  encryptionAvailable: boolean;
  authInProgress: boolean;
  hasKey: boolean;
  error?: string | null;
}

export interface LaunchAtLoginState {
  supported: boolean;
  enabled: boolean;
  updating: boolean;
  error: string | null;
}

export interface ChatGptAccountOption {
  id: string;
  label: string;
}

export interface SettingsChatGptState {
  connected: boolean;
  authInProgress: boolean;
  disconnecting: boolean;
  hasPlanUse: boolean;
  email: string | null;
  activeAccountId: string | null;
  pendingAccountId: string | null;
  accounts: ChatGptAccountOption[];
  error: string | null;
}

export interface SettingsSyncState {
  configured: boolean;
  connected: boolean;
  syncEnabled: boolean;
  syncing: boolean;
  pendingLocalChanges: boolean;
  lastSyncAt: string | null;
  lastRemoteRevision: string | null;
  lastError: string | null;
  userEmail: string | null;
}

export interface StatusNotice {
  message: string;
  type: 'info' | 'success' | 'error';
}

export interface HistoryCleanupRange {
  dateFrom: string | null;
  dateTo: string | null;
  label: string;
  conversationCount?: number;
}

export interface SettingsParsedAccelerator {
  incomplete?: boolean;
  hotkey?: string | null;
  error?: string | null;
}

export interface SettingsApi {
  getHotkey?: () => Promise<string>;
  updateHotkey?: (hotkey: string) => Promise<{ success?: boolean; hotkey?: string; error?: string }>;
  disableHotkey?: () => Promise<unknown>;
  enableHotkey?: () => Promise<unknown>;
  getLaunchAtLogin?: () => Promise<{ supported?: boolean; enabled?: boolean }>;
  setLaunchAtLogin?: (enabled: boolean) => Promise<{ success?: boolean; enabled?: boolean; error?: string }>;
  getAppTheme?: () => Promise<AppTheme | string>;
  setAppTheme?: (theme: AppTheme) => Promise<{ success?: boolean; theme?: AppTheme; error?: string }>;
  applyTheme?: (theme: AppTheme) => void;
  getUsageDisplaySettings?: () => Promise<UsageDisplaySettings>;
  setUsageDisplaySettings?: (patch: Partial<UsageDisplaySettings>) => Promise<{
    success?: boolean;
    settings?: UsageDisplaySettings;
    error?: string;
  }>;
  applyUsageDisplaySettings?: (settings: UsageDisplaySettings) => void;
  getToolApprovalSettings?: () => Promise<ToolApprovalSettings>;
  setToolApprovalSettings?: (patch: Partial<ToolApprovalSettings>) => Promise<{
    success?: boolean;
    settings?: ToolApprovalSettings;
    error?: string;
  }>;
  resetBlockedFilePatterns?: () => Promise<{
    success?: boolean;
    settings?: ToolApprovalSettings;
    error?: string;
  }>;
  onToolApprovalSettingsChanged?: (callback: (settings: ToolApprovalSettings) => void) => void;
  getOpenRouterAuthStatus?: () => Promise<Record<string, unknown>>;
  getOpenRouterKeyStatus?: () => Promise<Record<string, unknown>>;
  startOpenRouterOAuth?: () => Promise<{ success?: boolean; error?: string }>;
  cancelOpenRouterOAuth?: () => Promise<unknown>;
  setOpenRouterApiKey?: (apiKey: string) => Promise<{ success?: boolean; error?: string }>;
  onOpenRouterAuthChanged?: (callback: (status?: Record<string, unknown>) => void) => void;
  getChatGptStatus?: () => Promise<ChatGptStatus | Record<string, unknown>>;
  startChatGptAuth?: (options?: { accountId?: string; newAccount?: boolean }) => Promise<{
    success?: boolean;
    code?: string;
    error?: string;
    status?: Record<string, unknown>;
  }>;
  cancelChatGptAuth?: () => Promise<unknown>;
  disconnectChatGpt?: () => Promise<{ success?: boolean; error?: string; status?: Record<string, unknown> }>;
  onChatGptStatusChanged?: (callback: (status?: Record<string, unknown>) => void) => void;
  getOpenAiCompatProfiles?: () => Promise<OpenAiCompatProfile[]>;
  saveOpenAiCompatProfile?: (profileInput: OpenAiCompatSaveInput) => Promise<{
    success?: boolean;
    profile?: OpenAiCompatProfile;
    profiles?: OpenAiCompatProfile[];
    error?: string;
  }>;
  deleteOpenAiCompatProfile?: (profileId: string) => Promise<{
    success?: boolean;
    profiles?: OpenAiCompatProfile[];
    error?: string;
  }>;
  testOpenAiCompatConnection?: (testInput: Record<string, unknown>) => Promise<OpenAiCompatTestResult>;
  onOpenAiCompatProfilesChanged?: (callback: (profiles?: OpenAiCompatProfile[]) => void) => void;
  getDirectByokStatus?: () => Promise<DirectByokStatusMap>;
  saveDirectByokKey?: (providerId: DirectByokProviderId, apiKey: string) => Promise<{
    success?: boolean;
    status?: DirectByokStatusMap;
    error?: string;
  }>;
  clearDirectByokKey?: (providerId: DirectByokProviderId) => Promise<{
    success?: boolean;
    status?: DirectByokStatusMap;
    error?: string;
  }>;
  testDirectByokConnection?: (providerId: DirectByokProviderId, apiKey?: string | null) => Promise<DirectByokTestResult>;
  onDirectByokChanged?: (callback: (status?: DirectByokStatusMap) => void) => void;
  getWebSearchStatus?: () => Promise<WebSearchStatus>;
  setWebSearchMode?: (mode: WebSearchMode) => Promise<{
    success?: boolean;
    status?: WebSearchStatus;
    error?: string;
  }>;
  saveWebSearchProviderConfig?: (providerId: WebSearchProviderId, config: WebSearchSaveConfigInput) => Promise<{
    success?: boolean;
    status?: WebSearchStatus;
    error?: string;
  }>;
  clearWebSearchProviderConfig?: (providerId: WebSearchProviderId) => Promise<{
    success?: boolean;
    status?: WebSearchStatus;
    error?: string;
  }>;
  testWebSearchProvider?: (
    providerId: WebSearchProviderId,
    overrideConfig?: WebSearchSaveConfigInput,
    query?: string
  ) => Promise<WebSearchTestResult>;
  onWebSearchChanged?: (callback: (status?: WebSearchStatus) => void) => void;
  getSyncStatus?: () => Promise<SyncStatus | Record<string, unknown>>;
  connectGoogleSync?: () => Promise<{ success?: boolean; error?: string }>;
  disconnectGoogleSync?: () => Promise<{ success?: boolean; error?: string }>;
  runSyncNow?: () => Promise<{ success?: boolean; error?: string }>;
  onSyncStatusChanged?: (callback: (status?: Record<string, unknown>) => void) => void;
  onSyncDataChanged?: (callback: (payload?: Record<string, unknown>) => void) => void;
  getProviderModelOverrides?: () => Promise<Record<string, string>>;
  setProviderModelOverride?: (
    providerKey: string,
    modelId: string | null
  ) => Promise<{ success?: boolean; overrides?: Record<string, string>; error?: string }>;
  getProviderModelCatalog?: () => Promise<{ source?: string; modelCatalog?: ProviderModelCatalogData }>;
  onProviderModelOverridesChanged?: (callback: (payload?: Record<string, string>) => void) => void;
  onProviderModelCatalogChanged?: (
    callback: (payload?: { source?: string; modelCatalog?: ProviderModelCatalogData }) => void
  ) => void;
  openProjectSupport?: () => Promise<{ success?: boolean; error?: string }>;
  getSupportUrl?: () => Promise<string>;
  getAppUpdateStatus?: () => Promise<AppUpdateState | null>;
  checkForAppUpdates?: (options?: { prompt?: boolean }) => Promise<AppUpdateState | null>;
  downloadAppUpdate?: () => Promise<{ success: boolean; state: AppUpdateState | null; error?: string }>;
  installAppUpdate?: () => Promise<{ success: boolean; error?: string }>;
  openAppUpdateReleases?: () => Promise<{ success?: boolean; error?: string }>;
  onAppUpdateStatusChanged?: (callback: (status: AppUpdateState) => void) => void;
  openExternalUrl?: (url: string) => Promise<unknown>;
  previewDeleteInteractionsByPeriod?: (payload: {
    dateFrom: string | null;
    dateTo: string | null;
  }) => Promise<{ success?: boolean; conversationCount?: number; error?: string }>;
  deleteInteractionsByPeriod?: (payload: {
    dateFrom: string | null;
    dateTo: string | null;
  }) => Promise<{
    success?: boolean;
    deletedConversationCount?: number;
    deletedInteractionCount?: number;
    deletedConversationIds?: string[];
    error?: string;
  }>;
  setOnboardingSeen?: (seen: boolean) => Promise<unknown>;
  checkAccessibilityPermission?: () => Promise<unknown>;
  onShowOnboarding?: (callback: (payload?: { hotkey?: string }) => void) => void;
  formatHotkeyForDisplay?: (hotkey: string) => string;
  notify?: (message: string, type?: 'info' | 'success' | 'error') => void;
  onHotkeyUpdated?: (hotkey: string) => void;
  onHistoryBulkDeleted?: (deletedConversationIds?: string[]) => void;
  onTemplatesChanged?: () => void;
  onSyncOverlayChange?: (visible: boolean) => void;
  onStartGuidedTour?: (onComplete: () => void) => void;
  now?: () => number;
}

export interface SettingsScrollRequest {
  section: string;
  nonce: number;
}

export interface SettingsStoreState {
  settingsOpen: boolean;
  activeSection: string;
  scrollSectionRequest: SettingsScrollRequest | null;
  savedHotkey: string;
  recordedHotkey: string | null;
  isRecordingHotkey: boolean;
  recordingPreviewHotkey: string | null;
  hotkeyStatus: StatusNotice | null;
  launchAtLogin: LaunchAtLoginState;
  theme: AppTheme;
  usageDisplaySettings: UsageDisplaySettings;
  providerModelOverrides: Record<string, string>;
  providerModelCatalog: ProviderModelCatalogData;
  providerModelCatalogSource: string;
  openProviderPopoverKey: string | null;
  openRouterStatus: OpenRouterAuthState;
  openRouterStatusError: string | null;
  chatGptStatus: SettingsChatGptState;
  chatGptStatusError: string | null;
  selectedChatGptAccountId: string;
  openAiCompatProfiles: OpenAiCompatProfile[];
  openAiCompatSaving: boolean;
  openAiCompatTesting: boolean;
  openAiCompatTestResult: OpenAiCompatTestResult | null;
  openAiCompatError: string | null;
  directByokStatus: DirectByokStatusMap;
  directByokSaving: boolean;
  directByokTesting: boolean;
  directByokTestResult: DirectByokTestResult | null;
  directByokError: string | null;
  webSearchStatus: WebSearchStatus;
  webSearchSaving: boolean;
  webSearchTesting: boolean;
  webSearchTestResult: WebSearchTestResult | null;
  webSearchError: string | null;
  webSearchStatusMessage: string | null;
  syncStatus: SettingsSyncState;
  syncActionInProgress: boolean;
  manualSyncOverlayVisible: boolean;
  appUpdateStatus: AppUpdateState;
  supportUrl: string;
  cleanupPreset: string;
  cleanupFromDate: string;
  cleanupToDate: string;
  cleanupStatus: StatusNotice | null;
  pendingCleanupRange: HistoryCleanupRange | null;
  onboardingOpen: boolean;
  onboardingStep: number;
  onboardingHotkey: string;
  dontShowOnboardingAgain: boolean;
  onboardingTourActive: boolean;
  initializeSubscriptions: () => void;
  openSettings: (options?: { section?: string }) => Promise<void>;
  closeSettings: () => Promise<void>;
  setActiveSection: (section: string) => void;
  clearScrollSectionRequest: () => void;
  loadSettingsData: () => Promise<void>;
  toggleHotkeyRecording: () => Promise<void>;
  handleRecordedHotkey: (parsed: SettingsParsedAccelerator) => Promise<boolean>;
  saveHotkey: () => Promise<{ success: boolean }>;
  resetHotkey: () => Promise<void>;
  refreshLaunchAtLogin: () => Promise<void>;
  toggleLaunchAtLogin: (desired: boolean) => Promise<void>;
  refreshTheme: () => Promise<void>;
  changeTheme: (nextTheme: string) => Promise<void>;
  refreshUsageDisplaySettings: () => Promise<void>;
  updateUsageDisplaySettings: (patch: Partial<UsageDisplaySettings>) => Promise<void>;
  toolApprovalSettings: ToolApprovalSettings;
  refreshToolApprovalSettings: () => Promise<void>;
  updateToolApprovalSettings: (patch: Partial<ToolApprovalSettings>) => Promise<void>;
  resetBlockedFilePatterns: () => Promise<void>;
  refreshProviderModels: () => Promise<void>;
  setProviderOverride: (providerKey: string, modelId: string | null) => Promise<boolean>;
  openProviderPopover: (providerKey: string) => void;
  closeProviderPopover: () => void;
  refreshOpenRouterAuthStatus: () => Promise<void>;
  connectOpenRouterOAuth: (source?: 'settings' | 'onboarding') => Promise<void>;
  cancelOpenRouterOAuth: () => Promise<void>;
  clearOpenRouterKey: () => Promise<void>;
  saveManualOpenRouterKey: (rawKey: string, source?: 'settings' | 'onboarding') => Promise<boolean>;
  refreshChatGptStatus: () => Promise<void>;
  setSelectedChatGptAccountId: (accountId: string) => void;
  connectChatGpt: (options?: { newAccount?: boolean; source?: 'settings' | 'onboarding' }) => Promise<void>;
  cancelChatGptAuth: () => Promise<void>;
  disconnectChatGpt: () => Promise<void>;
  openChatGptUsageSettings: () => Promise<void>;
  refreshOpenAiCompatProfiles: () => Promise<void>;
  saveOpenAiCompatProfile: (input: OpenAiCompatSaveInput) => Promise<boolean>;
  deleteOpenAiCompatProfile: (profileId: string) => Promise<boolean>;
  testOpenAiCompatConnection: (input: Record<string, unknown>) => Promise<OpenAiCompatTestResult | null>;
  clearOpenAiCompatFeedback: () => void;
  refreshDirectByokStatus: () => Promise<void>;
  saveDirectByokKey: (providerId: DirectByokProviderId, apiKey: string) => Promise<boolean>;
  clearDirectByokKey: (providerId: DirectByokProviderId) => Promise<boolean>;
  testDirectByokConnection: (providerId: DirectByokProviderId, apiKey?: string | null) => Promise<DirectByokTestResult | null>;
  clearDirectByokFeedback: () => void;
  refreshWebSearchStatus: () => Promise<void>;
  setWebSearchMode: (mode: WebSearchMode) => Promise<boolean>;
  saveWebSearchProviderConfig: (providerId: WebSearchProviderId, config: WebSearchSaveConfigInput) => Promise<boolean>;
  clearWebSearchProviderConfig: (providerId: WebSearchProviderId) => Promise<boolean>;
  testWebSearchProvider: (
    providerId: WebSearchProviderId,
    overrideConfig?: WebSearchSaveConfigInput,
    query?: string
  ) => Promise<WebSearchTestResult | null>;
  clearWebSearchFeedback: () => void;
  refreshSyncStatus: () => Promise<void>;
  connectGoogleSync: (source?: 'settings' | 'onboarding') => Promise<void>;
  disconnectGoogleSync: () => Promise<void>;
  runGoogleSyncNow: () => Promise<void>;
  loadSupportUrl: () => Promise<void>;
  openProjectSupport: () => Promise<void>;
  refreshAppUpdateStatus: () => Promise<void>;
  checkForAppUpdates: () => Promise<void>;
  downloadAppUpdate: () => Promise<void>;
  installAppUpdate: () => Promise<void>;
  openAppUpdateReleases: () => Promise<void>;
  setCleanupPreset: (preset: string) => void;
  setCleanupDates: (patch: { fromDate?: string; toDate?: string }) => void;
  previewHistoryCleanup: () => Promise<void>;
  cancelHistoryCleanup: () => void;
  confirmHistoryCleanup: () => Promise<void>;
  openOnboarding: (hotkey?: string | null) => Promise<void>;
  closeOnboarding: () => Promise<void>;
  setOnboardingStep: (index: number) => void;
  setDontShowOnboardingAgain: (checked: boolean) => void;
  startOnboardingTour: () => void;
}

export type SettingsStore = StoreApi<SettingsStoreState>;

export const PROVIDER_OVERRIDE_ROWS: ProviderOverrideRow[] = PROVIDER_CATALOG.map((provider) => ({
  key: provider.key,
  label: provider.overrideLabel
}));

const DEFAULT_GLOBAL_HOTKEY = 'CommandOrControl+Space';

/**
 * Normalize raw theme value to 'light' or 'dark'.
 * @param {unknown} value - Candidate theme value.
 * @returns {AppTheme}
 */
export function normalizeAppTheme(value: unknown): AppTheme {
  return String(value || '').trim().toLowerCase() === 'dark' ? 'dark' : 'light';
}

/**
 * Normalize one settings section key.
 * @param {string | null | undefined} section - Raw section key.
 * @returns {string}
 */
export function normalizeSettingsSectionKey(section: string | null | undefined): string {
  return typeof section === 'string' ? section.trim().toLowerCase() : '';
}

/**
 * Normalize OpenRouter auth payload from IPC into a stable shape.
 * @param {Record<string, unknown> | null | undefined} payload - Raw IPC payload.
 * @returns {OpenRouterAuthState}
 */
export function normalizeOpenRouterStatus(payload: Record<string, unknown> | null | undefined): OpenRouterAuthState {
  const record = payload && typeof payload === 'object' ? payload : {};
  return {
    encryptionAvailable: record.encryptionAvailable === undefined ? true : Boolean(record.encryptionAvailable),
    authInProgress: Boolean(record.authInProgress),
    hasKey: Boolean(record.hasKey),
    error: typeof record.error === 'string' ? record.error : null
  };
}

/**
 * Normalize ChatGPT status payload from IPC into a stable shape.
 * @param {Record<string, unknown> | null | undefined} payload - Raw IPC payload.
 * @returns {SettingsChatGptState}
 */
export function normalizeChatGptStatus(payload: Record<string, unknown> | null | undefined): SettingsChatGptState {
  const record = payload && typeof payload === 'object' ? payload : {};
  const rawAccounts = Array.isArray(record.accounts) ? record.accounts : [];
  const accounts: ChatGptAccountOption[] = rawAccounts
    .map((entry) => {
      const account = entry as Record<string, unknown>;
      const id = String(account.id ?? account.accountId ?? '').trim();
      const label = String(account.label ?? account.email ?? id).trim();
      return id ? { id, label } : null;
    })
    .filter((item): item is ChatGptAccountOption => item !== null);

  return {
    connected: Boolean(record.connected),
    authInProgress: Boolean(record.authInProgress ?? record.pending),
    disconnecting: Boolean(record.disconnecting),
    hasPlanUse: Boolean(record.hasPlanUse ?? record.hasDirectUseGrant),
    email: typeof record.email === 'string' && record.email.trim() ? record.email : null,
    activeAccountId: typeof record.activeAccountId === 'string' && record.activeAccountId ? record.activeAccountId : null,
    pendingAccountId: typeof record.pendingAccountId === 'string' && record.pendingAccountId ? record.pendingAccountId : null,
    accounts,
    error: typeof record.error === 'string' && record.error.trim() ? record.error : null
  };
}

/**
 * Normalize Google Drive sync status payload from IPC into a stable shape.
 * @param {Record<string, unknown> | null | undefined} payload - Raw IPC payload.
 * @returns {SettingsSyncState}
 */
export function normalizeSyncStatus(payload: Record<string, unknown> | null | undefined): SettingsSyncState {
  const record = payload && typeof payload === 'object' ? payload : {};
  return {
    configured: Boolean(record.configured),
    connected: Boolean(record.connected),
    syncEnabled: Boolean(record.syncEnabled ?? record.enabled),
    syncing: Boolean(record.syncing),
    pendingLocalChanges: Boolean(record.pendingLocalChanges),
    lastSyncAt: typeof record.lastSyncAt === 'string' && record.lastSyncAt ? record.lastSyncAt : null,
    lastRemoteRevision: typeof record.lastRemoteRevision === 'string' && record.lastRemoteRevision
      ? record.lastRemoteRevision
      : null,
    lastError: typeof record.lastError === 'string' && record.lastError
      ? record.lastError
      : typeof record.error === 'string' && record.error
        ? record.error
        : null,
    userEmail: typeof record.userEmail === 'string' && record.userEmail
      ? record.userEmail
      : typeof record.email === 'string' && record.email
        ? record.email
        : null
  };
}

/**
 * Build compact multi-line sync diagnostics summary.
 * @param {SettingsSyncState} status - Normalized sync status.
 * @returns {string}
 */
export function formatSyncDetails(status: SettingsSyncState): string {
  const lines = [
    'Provider: Google Drive',
    `Connected: ${status.connected ? 'Yes' : 'No'}`,
    `Configured: ${status.configured ? 'Yes' : 'No'}`,
    `Sync enabled: ${status.syncEnabled ? 'Yes' : 'No'}`,
    `Pending local changes: ${status.pendingLocalChanges ? 'Yes' : 'No'}`
  ];

  if (status.lastSyncAt) {
    lines.push(`Last sync: ${new Date(status.lastSyncAt).toLocaleString()}`);
  }
  if (status.lastRemoteRevision) {
    lines.push(`Remote revision: ${status.lastRemoteRevision}`);
  }
  if (status.lastError) {
    lines.push(`Last error: ${status.lastError}`);
  }

  return lines.join('\n');
}

/**
 * Return the model list for one provider override row.
 * @param {ProviderModelCatalogData} catalog - Provider model catalog.
 * @param {string} providerKey - Provider key.
 * @returns {ProviderModelDescriptor[]}
 */
export function getProviderCatalogList(
  catalog: ProviderModelCatalogData,
  providerKey: string
): ProviderModelDescriptor[] {
  if (providerKey === 'free') {
    return Array.isArray(catalog?.free) ? catalog.free : [];
  }
  const providers = catalog?.providers;
  if (!providers || typeof providers !== 'object') {
    return [];
  }
  const list = providers[providerKey];
  return Array.isArray(list) ? list : [];
}

/**
 * Resolve display label for a selected provider override model ID.
 * @param {ProviderModelCatalogData} catalog - Provider model catalog.
 * @param {string} providerKey - Provider key.
 * @param {string} modelId - Selected model ID.
 * @returns {string}
 */
export function getOverrideModelLabel(
  catalog: ProviderModelCatalogData,
  providerKey: string,
  modelId: string
): string {
  const list = getProviderCatalogList(catalog, providerKey);
  const match = list.find((item) => item?.id === modelId);
  if (match?.name) {
    return match.name;
  }
  return modelId;
}

/**
 * Format model creation timestamp for picker metadata lines.
 * @param {ProviderModelDescriptor} model - Model descriptor.
 * @returns {string}
 */
export function formatProviderModelMeta(model: ProviderModelDescriptor): string {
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
 * Convert a YYYY-MM-DD date input value to an ISO start-of-day timestamp.
 * @param {string} value - Raw date input string.
 * @returns {string | null}
 */
export function toIsoStartOfDay(value: string): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(`${value.trim()}T00:00:00.000`);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString();
}

/**
 * Convert a YYYY-MM-DD date input value to an ISO end-of-day timestamp.
 * @param {string} value - Raw date input string.
 * @returns {string | null}
 */
export function toIsoEndOfDay(value: string): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(`${value.trim()}T23:59:59.999`);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString();
}

/**
 * Format a YYYY-MM-DD date input value into a localized label.
 * @param {string} value - Raw date input string.
 * @returns {string}
 */
function formatDateInputLabel(value: string): string {
  if (typeof value !== 'string' || !value.trim()) return '';
  const parsed = Date.parse(`${value.trim()}T00:00:00.000`);
  if (Number.isNaN(parsed)) return value;
  return new Date(parsed).toLocaleDateString();
}

/**
 * Build and validate a history cleanup date range from preset or custom dates.
 * @param {string} preset - Selected cleanup preset.
 * @param {string} fromDate - Custom from date value.
 * @param {string} toDate - Custom to date value.
 * @param {number} nowMs - Current epoch timestamp in milliseconds.
 * @returns {{ success: boolean; range?: HistoryCleanupRange; error?: string }}
 */
export function buildHistoryCleanupRange(
  preset: string,
  fromDate: string,
  toDate: string,
  nowMs: number = Date.now()
): { success: boolean; range?: HistoryCleanupRange; error?: string } {
  const normalizedPreset = String(preset || '').trim();

  if (normalizedPreset === 'older-30d' || normalizedPreset === 'older-90d' || normalizedPreset === 'older-180d') {
    const days = Number(normalizedPreset.replace('older-', '').replace('d', ''));
    return {
      success: true,
      range: {
        dateFrom: null,
        dateTo: new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString(),
        label: `Older than ${days} days`
      }
    };
  }

  if (normalizedPreset === '7d' || normalizedPreset === '30d' || normalizedPreset === '90d') {
    const days = Number(normalizedPreset.replace('d', ''));
    return {
      success: true,
      range: {
        dateFrom: new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString(),
        dateTo: new Date(nowMs).toISOString(),
        label: `Last ${days} days`
      }
    };
  }

  if (normalizedPreset !== 'custom') {
    return { success: false, error: 'Please select a valid cleanup range.' };
  }

  const fromValue = String(fromDate || '').trim();
  const toValue = String(toDate || '').trim();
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
 * Create a framework-agnostic Zustand store owning Settings and Onboarding modal state.
 * @param {SettingsApi} api - Injected IPC and notification seam.
 * @returns {SettingsStore}
 */
export function createSettingsStore(api: SettingsApi): SettingsStore {
  let subscriptionsInitialized = false;
  let scrollRequestNonce = 0;
  const formatHotkey = (hotkey: string): string => (
    api.formatHotkeyForDisplay ? api.formatHotkeyForDisplay(hotkey) : hotkey
  );

  return createStore<SettingsStoreState>((set, get) => ({
    settingsOpen: false,
    activeSection: 'hotkey',
    scrollSectionRequest: null,
    savedHotkey: 'Control+Space',
    recordedHotkey: null,
    isRecordingHotkey: false,
    recordingPreviewHotkey: null,
    hotkeyStatus: null,
    launchAtLogin: {
      supported: false,
      enabled: false,
      updating: false,
      error: null
    },
    theme: 'light',
    usageDisplaySettings: { ...DEFAULT_USAGE_DISPLAY_SETTINGS },
    toolApprovalSettings: {
      autoApproveWrites: DEFAULT_TOOL_APPROVAL_SETTINGS.autoApproveWrites,
      blockedFilePatterns: [...DEFAULT_BLOCKED_FILE_PATTERNS]
    },
    providerModelOverrides: {},
    providerModelCatalog: { providers: {}, free: [] },
    providerModelCatalogSource: 'not-started',
    openProviderPopoverKey: null,
    openRouterStatus: {
      encryptionAvailable: true,
      authInProgress: false,
      hasKey: false,
      error: null
    },
    openRouterStatusError: null,
    chatGptStatus: {
      connected: false,
      authInProgress: false,
      disconnecting: false,
      hasPlanUse: false,
      email: null,
      activeAccountId: null,
      pendingAccountId: null,
      accounts: [],
      error: null
    },
    chatGptStatusError: null,
    selectedChatGptAccountId: '',
    openAiCompatProfiles: [],
    openAiCompatSaving: false,
    openAiCompatTesting: false,
    openAiCompatTestResult: null,
    openAiCompatError: null,
    directByokStatus: { ...EMPTY_DIRECT_BYOK_STATUS },
    directByokSaving: false,
    directByokTesting: false,
    directByokTestResult: null,
    directByokError: null,
    webSearchStatus: createEmptyWebSearchStatus(),
    webSearchSaving: false,
    webSearchTesting: false,
    webSearchTestResult: null,
    webSearchError: null,
    webSearchStatusMessage: null,
    syncStatus: {
      configured: false,
      connected: false,
      syncEnabled: false,
      syncing: false,
      pendingLocalChanges: false,
      lastSyncAt: null,
      lastRemoteRevision: null,
      lastError: null,
      userEmail: null
    },
    syncActionInProgress: false,
    manualSyncOverlayVisible: false,
    appUpdateStatus: createInitialAppUpdateState(''),
    supportUrl: '',
    cleanupPreset: 'older-30d',
    cleanupFromDate: '',
    cleanupToDate: '',
    cleanupStatus: null,
    pendingCleanupRange: null,
    onboardingOpen: false,
    onboardingStep: 0,
    onboardingHotkey: 'Control+Space',
    dontShowOnboardingAgain: false,
    onboardingTourActive: false,

    initializeSubscriptions() {
      if (subscriptionsInitialized) return;
      subscriptionsInitialized = true;

      api.onOpenRouterAuthChanged?.((status) => {
        set({
          openRouterStatus: normalizeOpenRouterStatus(status),
          openRouterStatusError: null
        });
      });

      api.onChatGptStatusChanged?.((status) => {
        const normalized = normalizeChatGptStatus(status);
        set({
          chatGptStatus: normalized,
          chatGptStatusError: null,
          selectedChatGptAccountId: normalized.activeAccountId || normalized.pendingAccountId || ''
        });
      });

      api.onOpenAiCompatProfilesChanged?.((profiles) => {
        set({
          openAiCompatProfiles: Array.isArray(profiles) ? profiles : []
        });
      });

      api.onDirectByokChanged?.((status) => {
        set({
          directByokStatus: status && typeof status === 'object' ? status : { ...EMPTY_DIRECT_BYOK_STATUS }
        });
      });

      api.onWebSearchChanged?.((status) => {
        set({
          webSearchStatus: status && typeof status === 'object' ? status : createEmptyWebSearchStatus()
        });
      });

      api.onToolApprovalSettingsChanged?.((settings) => {
        if (settings && typeof settings === 'object') {
          set({
            toolApprovalSettings: {
              autoApproveWrites: Boolean(settings.autoApproveWrites),
              blockedFilePatterns: normalizeBlockedFilePatterns(settings.blockedFilePatterns)
            }
          });
        }
      });

      api.onSyncStatusChanged?.((status) => {
        set({ syncStatus: normalizeSyncStatus(status) });
      });

      api.onSyncDataChanged?.(() => {
        api.onTemplatesChanged?.();
        api.onHistoryBulkDeleted?.();
      });

      api.onProviderModelOverridesChanged?.((payload) => {
        set({
          providerModelOverrides: payload && typeof payload === 'object' ? { ...payload } : {}
        });
      });

      api.onProviderModelCatalogChanged?.((payload) => {
        set({
          providerModelCatalogSource: payload?.source || 'not-started',
          providerModelCatalog: payload?.modelCatalog || { providers: {}, free: [] }
        });
      });

      api.onShowOnboarding?.(async (payload) => {
        const fallbackHotkey = await api.getHotkey?.().catch(() => null);
        await get().openOnboarding(payload?.hotkey || fallbackHotkey || null);
      });

      api.onAppUpdateStatusChanged?.((status) => {
        if (status) {
          set({ appUpdateStatus: status });
        }
      });

      void get().loadSupportUrl();
    },

    async openSettings(options = {}) {
      get().initializeSubscriptions();

      let currentHotkey = get().savedHotkey;
      try {
        if (api.getHotkey) {
          currentHotkey = await api.getHotkey();
        }
      } catch {
        // Keep last known hotkey on read failure.
      }

      const initialSection = normalizeSettingsSectionKey(options?.section) || 'hotkey';
      const openNonce = ++scrollRequestNonce;
      set({
        settingsOpen: true,
        activeSection: initialSection,
        scrollSectionRequest: { section: initialSection, nonce: openNonce },
        savedHotkey: currentHotkey,
        recordedHotkey: currentHotkey,
        isRecordingHotkey: false,
        recordingPreviewHotkey: null,
        hotkeyStatus: null,
        openProviderPopoverKey: null,
        pendingCleanupRange: null,
        cleanupStatus: null
      });

      await get().loadSettingsData();
      if (get().settingsOpen && get().scrollSectionRequest?.nonce === openNonce) {
        set({
          activeSection: initialSection,
          scrollSectionRequest: { section: initialSection, nonce: ++scrollRequestNonce }
        });
      }
    },

    async closeSettings() {
      const wasRecording = get().isRecordingHotkey;
      set({
        settingsOpen: false,
        scrollSectionRequest: null,
        isRecordingHotkey: false,
        recordingPreviewHotkey: null,
        recordedHotkey: null,
        hotkeyStatus: null,
        openProviderPopoverKey: null,
        pendingCleanupRange: null,
        cleanupStatus: null,
        manualSyncOverlayVisible: false
      });
      api.onSyncOverlayChange?.(false);
      if (wasRecording) {
        await api.enableHotkey?.();
      }
    },

    setActiveSection(section: string) {
      const normalized = normalizeSettingsSectionKey(section);
      if (!normalized) return;
      set({ activeSection: normalized });
    },

    clearScrollSectionRequest() {
      if (get().scrollSectionRequest !== null) {
        set({ scrollSectionRequest: null });
      }
    },

    async loadSettingsData() {
      await get().refreshLaunchAtLogin();
      await get().refreshTheme();
      await get().refreshUsageDisplaySettings();
      await get().refreshToolApprovalSettings();
      await get().refreshOpenRouterAuthStatus();
      await get().refreshChatGptStatus();
      await get().refreshOpenAiCompatProfiles();
      await get().refreshDirectByokStatus();
      await get().refreshWebSearchStatus();
      await get().refreshSyncStatus();
      await get().refreshProviderModels();
      await get().refreshAppUpdateStatus();
    },

    async refreshAppUpdateStatus() {
      try {
        const status = await api.getAppUpdateStatus?.();
        if (status) {
          set({ appUpdateStatus: status });
        }
      } catch {
        return;
      }
    },

    async checkForAppUpdates() {
      try {
        const status = await api.checkForAppUpdates?.({ prompt: false });
        if (status) {
          set({ appUpdateStatus: status });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        set({
          appUpdateStatus: {
            ...get().appUpdateStatus,
            phase: 'error',
            error: message || 'Failed to check for updates.'
          }
        });
      }
    },

    async downloadAppUpdate() {
      try {
        const result = await api.downloadAppUpdate?.();
        if (result?.state) {
          set({ appUpdateStatus: result.state });
        }
        if (result && !result.success && result.error) {
          api.notify?.(result.error, 'error');
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        api.notify?.(message || 'Failed to start update download.', 'error');
      }
    },

    async installAppUpdate() {
      try {
        const result = await api.installAppUpdate?.();
        if (result && !result.success && result.error) {
          api.notify?.(result.error, 'error');
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        api.notify?.(message || 'Failed to restart and install update.', 'error');
      }
    },

    async openAppUpdateReleases() {
      try {
        await api.openAppUpdateReleases?.();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        api.notify?.(message || 'Failed to open GitHub Releases.', 'error');
      }
    },

    async toggleHotkeyRecording() {
      if (get().isRecordingHotkey) {
        set({
          isRecordingHotkey: false,
          recordingPreviewHotkey: null
        });
        await api.enableHotkey?.();
        return;
      }

      await api.disableHotkey?.();
      set({
        isRecordingHotkey: true,
        recordingPreviewHotkey: null,
        hotkeyStatus: {
          message: 'Press your desired key combination...',
          type: 'info'
        }
      });
    },

    async handleRecordedHotkey(parsed: SettingsParsedAccelerator) {
      if (!get().isRecordingHotkey) return false;

      if (parsed.incomplete) {
        set({ recordingPreviewHotkey: parsed.hotkey || null });
        return false;
      }

      if (parsed.error) {
        set({
          isRecordingHotkey: false,
          recordingPreviewHotkey: null,
          hotkeyStatus: { message: parsed.error, type: 'error' }
        });
        await api.enableHotkey?.();
        return false;
      }

      const hotkey = typeof parsed.hotkey === 'string' ? parsed.hotkey.trim() : '';
      if (!hotkey) return false;

      const changed = hotkey !== get().savedHotkey;
      set({
        isRecordingHotkey: false,
        recordingPreviewHotkey: null,
        recordedHotkey: hotkey,
        hotkeyStatus: changed
          ? { message: 'Press "Save Hotkey" to apply this combination', type: 'success' }
          : { message: 'This is already your current hotkey', type: 'info' }
      });
      await api.enableHotkey?.();

      if (changed) {
        const result = await get().saveHotkey();
        return result.success;
      }
      return false;
    },

    async saveHotkey() {
      const recorded = get().recordedHotkey;
      if (!recorded) {
        set({ hotkeyStatus: { message: 'No hotkey recorded', type: 'error' } });
        return { success: false };
      }

      set({ hotkeyStatus: { message: 'Saving hotkey...', type: 'info' } });
      try {
        const result = await api.updateHotkey?.(recorded);
        if (result?.success) {
          const savedHotkey = result.hotkey || recorded;
          set({
            savedHotkey,
            recordedHotkey: savedHotkey,
            hotkeyStatus: null
          });
          api.onHotkeyUpdated?.(savedHotkey);
          api.notify?.(`Global hotkey changed to: ${formatHotkey(savedHotkey)}`, 'info');
          return { success: true };
        }
        set({
          hotkeyStatus: {
            message: result?.error || 'Failed to save hotkey',
            type: 'error'
          }
        });
        return { success: false };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        set({ hotkeyStatus: { message: `Error saving hotkey: ${message}`, type: 'error' } });
        return { success: false };
      }
    },

    async resetHotkey() {
      set({ hotkeyStatus: { message: 'Resetting to default...', type: 'info' } });
      try {
        const result = await api.updateHotkey?.(DEFAULT_GLOBAL_HOTKEY);
        if (result?.success) {
          const savedHotkey = result.hotkey || DEFAULT_GLOBAL_HOTKEY;
          set({
            savedHotkey,
            recordedHotkey: savedHotkey,
            hotkeyStatus: { message: 'Reset to default hotkey', type: 'success' }
          });
          api.onHotkeyUpdated?.(savedHotkey);
          api.notify?.(`Global hotkey reset to: ${formatHotkey(savedHotkey)}`, 'info');
        } else {
          set({
            hotkeyStatus: {
              message: result?.error || 'Failed to reset hotkey',
              type: 'error'
            }
          });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        set({ hotkeyStatus: { message: `Error resetting hotkey: ${message}`, type: 'error' } });
      }
    },

    async refreshLaunchAtLogin() {
      if (!api.getLaunchAtLogin) return;
      try {
        const state = await api.getLaunchAtLogin();
        set((prev) => ({
          launchAtLogin: {
            supported: Boolean(state?.supported),
            enabled: Boolean(state?.enabled),
            updating: prev.launchAtLogin.updating,
            error: null
          }
        }));
      } catch {
        set((prev) => ({
          launchAtLogin: {
            ...prev.launchAtLogin,
            error: 'Failed to read startup setting.'
          }
        }));
      }
    },

    async toggleLaunchAtLogin(desired: boolean) {
      set((prev) => ({
        launchAtLogin: { ...prev.launchAtLogin, updating: true }
      }));
      try {
        const result = await api.setLaunchAtLogin?.(Boolean(desired));
        if (!result?.success) {
          api.notify?.(result?.error || 'Failed to update startup setting.', 'error');
        } else {
          api.notify?.(
            result.enabled
              ? 'ActionSight will launch at sign-in.'
              : 'ActionSight will no longer launch at sign-in.',
            'info'
          );
        }
      } finally {
        set((prev) => ({
          launchAtLogin: { ...prev.launchAtLogin, updating: false }
        }));
        await get().refreshLaunchAtLogin();
      }
    },

    async refreshTheme() {
      let theme: AppTheme = 'light';
      try {
        if (api.getAppTheme) {
          theme = normalizeAppTheme(await api.getAppTheme());
        }
      } catch {
        theme = 'light';
      }
      set({ theme });
    },

    async changeTheme(nextThemeInput: string) {
      const nextTheme = normalizeAppTheme(nextThemeInput);
      const result = await api.setAppTheme?.(nextTheme);
      if (!result?.success) {
        api.notify?.(result?.error || 'Failed to update app theme.', 'error');
        await get().refreshTheme();
        return;
      }
      const appliedTheme = normalizeAppTheme(result.theme || nextTheme);
      set({ theme: appliedTheme });
      api.applyTheme?.(appliedTheme);
    },

    async refreshUsageDisplaySettings() {
      let settings: UsageDisplaySettings = { ...DEFAULT_USAGE_DISPLAY_SETTINGS };
      try {
        if (api.getUsageDisplaySettings) {
          const loaded = await api.getUsageDisplaySettings();
          if (loaded) {
            settings = {
              showPerMessageUsage: Boolean(loaded.showPerMessageUsage),
              showConversationUsage: Boolean(loaded.showConversationUsage)
            };
          }
        }
      } catch {
        settings = { ...DEFAULT_USAGE_DISPLAY_SETTINGS };
      }
      set({ usageDisplaySettings: settings });
    },

    async updateUsageDisplaySettings(patch: Partial<UsageDisplaySettings>) {
      const previous = get().usageDisplaySettings;
      const optimistic: UsageDisplaySettings = {
        showPerMessageUsage: patch.showPerMessageUsage !== undefined
          ? Boolean(patch.showPerMessageUsage)
          : previous.showPerMessageUsage,
        showConversationUsage: patch.showConversationUsage !== undefined
          ? Boolean(patch.showConversationUsage)
          : previous.showConversationUsage
      };
      set({ usageDisplaySettings: optimistic });
      api.applyUsageDisplaySettings?.(optimistic);
      try {
        const result = await api.setUsageDisplaySettings?.(patch);
        if (result && result.success === false) {
          throw new Error(result.error || 'Failed to save usage display setting.');
        }
        const nextSettings = result?.settings ?? optimistic;
        set({ usageDisplaySettings: nextSettings });
        api.applyUsageDisplaySettings?.(nextSettings);
      } catch (error) {
        set({ usageDisplaySettings: previous });
        api.applyUsageDisplaySettings?.(previous);
        const message = error instanceof Error ? error.message : 'Failed to save usage display setting.';
        api.notify?.(message, 'error');
      }
    },

    async refreshToolApprovalSettings() {
      let settings: ToolApprovalSettings = {
        autoApproveWrites: DEFAULT_TOOL_APPROVAL_SETTINGS.autoApproveWrites,
        blockedFilePatterns: [...DEFAULT_BLOCKED_FILE_PATTERNS]
      };
      try {
        if (api.getToolApprovalSettings) {
          const loaded = await api.getToolApprovalSettings();
          if (loaded) {
            settings = {
              autoApproveWrites: Boolean(loaded.autoApproveWrites),
              blockedFilePatterns: normalizeBlockedFilePatterns(loaded.blockedFilePatterns)
            };
          }
        }
      } catch {
        settings = {
          autoApproveWrites: DEFAULT_TOOL_APPROVAL_SETTINGS.autoApproveWrites,
          blockedFilePatterns: [...DEFAULT_BLOCKED_FILE_PATTERNS]
        };
      }
      set({ toolApprovalSettings: settings });
    },

    async updateToolApprovalSettings(patch: Partial<ToolApprovalSettings>) {
      const previous = get().toolApprovalSettings;
      const optimistic: ToolApprovalSettings = {
        autoApproveWrites: patch.autoApproveWrites !== undefined
          ? Boolean(patch.autoApproveWrites)
          : previous.autoApproveWrites,
        blockedFilePatterns: patch.blockedFilePatterns !== undefined
          ? normalizeBlockedFilePatterns(patch.blockedFilePatterns)
          : previous.blockedFilePatterns
      };
      set({ toolApprovalSettings: optimistic });
      try {
        const result = await api.setToolApprovalSettings?.(patch);
        if (result && result.success === false) {
          throw new Error(result.error || 'Failed to save tool approval settings.');
        }
        const nextSettings = result?.settings ?? optimistic;
        set({ toolApprovalSettings: nextSettings });
      } catch (error) {
        set({ toolApprovalSettings: previous });
        const message = error instanceof Error ? error.message : 'Failed to save tool approval settings.';
        api.notify?.(message, 'error');
      }
    },

    async resetBlockedFilePatterns() {
      const previous = get().toolApprovalSettings;
      const optimistic: ToolApprovalSettings = {
        ...previous,
        blockedFilePatterns: [...DEFAULT_BLOCKED_FILE_PATTERNS]
      };
      set({ toolApprovalSettings: optimistic });
      try {
        const result = await api.resetBlockedFilePatterns?.();
        if (result && result.success === false) {
          throw new Error(result.error || 'Failed to reset blocked file patterns.');
        }
        const nextSettings = result?.settings ?? optimistic;
        set({ toolApprovalSettings: nextSettings });
      } catch (error) {
        set({ toolApprovalSettings: previous });
        const message = error instanceof Error ? error.message : 'Failed to reset blocked file patterns.';
        api.notify?.(message, 'error');
      }
    },

    async refreshProviderModels() {
      try {
        const [overrides, catalogPayload] = await Promise.all([
          api.getProviderModelOverrides?.() ?? Promise.resolve({}),
          api.getProviderModelCatalog?.() ?? Promise.resolve({ source: 'not-started', modelCatalog: { providers: {}, free: [] } })
        ]);
        set({
          providerModelOverrides: overrides && typeof overrides === 'object' ? { ...overrides } : {},
          providerModelCatalogSource: catalogPayload?.source || 'not-started',
          providerModelCatalog: catalogPayload?.modelCatalog || { providers: {}, free: [] }
        });
      } catch {
        set({
          providerModelOverrides: {},
          providerModelCatalogSource: 'error',
          providerModelCatalog: { providers: {}, free: [] }
        });
      }
    },

    async setProviderOverride(providerKey: string, modelId: string | null) {
      const result = await api.setProviderModelOverride?.(providerKey, modelId);
      if (!result?.success) {
        api.notify?.(result?.error || 'Failed to save provider override.', 'error');
        return false;
      }
      set({
        providerModelOverrides: result.overrides ? { ...result.overrides } : {},
        openProviderPopoverKey: null
      });
      return true;
    },

    openProviderPopover(providerKey: string) {
      set({ openProviderPopoverKey: providerKey });
    },

    closeProviderPopover() {
      set({ openProviderPopoverKey: null });
    },

    async refreshOpenRouterAuthStatus() {
      try {
        const raw = api.getOpenRouterAuthStatus
          ? await api.getOpenRouterAuthStatus()
          : await api.getOpenRouterKeyStatus?.();
        set({
          openRouterStatus: normalizeOpenRouterStatus(raw),
          openRouterStatusError: null
        });
      } catch {
        set({ openRouterStatusError: 'Failed to check key status.' });
      }
    },

    async connectOpenRouterOAuth(source = 'settings') {
      const result = await api.startOpenRouterOAuth?.();
      if (!result?.success) {
        api.notify?.(result?.error || 'OpenRouter login failed.', 'error');
      } else {
        api.notify?.(
          source === 'onboarding'
            ? 'OpenRouter connected.'
            : 'OpenRouter connected. Premium models are now available.',
          'success'
        );
      }
      await get().refreshOpenRouterAuthStatus();
    },

    async cancelOpenRouterOAuth() {
      await api.cancelOpenRouterOAuth?.();
      await get().refreshOpenRouterAuthStatus();
    },

    async clearOpenRouterKey() {
      const result = await api.setOpenRouterApiKey?.('');
      if (result?.success) {
        await get().refreshOpenRouterAuthStatus();
      } else {
        set({ openRouterStatusError: result?.error || 'Failed to clear API key.' });
      }
    },

    async saveManualOpenRouterKey(rawKey: string, source = 'settings') {
      const key = String(rawKey || '').trim();
      if (!key) {
        api.notify?.('Please enter an OpenRouter API key.', 'error');
        return false;
      }

      const result = await api.setOpenRouterApiKey?.(key);
      if (source === 'onboarding' && result === undefined) {
        api.notify?.('OpenRouter API Key saved.', 'success');
        await get().refreshOpenRouterAuthStatus();
        return true;
      }

      if (result?.success) {
        api.notify?.(
          source === 'onboarding' ? 'OpenRouter API Key saved.' : 'OpenRouter API key saved.',
          'success'
        );
        await get().refreshOpenRouterAuthStatus();
        return true;
      }

      api.notify?.(result?.error || 'Failed to save OpenRouter API key.', 'error');
      await get().refreshOpenRouterAuthStatus();
      return false;
    },

    async refreshChatGptStatus() {
      if (!api.getChatGptStatus) return;
      try {
        const raw = await api.getChatGptStatus();
        const normalized = normalizeChatGptStatus(raw as Record<string, unknown>);
        set({
          chatGptStatus: normalized,
          chatGptStatusError: null,
          selectedChatGptAccountId: normalized.activeAccountId || normalized.pendingAccountId || ''
        });
      } catch {
        set({ chatGptStatusError: 'Failed to check ChatGPT connection.' });
      }
    },

    setSelectedChatGptAccountId(accountId: string) {
      set({ selectedChatGptAccountId: accountId });
    },

    async connectChatGpt(options = {}) {
      const { newAccount = false, source = 'settings' } = options;
      try {
        const accountId = source === 'settings'
          ? (get().selectedChatGptAccountId || undefined)
          : undefined;
        const result = source === 'settings'
          ? await api.startChatGptAuth?.({ accountId, newAccount })
          : await api.startChatGptAuth?.();

        if (!result?.success) {
          if (result?.code !== 'AUTH_CANCELLED') {
            api.notify?.(result?.error || 'ChatGPT sign-in failed.', 'error');
          }
        } else if (source === 'settings' && !result.status?.hasPlanUse) {
          api.notify?.('Signed in. Reconnect to enable ChatGPT plan usage.', 'info');
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to start ChatGPT authorization.';
        api.notify?.(message || 'Failed to start ChatGPT authorization.', 'error');
      }
    },

    async cancelChatGptAuth() {
      try {
        await api.cancelChatGptAuth?.();
      } catch {
        // Ignore cancellation errors if auth already settled.
      }
    },

    async disconnectChatGpt() {
      try {
        const result = await api.disconnectChatGpt?.();
        if (!result?.success) {
          throw new Error(result?.error || 'Failed to disconnect ChatGPT.');
        }
        const statusError = typeof result.status?.error === 'string' ? result.status.error : null;
        api.notify?.(statusError || 'ChatGPT disconnected.', 'info');
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to disconnect ChatGPT.';
        api.notify?.(message || 'Failed to disconnect ChatGPT.', 'error');
      }
    },

    async openChatGptUsageSettings() {
      await api.openExternalUrl?.('https://chatgpt.com/#settings');
    },

    async refreshOpenAiCompatProfiles() {
      if (!api.getOpenAiCompatProfiles) return;
      try {
        const profiles = await api.getOpenAiCompatProfiles();
        set({
          openAiCompatProfiles: Array.isArray(profiles) ? profiles : [],
          openAiCompatError: null
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to load endpoint profiles.';
        set({ openAiCompatError: message });
      }
    },

    async saveOpenAiCompatProfile(input) {
      if (!api.saveOpenAiCompatProfile) return false;
      set({ openAiCompatSaving: true, openAiCompatError: null });
      try {
        const result = await api.saveOpenAiCompatProfile(input);
        if (result?.success) {
          set({
            openAiCompatSaving: false,
            openAiCompatProfiles: Array.isArray(result.profiles) ? result.profiles : get().openAiCompatProfiles,
            openAiCompatError: null
          });
          api.notify?.(`Saved endpoint "${result.profile?.name || input.name || 'Endpoint'}".`, 'success');
          return true;
        }
        const message = result?.error || 'Failed to save endpoint profile.';
        set({ openAiCompatSaving: false, openAiCompatError: message });
        api.notify?.(message, 'error');
        return false;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to save endpoint profile.';
        set({ openAiCompatSaving: false, openAiCompatError: message });
        api.notify?.(message, 'error');
        return false;
      }
    },

    async deleteOpenAiCompatProfile(profileId) {
      if (!api.deleteOpenAiCompatProfile) return false;
      set({ openAiCompatError: null });
      try {
        const result = await api.deleteOpenAiCompatProfile(profileId);
        if (result?.success) {
          set({
            openAiCompatProfiles: Array.isArray(result.profiles)
              ? result.profiles
              : get().openAiCompatProfiles.filter((entry) => entry.id !== profileId)
          });
          api.notify?.('Endpoint removed.', 'info');
          return true;
        }
        const message = result?.error || 'Failed to delete endpoint profile.';
        set({ openAiCompatError: message });
        return false;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to delete endpoint profile.';
        set({ openAiCompatError: message });
        return false;
      }
    },

    async testOpenAiCompatConnection(input) {
      if (!api.testOpenAiCompatConnection) return null;
      set({ openAiCompatTesting: true, openAiCompatError: null, openAiCompatTestResult: null });
      try {
        const result = await api.testOpenAiCompatConnection(input);
        set({
          openAiCompatTesting: false,
          openAiCompatTestResult: result,
          openAiCompatError: result.ok ? null : (result.error || 'Connection test failed.')
        });
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Connection test failed.';
        const failedResult: OpenAiCompatTestResult = {
          ok: false,
          modelCount: 0,
          models: [],
          latencyMs: 0,
          error: message
        };
        set({
          openAiCompatTesting: false,
          openAiCompatTestResult: failedResult,
          openAiCompatError: message
        });
        return failedResult;
      }
    },

    clearOpenAiCompatFeedback() {
      set({ openAiCompatTestResult: null, openAiCompatError: null });
    },

    async refreshDirectByokStatus() {
      if (!api.getDirectByokStatus) return;
      try {
        const status = await api.getDirectByokStatus();
        set({
          directByokStatus: status && typeof status === 'object' ? status : { ...EMPTY_DIRECT_BYOK_STATUS },
          directByokError: null
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to load direct provider status.';
        set({ directByokError: message });
      }
    },

    async saveDirectByokKey(providerId, apiKey) {
      if (!api.saveDirectByokKey) return false;
      set({ directByokSaving: true, directByokError: null });
      try {
        const result = await api.saveDirectByokKey(providerId, apiKey);
        if (result?.success) {
          set({
            directByokSaving: false,
            directByokStatus: result.status ?? get().directByokStatus,
            directByokError: null
          });
          api.notify?.(`Saved ${providerId} API key.`, 'success');
          return true;
        }
        const message = result?.error || 'Failed to save API key.';
        set({ directByokSaving: false, directByokError: message });
        api.notify?.(message, 'error');
        return false;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to save API key.';
        set({ directByokSaving: false, directByokError: message });
        api.notify?.(message, 'error');
        return false;
      }
    },

    async clearDirectByokKey(providerId) {
      if (!api.clearDirectByokKey) return false;
      set({ directByokError: null });
      try {
        const result = await api.clearDirectByokKey(providerId);
        if (result?.success) {
          set({
            directByokStatus: result.status ?? get().directByokStatus,
            directByokError: null
          });
          api.notify?.(`${providerId} API key removed.`, 'info');
          return true;
        }
        const message = result?.error || 'Failed to clear API key.';
        set({ directByokError: message });
        return false;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to clear API key.';
        set({ directByokError: message });
        return false;
      }
    },

    async testDirectByokConnection(providerId, apiKey) {
      if (!api.testDirectByokConnection) return null;
      set({ directByokTesting: true, directByokError: null, directByokTestResult: null });
      try {
        const result = await api.testDirectByokConnection(providerId, apiKey);
        set({
          directByokTesting: false,
          directByokTestResult: result,
          directByokError: result.ok ? null : (result.error || 'Connection test failed.')
        });
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Connection test failed.';
        const failedResult: DirectByokTestResult = {
          ok: false,
          modelCount: 0,
          models: [],
          latencyMs: 0,
          error: message
        };
        set({
          directByokTesting: false,
          directByokTestResult: failedResult,
          directByokError: message
        });
        return failedResult;
      }
    },

    clearDirectByokFeedback() {
      set({ directByokTestResult: null, directByokError: null });
    },

    async refreshWebSearchStatus() {
      if (!api.getWebSearchStatus) return;
      try {
        const status = await api.getWebSearchStatus();
        set({
          webSearchStatus: status && typeof status === 'object' ? status : createEmptyWebSearchStatus()
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to load web search status.';
        set({ webSearchError: message });
      }
    },

    async setWebSearchMode(mode) {
      if (!api.setWebSearchMode) return false;
      set({ webSearchSaving: true, webSearchError: null, webSearchStatusMessage: null });
      try {
        const result = await api.setWebSearchMode(mode);
        if (result?.success) {
          set({
            webSearchSaving: false,
            webSearchStatus: result.status ?? get().webSearchStatus,
            webSearchError: null,
            webSearchStatusMessage: 'Search provider updated.'
          });
          return true;
        }
        set({
          webSearchSaving: false,
          webSearchError: result?.error || 'Failed to update search provider.'
        });
        return false;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to update search provider.';
        set({ webSearchSaving: false, webSearchError: message });
        return false;
      }
    },

    async saveWebSearchProviderConfig(providerId, config) {
      if (!api.saveWebSearchProviderConfig) return false;
      set({ webSearchSaving: true, webSearchError: null, webSearchStatusMessage: null, webSearchTestResult: null });
      try {
        const result = await api.saveWebSearchProviderConfig(providerId, config);
        if (result?.success) {
          set({
            webSearchSaving: false,
            webSearchStatus: result.status ?? get().webSearchStatus,
            webSearchError: null,
            webSearchStatusMessage: 'Configuration saved.'
          });
          return true;
        }
        set({
          webSearchSaving: false,
          webSearchError: result?.error || 'Failed to save configuration.'
        });
        return false;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to save configuration.';
        set({ webSearchSaving: false, webSearchError: message });
        return false;
      }
    },

    async clearWebSearchProviderConfig(providerId) {
      if (!api.clearWebSearchProviderConfig) return false;
      set({ webSearchError: null, webSearchStatusMessage: null, webSearchTestResult: null });
      try {
        const result = await api.clearWebSearchProviderConfig(providerId);
        if (result?.success) {
          set({
            webSearchStatus: result.status ?? get().webSearchStatus,
            webSearchStatusMessage: 'Configuration cleared.'
          });
          return true;
        }
        set({ webSearchError: result?.error || 'Failed to clear configuration.' });
        return false;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to clear configuration.';
        set({ webSearchError: message });
        return false;
      }
    },

    async testWebSearchProvider(providerId, overrideConfig, query) {
      if (!api.testWebSearchProvider) return null;
      set({ webSearchTesting: true, webSearchError: null, webSearchStatusMessage: null, webSearchTestResult: null });
      try {
        const result = await api.testWebSearchProvider(providerId, overrideConfig, query);
        set({
          webSearchTesting: false,
          webSearchTestResult: result,
          webSearchError: result.ok ? null : (result.error || 'Search test failed.')
        });
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Search test failed.';
        const failedResult: WebSearchTestResult = {
          ok: false,
          providerId,
          providerLabel: providerId,
          resultCount: 0,
          results: [],
          latencyMs: 0,
          error: message
        };
        set({
          webSearchTesting: false,
          webSearchTestResult: failedResult,
          webSearchError: message
        });
        return failedResult;
      }
    },

    clearWebSearchFeedback() {
      set({ webSearchTestResult: null, webSearchError: null, webSearchStatusMessage: null });
    },

    async refreshSyncStatus() {
      if (!api.getSyncStatus) return;
      try {
        const raw = await api.getSyncStatus();
        set({ syncStatus: normalizeSyncStatus(raw as Record<string, unknown>) });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to load sync status.';
        set({
          syncStatus: normalizeSyncStatus({
            configured: false,
            connected: false,
            syncEnabled: false,
            syncing: false,
            lastError: message
          })
        });
      }
    },

    async connectGoogleSync(source = 'settings') {
      set({ syncActionInProgress: true });
      try {
        const result = await api.connectGoogleSync?.();
        if (!result?.success) {
          api.notify?.(
            result?.error || (source === 'onboarding' ? 'Google Sync connection failed.' : 'Failed to connect Google Drive sync.'),
            'error'
          );
        } else {
          api.notify?.(
            source === 'onboarding' ? 'Google Drive Sync connected.' : 'Google Drive sync connected.',
            'success'
          );
        }
      } finally {
        set({ syncActionInProgress: false });
        await get().refreshSyncStatus();
      }
    },

    async disconnectGoogleSync() {
      set({ syncActionInProgress: true });
      try {
        const result = await api.disconnectGoogleSync?.();
        if (!result?.success) {
          api.notify?.(result?.error || 'Failed to disconnect Google Drive sync.', 'error');
        } else {
          api.notify?.('Google Drive sync disconnected.', 'info');
        }
      } finally {
        set({ syncActionInProgress: false });
        await get().refreshSyncStatus();
      }
    },

    async runGoogleSyncNow() {
      set({ syncActionInProgress: true, manualSyncOverlayVisible: true });
      api.onSyncOverlayChange?.(true);
      try {
        const result = await api.runSyncNow?.();
        if (!result?.success) {
          api.notify?.(result?.error || 'Sync failed.', 'error');
        } else {
          api.notify?.('Cloud sync completed.', 'success');
        }
      } finally {
        set({ syncActionInProgress: false, manualSyncOverlayVisible: false });
        api.onSyncOverlayChange?.(false);
        await get().refreshSyncStatus();
      }
    },

    async loadSupportUrl() {
      if (!api.getSupportUrl) return;
      try {
        const url = await api.getSupportUrl();
        set({ supportUrl: typeof url === 'string' ? url : '' });
      } catch {
        set({ supportUrl: '' });
      }
    },

    async openProjectSupport() {
      if (!api.openProjectSupport) return;
      try {
        const result = await api.openProjectSupport();
        if (!result?.success) {
          api.notify?.(result?.error || 'Unable to open the project support page.', 'error');
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unable to open the project support page.';
        api.notify?.(message || 'Unable to open the project support page.', 'error');
      }
    },

    setCleanupPreset(preset: string) {
      set({
        cleanupPreset: preset,
        pendingCleanupRange: null,
        cleanupStatus: null
      });
    },

    setCleanupDates(patch) {
      set((state) => ({
        cleanupFromDate: patch.fromDate !== undefined ? patch.fromDate : state.cleanupFromDate,
        cleanupToDate: patch.toDate !== undefined ? patch.toDate : state.cleanupToDate,
        pendingCleanupRange: null,
        cleanupStatus: null
      }));
    },

    async previewHistoryCleanup() {
      const { cleanupPreset, cleanupFromDate, cleanupToDate } = get();
      const rangeResult = buildHistoryCleanupRange(
        cleanupPreset,
        cleanupFromDate,
        cleanupToDate,
        api.now ? api.now() : Date.now()
      );
      if (!rangeResult.success || !rangeResult.range) {
        set({
          pendingCleanupRange: null,
          cleanupStatus: {
            message: rangeResult.error || 'Invalid cleanup range.',
            type: 'error'
          }
        });
        return;
      }

      try {
        const preview = await api.previewDeleteInteractionsByPeriod?.({
          dateFrom: rangeResult.range.dateFrom,
          dateTo: rangeResult.range.dateTo
        });
        if (!preview?.success) {
          set({
            pendingCleanupRange: null,
            cleanupStatus: {
              message: preview?.error || 'Failed to preview cleanup scope.',
              type: 'error'
            }
          });
          return;
        }

        const conversationCount = Number(preview.conversationCount || 0);
        if (conversationCount <= 0) {
          set({
            pendingCleanupRange: null,
            cleanupStatus: {
              message: `No chats matched "${rangeResult.range.label}".`,
              type: 'info'
            }
          });
          return;
        }

        set({
          pendingCleanupRange: {
            ...rangeResult.range,
            conversationCount
          },
          cleanupStatus: {
            message: `Found ${conversationCount} chat${conversationCount === 1 ? '' : 's'} matching "${rangeResult.range.label}". Click "Delete Chats" to confirm.`,
            type: 'info'
          }
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        set({
          pendingCleanupRange: null,
          cleanupStatus: {
            message: `Cleanup preview failed: ${message}`,
            type: 'error'
          }
        });
      }
    },

    cancelHistoryCleanup() {
      set({
        pendingCleanupRange: null,
        cleanupStatus: null
      });
    },

    async confirmHistoryCleanup() {
      const pending = get().pendingCleanupRange;
      if (!pending) {
        set({ pendingCleanupRange: null, cleanupStatus: null });
        return;
      }

      try {
        const result = await api.deleteInteractionsByPeriod?.({
          dateFrom: pending.dateFrom,
          dateTo: pending.dateTo
        });
        if (!result?.success) {
          set({
            cleanupStatus: {
              message: result?.error || 'Failed to delete chats by time period.',
              type: 'error'
            }
          });
          return;
        }

        const deletedConversations = Number(result.deletedConversationCount || 0);
        const deletedInteractions = Number(result.deletedInteractionCount || 0);
        set({
          pendingCleanupRange: null,
          cleanupStatus: {
            message: `Deleted ${deletedConversations} chat${deletedConversations === 1 ? '' : 's'} and ${deletedInteractions} message${deletedInteractions === 1 ? '' : 's'}.`,
            type: 'success'
          }
        });
        api.onHistoryBulkDeleted?.(
          Array.isArray(result.deletedConversationIds) ? result.deletedConversationIds : undefined
        );
        api.notify?.('History cleanup completed.', 'success');
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        set({
          cleanupStatus: {
            message: `History cleanup failed: ${message}`,
            type: 'error'
          }
        });
      }
    },

    async openOnboarding(hotkey = null) {
      get().initializeSubscriptions();
      let resolvedHotkey = hotkey;
      if (!resolvedHotkey && api.getHotkey) {
        resolvedHotkey = await api.getHotkey().catch(() => null);
      }

      set({
        onboardingOpen: true,
        onboardingStep: 0,
        onboardingTourActive: false,
        onboardingHotkey: resolvedHotkey || 'Control+Space'
      });

      await Promise.all([
        get().refreshOpenRouterAuthStatus(),
        get().refreshChatGptStatus(),
        get().refreshOpenAiCompatProfiles(),
        get().refreshDirectByokStatus(),
        get().refreshWebSearchStatus(),
        get().loadSupportUrl()
      ]);
    },

    async closeOnboarding() {
      const shouldPersistSeen = get().dontShowOnboardingAgain;
      if (shouldPersistSeen) {
        await api.setOnboardingSeen?.(true);
      }
      set({
        onboardingOpen: false,
        onboardingTourActive: false
      });
      await api.checkAccessibilityPermission?.();
    },

    setOnboardingStep(index: number) {
      const clamped = Math.max(0, Math.min(4, index));
      set({ onboardingStep: clamped });
      if (clamped === 0) {
        void get().refreshOpenRouterAuthStatus();
        void get().refreshChatGptStatus();
        void get().refreshOpenAiCompatProfiles();
        void get().refreshDirectByokStatus();
      } else if (clamped === 1) {
        void get().refreshWebSearchStatus();
      } else if (clamped === 2) {
        void get().refreshSyncStatus();
      }
    },

    setDontShowOnboardingAgain(checked: boolean) {
      set({ dontShowOnboardingAgain: Boolean(checked) });
    },

    startOnboardingTour() {
      set({ onboardingTourActive: true });
      api.onStartGuidedTour?.(() => {
        set({ onboardingTourActive: false, onboardingStep: 4 });
      });
    }
  }));
}
