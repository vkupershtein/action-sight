import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import {
  createDirectByokManager
} from '../direct-byok-manager';
import {
  createModelDiscoveryScheduler,
  MODEL_DISCOVERY_TTL_MS,
  type ModelDiscoveryProvidersUpdatedPayload,
  type ModelDiscoverySchedulerChatGptAdapter,
  type ModelDiscoveryWarningPayload
} from '../model-discovery-scheduler';
import {
  createOpenAiCompatibleManager
} from '../openai-compatible-manager';
import {
  createOpenRouterManager,
  GLOBAL_SETTINGS_FILE_NAME,
  OPENROUTER_SETTINGS_KEYS,
  type SecretStorageAdapter,
  type SettingsStoreAdapter
} from '../openrouter-manager';

/**
 * Create an in-memory SettingsStoreAdapter for unit tests.
 * @returns In-memory settings store.
 */
function createMemorySettingsStore(): SettingsStoreAdapter & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getSetting(key: string): string | null {
      return data.has(key) ? data.get(key)! : null;
    },
    setSetting(key: string, value: string): void {
      data.set(key, value);
    }
  };
}

/**
 * Create a fake SecretStorageAdapter for unit tests.
 * @returns Fake SecretStorageAdapter.
 */
function createFakeSecretStorage(): SecretStorageAdapter {
  return {
    isEncryptionAvailable(): boolean {
      return true;
    },
    encryptString(value: string): Buffer {
      return Buffer.from(`enc:${value}`, 'utf8');
    },
    decryptString(value: Buffer): string {
      const text = value.toString('utf8');
      if (!text.startsWith('enc:')) {
        throw new Error('Corrupt ciphertext');
      }
      return text.slice(4);
    }
  };
}

test('ModelDiscoveryScheduler skips fresh caches and refreshes stale caches across providers', async () => {
  let nowMs = 1_700_000_000_000;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actionsight-mds-'));
  const settingsStore = createMemorySettingsStore();
  const secretStorage = createFakeSecretStorage();

  let openRouterCalls = 0;
  let globalSettingsCalls = 0;
  let directByokCalls = 0;
  let compatCalls = 0;
  let chatGptCalls = 0;

  try {
    settingsStore.setSetting(OPENROUTER_SETTINGS_KEYS.GLOBAL_SETTINGS_URL, 'https://example.com/global-settings.json');

    const openRouterManager = createOpenRouterManager({
      settingsStore,
      secretStorage,
      userDataPath: tempDir,
      env: { OPENROUTER_SHARED_API_KEY: 'sk-or-test' },
      now: () => nowMs,
      fetchFn: async (url) => {
        const target = String(url);
        if (target.includes('global-settings.json')) {
          globalSettingsCalls += 1;
          return new Response(JSON.stringify({ default_models: { free: 'openrouter/free' } }), { status: 200 });
        }
        openRouterCalls += 1;
        return new Response(
          JSON.stringify({
            data: [
              { id: 'openai/gpt-5', name: 'GPT-5', created: 100, pricing: { completion: '0.001' } },
              { id: 'openrouter/free', name: 'Free', created: 99, pricing: { completion: '0' } }
            ]
          }),
          { status: 200 }
        );
      }
    });

    const directByokManager = createDirectByokManager({
      settingsStore,
      secretStorage,
      now: () => new Date(nowMs),
      fetchFn: async () => {
        directByokCalls += 1;
        return new Response(JSON.stringify({ data: [{ id: 'gpt-4o' }] }), { status: 200 });
      }
    });
    directByokManager.saveApiKey('openai', 'sk-openai-test');

    const openAiCompatibleManager = createOpenAiCompatibleManager({
      settingsStore,
      secretStorage,
      now: () => new Date(nowMs),
      fetchFn: async () => {
        compatCalls += 1;
        return new Response(JSON.stringify({ data: [{ id: 'llama3.2' }] }), { status: 200 });
      }
    });
    openAiCompatibleManager.saveProfile({
      name: 'Ollama',
      presetId: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1'
    });

    const chatGptManager: ModelDiscoverySchedulerChatGptAdapter = {
      async refreshModelsIfStale(options = {}) {
        if (!options.force && chatGptCalls > 0) {
          return { updated: false, models: [{ slug: 'gpt-5', displayName: 'GPT-5' }] };
        }
        chatGptCalls += 1;
        return { updated: true, models: [{ slug: 'gpt-5', displayName: 'GPT-5' }] };
      }
    };

    const updatedEvents: ModelDiscoveryProvidersUpdatedPayload[] = [];
    const warnings: ModelDiscoveryWarningPayload[] = [];

    const scheduler = createModelDiscoveryScheduler({
      openRouterManager,
      chatGptManager,
      directByokManager,
      openAiCompatibleManager,
      isMainWindowVisible: () => true,
      onWarning: (payload) => warnings.push(payload),
      onProviderModelsUpdated: (payload) => updatedEvents.push(payload),
      ttlMs: MODEL_DISCOVERY_TTL_MS
    });

    await scheduler.runRefreshCycle();
    assert.equal(globalSettingsCalls, 1);
    assert.equal(openRouterCalls, 1);
    assert.equal(directByokCalls, 1);
    assert.equal(compatCalls, 1);
    assert.equal(chatGptCalls, 1);
    assert.equal(fs.existsSync(path.join(tempDir, GLOBAL_SETTINGS_FILE_NAME)), true);
    assert.equal(updatedEvents.length, 3);
    assert.equal(warnings.length, 0);

    nowMs += 12 * 60 * 60 * 1000;
    await scheduler.runRefreshCycle();
    assert.equal(globalSettingsCalls, 1);
    assert.equal(openRouterCalls, 1);
    assert.equal(directByokCalls, 1);
    assert.equal(compatCalls, 1);

    nowMs += 13 * 60 * 60 * 1000;
    await scheduler.runRefreshCycle();
    assert.equal(globalSettingsCalls, 2);
    assert.equal(openRouterCalls, 2);
    assert.equal(directByokCalls, 2);
    assert.equal(compatCalls, 2);

    scheduler.stop();
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('ModelDiscoveryScheduler auto-switches removed models, skips empty lists, and queues tray warnings', async () => {
  let nowMs = 1_700_000_000_000;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actionsight-mds-warn-'));
  const settingsStore = createMemorySettingsStore();
  const secretStorage = createFakeSecretStorage();

  let windowVisible = false;
  let chatGptModels = [{ slug: 'gpt-old', displayName: 'GPT Old' }];
  let chatGptForceUpdate = true;
  let directByokModels = [{ id: 'gpt-4o' }];
  let compatModels = [{ id: 'qwen-old' }];

  try {
    const openRouterManager = createOpenRouterManager({
      settingsStore,
      secretStorage,
      userDataPath: tempDir,
      env: { OPENROUTER_SHARED_API_KEY: 'sk-or-test' },
      now: () => nowMs,
      fetchFn: async () => new Response(
        JSON.stringify({
          data: [
            { id: 'openai/gpt-5', name: 'GPT-5', created: 100, pricing: { completion: '0.001' } }
          ]
        }),
        { status: 200 }
      )
    });

    const directByokManager = createDirectByokManager({
      settingsStore,
      secretStorage,
      now: () => new Date(nowMs),
      fetchFn: async () => new Response(JSON.stringify({ data: directByokModels }), { status: 200 })
    });
    directByokManager.saveApiKey('openai', 'sk-openai-test');

    const openAiCompatibleManager = createOpenAiCompatibleManager({
      settingsStore,
      secretStorage,
      now: () => new Date(nowMs),
      fetchFn: async () => new Response(JSON.stringify({ data: compatModels }), { status: 200 })
    });
    const profile = openAiCompatibleManager.saveProfile({
      name: 'LocalLM',
      presetId: 'lmstudio',
      baseUrl: 'http://127.0.0.1:1234/v1'
    });

    const chatGptManager: ModelDiscoverySchedulerChatGptAdapter = {
      async refreshModelsIfStale() {
        return { updated: chatGptForceUpdate, models: chatGptModels };
      }
    };

    const powerMonitor = new EventEmitter();
    const warnings: ModelDiscoveryWarningPayload[] = [];
    const updatedEvents: ModelDiscoveryProvidersUpdatedPayload[] = [];

    const scheduler = createModelDiscoveryScheduler({
      openRouterManager,
      chatGptManager,
      directByokManager,
      openAiCompatibleManager,
      powerMonitor,
      isMainWindowVisible: () => windowVisible,
      onWarning: (payload) => warnings.push(payload),
      onProviderModelsUpdated: (payload) => updatedEvents.push(payload)
    });

    openRouterManager.setSelectedModel('chatgpt:gpt-old');
    chatGptModels = [{ slug: 'gpt-new', displayName: 'GPT New' }];
    scheduler.start();
    await scheduler.runRefreshCycle();

    assert.equal(openRouterManager.getSelectedModel(), 'chatgpt:gpt-new');
    assert.equal(warnings.length, 0);

    windowVisible = true;
    scheduler.flushPendingWarnings();
    assert.equal(warnings.length, 1);
    assert.match(warnings[0].message, /gpt-old/);
    assert.match(warnings[0].message, /GPT New/);

    windowVisible = false;
    openRouterManager.setSelectedModel('openai:gpt-removed');
    directByokModels = [{ id: 'gpt-4o' }];
    nowMs += MODEL_DISCOVERY_TTL_MS + 1000;
    chatGptForceUpdate = false;

    powerMonitor.emit('resume');
    await new Promise((resolve) => setTimeout(resolve, 25));

    assert.equal(openRouterManager.getSelectedModel(), 'openai:gpt-4o');
    const consumed = scheduler.consumePendingWarnings();
    assert.equal(consumed.length, 1);
    assert.match(consumed[0].message, /gpt-removed/);
    assert.equal(scheduler.consumePendingWarnings().length, 0);

    windowVisible = true;
    openRouterManager.setSelectedModel(`openai-compat:${profile.id}:qwen-old`);
    compatModels = [];
    nowMs += MODEL_DISCOVERY_TTL_MS + 1000;
    await scheduler.runRefreshCycle();
    assert.equal(openRouterManager.getSelectedModel(), `openai-compat:${profile.id}:qwen-old`);

    compatModels = [{ id: 'qwen-new' }];
    nowMs += MODEL_DISCOVERY_TTL_MS + 1000;
    await scheduler.runRefreshCycle();
    assert.equal(openRouterManager.getSelectedModel(), `openai-compat:${profile.id}:qwen-new`);
    assert.equal(warnings.length, 2);
    assert.match(warnings[1].message, /qwen-old/);
    assert.match(warnings[1].message, /qwen-new/);

    scheduler.notifyPrunedOpenRouterOverrides([{ providerKey: 'openai', previousModelId: 'openai/retired' }]);
    assert.equal(warnings.length, 3);
    assert.match(warnings[2].message, /openai\/retired/);

    scheduler.stop();
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('OpenRouterManager preserves cached catalog on network error (stale-while-revalidate)', async () => {
  let nowMs = 1_700_000_000_000;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actionsight-or-swr-'));
  const settingsStore = createMemorySettingsStore();
  const secretStorage = createFakeSecretStorage();
  let shouldFail = false;

  try {
    const manager = createOpenRouterManager({
      settingsStore,
      secretStorage,
      userDataPath: tempDir,
      env: { OPENROUTER_SHARED_API_KEY: 'sk-or-test' },
      now: () => nowMs,
      fetchFn: async () => {
        if (shouldFail) {
          throw new Error('Network offline');
        }
        return new Response(
          JSON.stringify({
            data: [
              { id: 'openai/gpt-5', name: 'GPT-5', created: 100, pricing: { completion: '0.001' } }
            ]
          }),
          { status: 200 }
        );
      }
    });

    const first = await manager.refreshDynamicRouting();
    assert.equal(first.source, 'api');
    assert.deepEqual(first.availableModelIds, ['openai/gpt-5']);

    shouldFail = true;
    nowMs += MODEL_DISCOVERY_TTL_MS + 1000;
    const second = await manager.refreshDynamicRouting();
    assert.equal(second.source, 'api');
    assert.deepEqual(second.availableModelIds, ['openai/gpt-5']);
    assert.equal(second.lastError, 'Network offline');

    const hydratedManager = createOpenRouterManager({
      settingsStore,
      secretStorage,
      userDataPath: tempDir,
      env: { OPENROUTER_SHARED_API_KEY: 'sk-or-test' },
      now: () => nowMs
    });
    assert.equal(hydratedManager.getProviderModelCatalog().source, 'api');
    assert.equal(hydratedManager.getProviderModelCatalog().modelCatalog.providers.openai?.length, 1);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
