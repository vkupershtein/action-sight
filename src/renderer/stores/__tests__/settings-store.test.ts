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
    async getSupportCheckoutUrl() {
      return initial?.supportUrl ?? 'https://buy.polar.sh/actionsight';
    },
    async previewDeleteInteractionsByPeriod() {
      return { success: true, conversationCount: initial?.previewCount ?? 4 };
    },
    async deleteInteractionsByPeriod() {
      return { success: true, deletedConversationCount: 4, deletedInteractionCount: 12 };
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
    onHistoryBulkDeleted() {
      bulkDeletedCount += 1;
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

    const invalidCustom = buildHistoryCleanupRange('custom', '2026-12-10', '2026-12-01');
    assert.equal(invalidCustom.success, false);

    store.getState().setCleanupPreset('30d');
    await store.getState().previewHistoryCleanup();
    assert.equal(store.getState().pendingCleanupRange?.conversationCount, 4);

    await store.getState().confirmHistoryCleanup();
    assert.equal(store.getState().pendingCleanupRange, null);
    assert.equal(store.getState().cleanupStatus?.type, 'success');
    assert.equal(fake.getBulkDeletedCount(), 1);

    await store.getState().connectGoogleSync();
    await store.getState().runGoogleSyncNow();
    assert.deepEqual(fake.overlayEvents, [true, false]);
    assert.ok(formatSyncDetails(store.getState().syncStatus).includes('Connected: Yes'));
  });

  it('shares onboarding step navigation, guided tour completion, and checkout URL', async () => {
    const fake = createFakeSettingsApi({ supportUrl: 'https://buy.polar.sh/test' });
    const store = createSettingsStore(fake.api);

    await store.getState().openOnboarding('Control+Space');
    assert.equal(store.getState().onboardingOpen, true);
    assert.equal(store.getState().onboardingStep, 0);
    assert.equal(store.getState().supportCheckoutUrl, 'https://buy.polar.sh/test');

    store.getState().setOnboardingStep(2);
    store.getState().startOnboardingTour();
    assert.equal(store.getState().onboardingTourActive, true);
    fake.completeTour();
    assert.equal(store.getState().onboardingTourActive, false);
    assert.equal(store.getState().onboardingStep, 3);

    store.getState().setDontShowOnboardingAgain(true);
    await store.getState().closeOnboarding();
    assert.equal(store.getState().onboardingOpen, false);
    assert.equal(fake.getOnboardingSeen(), true);
    assert.equal(fake.getAccessibilityChecks(), 1);
  });
});
