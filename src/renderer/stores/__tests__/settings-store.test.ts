import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHistoryCleanupRange,
  createSettingsStore,
  formatProviderModelMeta,
  formatSyncDetails,
  getOverrideModelLabel,
  type SettingsApi
} from '../settings-store';

/**
 * Create a controllable in-memory fake for the SettingsApi seam.
 * @param {object} [initial] - Optional initial fixture state.
 * @returns {object}
 */
function createFakeSettingsApi(initial?: {
  hotkey?: string;
  theme?: 'light' | 'dark';
  launchAtLogin?: { supported: boolean; enabled: boolean };
  previewCount?: number;
  supportUrl?: string;
}) {
  let hotkey = initial?.hotkey ?? 'Control+Space';
  let theme: 'light' | 'dark' = initial?.theme ?? 'light';
  let launchAtLogin = initial?.launchAtLogin ?? { supported: true, enabled: false };
  const overrides: Record<string, string> = {};
  let syncConnected = false;
  let onboardingSeen = false;
  let accessibilityChecks = 0;
  let tourCompleteCb: (() => void) | null = null;
  const appliedThemes: string[] = [];
  const notifications: Array<{ message: string; type?: string }> = [];
  const overlayEvents: boolean[] = [];
  let bulkDeletedCount = 0;
  const bulkDeletedIdsCalls: Array<string[] | undefined> = [];
  let chatGptStatusCb: ((status?: Record<string, unknown>) => void) | null = null;

  const api: SettingsApi = {
    async getHotkey() {
      return hotkey;
    },
    async updateHotkey(next) {
      hotkey = next;
      return { success: true, hotkey: next };
    },
    async disableHotkey() {},
    async enableHotkey() {},
    async getLaunchAtLogin() {
      return { ...launchAtLogin };
    },
    async setLaunchAtLogin(enabled) {
      launchAtLogin = { ...launchAtLogin, enabled };
      return { success: true, enabled };
    },
    async getAppTheme() {
      return theme;
    },
    async setAppTheme(next) {
      theme = next;
      return { success: true, theme: next };
    },
    applyTheme(next) {
      appliedThemes.push(next);
    },
    async getOpenRouterAuthStatus() {
      return { encryptionAvailable: true, authInProgress: false, hasKey: false };
    },
    async setOpenRouterApiKey() {
      return { success: true };
    },
    async getChatGptStatus() {
      return {
        connected: true,
        hasPlanUse: true,
        email: 'user@example.com',
        activeAccountId: 'acct-1',
        accounts: [{ id: 'acct-1', label: 'user@example.com' }]
      };
    },
    onChatGptStatusChanged(cb) {
      chatGptStatusCb = cb;
    },
    async getSyncStatus() {
      return {
        configured: true,
        connected: syncConnected,
        syncEnabled: syncConnected,
        syncing: false
      };
    },
    async connectGoogleSync() {
      syncConnected = true;
      return { success: true };
    },
    async runSyncNow() {
      return { success: true };
    },
    async getProviderModelOverrides() {
      return { ...overrides };
    },
    async setProviderModelOverride(providerKey, modelId) {
      if (modelId) {
        overrides[providerKey] = modelId;
      } else {
        delete overrides[providerKey];
      }
      return { success: true, overrides: { ...overrides } };
    },
    async getProviderModelCatalog() {
      return {
        source: 'api',
        modelCatalog: {
          free: [{ id: 'openrouter/free', name: 'Free Router', created: 1735689600 }],
          providers: {
            openai: [{ id: 'openai/gpt-5', name: 'GPT-5', created: 1735689600 }]
          }
        }
      };
    },
    async getSupportUrl() {
      return initial?.supportUrl ?? 'https://buymeacoffee.com/actionsight';
    },
    async previewDeleteInteractionsByPeriod() {
      return { success: true, conversationCount: initial?.previewCount ?? 4 };
    },
    async deleteInteractionsByPeriod() {
      return {
        success: true,
        deletedConversationCount: 4,
        deletedInteractionCount: 12,
        deletedConversationIds: ['conv-1', 'conv-2', 'conv-3', 'conv-4']
      };
    },
    async setOnboardingSeen(seen) {
      onboardingSeen = seen;
    },
    async checkAccessibilityPermission() {
      accessibilityChecks += 1;
    },
    onStartGuidedTour(onComplete) {
      tourCompleteCb = onComplete;
    },
    onSyncOverlayChange(visible) {
      overlayEvents.push(visible);
    },
    onHistoryBulkDeleted(deletedConversationIds) {
      bulkDeletedCount += 1;
      bulkDeletedIdsCalls.push(deletedConversationIds);
    },
    notify(message, type) {
      notifications.push({ message, type });
    },
    now: () => Date.UTC(2026, 11, 2, 12, 0, 0)
  };

  return {
    api,
    appliedThemes,
    notifications,
    overlayEvents,
    getBulkDeletedCount: () => bulkDeletedCount,
    getBulkDeletedIdsCalls: () => bulkDeletedIdsCalls,
    getOnboardingSeen: () => onboardingSeen,
    getAccessibilityChecks: () => accessibilityChecks,
    completeTour: () => tourCompleteCb?.(),
    emitChatGptStatus: (status: Record<string, unknown>) => chatGptStatusCb?.(status)
  };
}

describe('SettingsStore', () => {
  it('loads all sections on openSettings, updates theme/overrides, and records hotkeys', async () => {
    const fake = createFakeSettingsApi();
    const store = createSettingsStore(fake.api);

    await store.getState().openSettings({ section: 'provider-models' });
    assert.equal(store.getState().settingsOpen, true);
    assert.equal(store.getState().activeSection, 'provider-models');
    assert.equal(store.getState().chatGptStatus.connected, true);
    assert.equal(store.getState().providerModelCatalogSource, 'api');
    assert.equal(
      getOverrideModelLabel(store.getState().providerModelCatalog, 'openai', 'openai/gpt-5'),
      'GPT-5'
    );
    assert.equal(formatProviderModelMeta({ id: 'openai/gpt-5', created: 1735689600 }), '2025-01-01');

    await store.getState().changeTheme('dark');
    assert.equal(store.getState().theme, 'dark');
    assert.deepEqual(fake.appliedThemes, ['dark']);

    const overrideOk = await store.getState().setProviderOverride('openai', 'openai/gpt-5');
    assert.equal(overrideOk, true);
    assert.equal(store.getState().providerModelOverrides.openai, 'openai/gpt-5');

    await store.getState().toggleHotkeyRecording();
    const saved = await store.getState().handleRecordedHotkey({ hotkey: 'Control+Alt+K' });
    assert.equal(saved, true);
    assert.equal(store.getState().savedHotkey, 'Control+Alt+K');
  });

  it('validates history cleanup ranges, previews, confirms deletion, and toggles sync overlay', async () => {
    const fake = createFakeSettingsApi({ previewCount: 4 });
    const store = createSettingsStore(fake.api);
    const nowMs = Date.UTC(2026, 11, 2, 12, 0, 0);

    assert.equal(store.getState().cleanupPreset, 'older-30d');

    for (const days of [30, 90, 180]) {
      const olderRange = buildHistoryCleanupRange(`older-${days}d`, '', '', nowMs);
      assert.equal(olderRange.success, true);
      assert.equal(olderRange.range?.dateFrom, null);
      assert.equal(
        olderRange.range?.dateTo,
        new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString()
      );
      assert.equal(olderRange.range?.label, `Older than ${days} days`);
    }

    for (const days of [7, 30, 90]) {
      const lastRange = buildHistoryCleanupRange(`${days}d`, '', '', nowMs);
      assert.equal(lastRange.success, true);
      assert.equal(
        lastRange.range?.dateFrom,
        new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString()
      );
      assert.equal(lastRange.range?.dateTo, new Date(nowMs).toISOString());
      assert.equal(lastRange.range?.label, `Last ${days} days`);
    }

    assert.equal(buildHistoryCleanupRange('invalid-preset', '', '', nowMs).success, false);

    const invalidCustom = buildHistoryCleanupRange('custom', '2026-12-10', '2026-12-01');
    assert.equal(invalidCustom.success, false);

    store.getState().setCleanupPreset('older-90d');
    await store.getState().previewHistoryCleanup();
    assert.equal(store.getState().pendingCleanupRange?.conversationCount, 4);

    store.getState().setCleanupDates({ fromDate: '2026-01-01' });
    assert.equal(store.getState().pendingCleanupRange, null);
    assert.equal(store.getState().cleanupStatus, null);

    store.getState().setCleanupPreset('30d');
    await store.getState().previewHistoryCleanup();
    assert.equal(store.getState().pendingCleanupRange?.conversationCount, 4);

    await store.getState().confirmHistoryCleanup();
    assert.equal(store.getState().pendingCleanupRange, null);
    assert.equal(store.getState().cleanupStatus?.type, 'success');
    assert.equal(fake.getBulkDeletedCount(), 1);
    assert.deepEqual(fake.getBulkDeletedIdsCalls(), [['conv-1', 'conv-2', 'conv-3', 'conv-4']]);

    await store.getState().connectGoogleSync();
    await store.getState().runGoogleSyncNow();
    assert.deepEqual(fake.overlayEvents, [true, false]);
    assert.ok(formatSyncDetails(store.getState().syncStatus).includes('Connected: Yes'));
  });

  it('shares onboarding step navigation, guided tour completion, and support URL', async () => {
    const fake = createFakeSettingsApi({ supportUrl: 'https://buymeacoffee.com/test' });
    const store = createSettingsStore(fake.api);

    await store.getState().openOnboarding('Control+Space');
    assert.equal(store.getState().onboardingOpen, true);
    assert.equal(store.getState().onboardingStep, 0);
    assert.equal(store.getState().supportUrl, 'https://buymeacoffee.com/test');

    store.getState().setOnboardingStep(3);
    store.getState().startOnboardingTour();
    assert.equal(store.getState().onboardingTourActive, true);
    fake.completeTour();
    assert.equal(store.getState().onboardingTourActive, false);
    assert.equal(store.getState().onboardingStep, 4);

    store.getState().setDontShowOnboardingAgain(true);
    await store.getState().closeOnboarding();
    assert.equal(store.getState().onboardingOpen, false);
    assert.equal(fake.getOnboardingSeen(), true);
    assert.equal(fake.getAccessibilityChecks(), 1);
  });

  it('manages web search mode, provider config, and test search feedback', async () => {
    const fake = createFakeSettingsApi();
    let currentStatus = {
      activeMode: 'default' as const,
      providers: {
        duckduckgo: { updatedAt: null },
        tavily: { hasKey: false, updatedAt: null },
        brave: { hasKey: false, updatedAt: null },
        exa: { hasKey: false, updatedAt: null },
        searxng: { baseUrl: null, updatedAt: null }
      }
    };
    fake.api.getWebSearchStatus = async () => currentStatus;
    fake.api.setWebSearchMode = async (mode) => {
      currentStatus = { ...currentStatus, activeMode: mode as typeof currentStatus.activeMode };
      return { success: true, status: currentStatus };
    };
    fake.api.saveWebSearchProviderConfig = async (providerId, config) => {
      currentStatus = {
        ...currentStatus,
        providers: {
          ...currentStatus.providers,
          [providerId]: providerId === 'searxng'
            ? { baseUrl: config.baseUrl ?? null, updatedAt: '2026-12-21T00:00:00.000Z' }
            : { hasKey: true, updatedAt: '2026-12-21T00:00:00.000Z' }
        }
      };
      return { success: true, status: currentStatus };
    };
    fake.api.testWebSearchProvider = async (providerId) => ({
      ok: true,
      providerId,
      providerLabel: 'Brave Search',
      resultCount: 2,
      results: [{ title: 'Result 1', url: 'https://example.com', snippet: 'Snippet' }],
      latencyMs: 42
    });

    const store = createSettingsStore(fake.api);
    await store.getState().refreshWebSearchStatus();
    assert.equal(store.getState().webSearchStatus.activeMode, 'default');

    const modeOk = await store.getState().setWebSearchMode('brave');
    assert.equal(modeOk, true);
    assert.equal(store.getState().webSearchStatus.activeMode, 'brave');

    const savedOk = await store.getState().saveWebSearchProviderConfig('brave', { apiKey: 'BSA-123' });
    assert.equal(savedOk, true);
    assert.equal(store.getState().webSearchStatus.providers.brave.hasKey, true);

    const testResult = await store.getState().testWebSearchProvider('brave');
    assert.equal(testResult?.ok, true);
    assert.equal(store.getState().webSearchTestResult?.resultCount, 2);
  });

  it('toggles per-message and conversation usage display settings independently', async () => {
    const fake = createFakeSettingsApi();
    let persisted = { showPerMessageUsage: true, showConversationUsage: true };
    const applied: Array<{ showPerMessageUsage: boolean; showConversationUsage: boolean }> = [];
    fake.api.getUsageDisplaySettings = async () => ({ ...persisted });
    fake.api.setUsageDisplaySettings = async (patch) => {
      persisted = { ...persisted, ...patch };
      return { success: true, settings: { ...persisted } };
    };
    fake.api.applyUsageDisplaySettings = (settings) => applied.push(settings);

    const store = createSettingsStore(fake.api);
    await store.getState().refreshUsageDisplaySettings();
    assert.deepEqual(store.getState().usageDisplaySettings, {
      showPerMessageUsage: true,
      showConversationUsage: true
    });

    await store.getState().updateUsageDisplaySettings({ showPerMessageUsage: false });
    assert.deepEqual(store.getState().usageDisplaySettings, {
      showPerMessageUsage: false,
      showConversationUsage: true
    });

    await store.getState().updateUsageDisplaySettings({ showConversationUsage: false });
    assert.deepEqual(store.getState().usageDisplaySettings, {
      showPerMessageUsage: false,
      showConversationUsage: false
    });
    assert.ok(applied.length >= 2);
  });

  it('tracks app update status and runs check, download, and install actions', async () => {
    const fake = createFakeSettingsApi();
    const statusListener: {
      fn: ((status: {
        phase: 'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'downloaded' | 'error';
        currentVersion: string;
        latestVersion: string | null;
        releaseTag: string | null;
        releaseName: string | null;
        releaseNotes: string | null;
        releaseUrl: string;
        publishedAt: string | null;
        canAutoUpdate: boolean;
        autoUpdateDisabledReason: string | null;
        lastCheckedAt: string | null;
        error: string | null;
      }) => void) | null;
    } = { fn: null };
    let installCalled = 0;

    const availableState = {
      phase: 'available' as const,
      currentVersion: '1.3.17',
      latestVersion: '1.3.18',
      releaseTag: 'v1.3.18',
      releaseName: 'ActionSight v1.3.18',
      releaseNotes: 'Fixes and improvements',
      releaseUrl: 'https://github.com/vkupershtein/action-sight/releases/tag/v1.3.18',
      publishedAt: '2026-12-28T12:00:00Z',
      canAutoUpdate: true,
      autoUpdateDisabledReason: null,
      lastCheckedAt: '2026-12-28T12:05:00Z',
      error: null
    };

    fake.api.getAppUpdateStatus = async () => availableState;
    fake.api.checkForAppUpdates = async () => availableState;
    fake.api.downloadAppUpdate = async () => ({
      success: true,
      state: { ...availableState, phase: 'downloading' }
    });
    fake.api.installAppUpdate = async () => {
      installCalled += 1;
      return { success: true };
    };
    fake.api.onAppUpdateStatusChanged = (cb) => {
      statusListener.fn = cb;
    };

    const store = createSettingsStore(fake.api);
    store.getState().initializeSubscriptions();

    await store.getState().checkForAppUpdates();
    assert.equal(store.getState().appUpdateStatus.phase, 'available');
    assert.equal(store.getState().appUpdateStatus.latestVersion, '1.3.18');

    await store.getState().downloadAppUpdate();
    assert.equal(store.getState().appUpdateStatus.phase, 'downloading');

    statusListener.fn?.({ ...availableState, phase: 'downloaded' });
    assert.equal(store.getState().appUpdateStatus.phase, 'downloaded');

    await store.getState().installAppUpdate();
    assert.equal(installCalled, 1);
  });

  it('manages local tool approval settings and resets blocked file patterns', async () => {
    const fake = createFakeSettingsApi();
    let persisted = {
      autoApproveWrites: false,
      blockedFilePatterns: ['.env', '*.pem']
    };
    fake.api.getToolApprovalSettings = async () => ({
      autoApproveWrites: persisted.autoApproveWrites,
      blockedFilePatterns: [...persisted.blockedFilePatterns]
    });
    fake.api.setToolApprovalSettings = async (patch) => {
      persisted = {
        autoApproveWrites: patch.autoApproveWrites ?? persisted.autoApproveWrites,
        blockedFilePatterns: patch.blockedFilePatterns ?? persisted.blockedFilePatterns
      };
      return { success: true, settings: { ...persisted, blockedFilePatterns: [...persisted.blockedFilePatterns] } };
    };
    fake.api.resetBlockedFilePatterns = async () => {
      persisted = { ...persisted, blockedFilePatterns: ['.env', '.env.*', '*.pem'] };
      return { success: true, settings: { ...persisted, blockedFilePatterns: [...persisted.blockedFilePatterns] } };
    };

    const store = createSettingsStore(fake.api);
    await store.getState().refreshToolApprovalSettings();
    assert.equal(store.getState().toolApprovalSettings.autoApproveWrites, false);
    assert.deepEqual(store.getState().toolApprovalSettings.blockedFilePatterns, ['.env', '*.pem']);

    await store.getState().updateToolApprovalSettings({ autoApproveWrites: true });
    assert.equal(store.getState().toolApprovalSettings.autoApproveWrites, true);

    await store.getState().resetBlockedFilePatterns();
    assert.deepEqual(store.getState().toolApprovalSettings.blockedFilePatterns, ['.env', '.env.*', '*.pem']);
  });
});
