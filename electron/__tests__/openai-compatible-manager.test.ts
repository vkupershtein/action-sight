import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatOpenAiCompatModelId,
  isOpenAiCompatibleModelId,
  parseOpenAiCompatModelId,
  resolveAlibabaBaseUrl
} from '../../src/shared/openai-compatible-presets';
import {
  createOpenAiCompatibleManager,
  OPENAI_COMPATIBLE_PROFILES_SETTING_KEY
} from '../openai-compatible-manager';
import type { SecretStorageAdapter, SettingsStoreAdapter } from '../openrouter-manager';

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
 * Create a controllable fake SecretStorageAdapter for encryption tests.
 * @param available Whether safeStorage encryption is available.
 * @returns Fake SecretStorageAdapter.
 */
function createFakeSecretStorage(available = true): SecretStorageAdapter {
  return {
    isEncryptionAvailable(): boolean {
      return available;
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

test('parseOpenAiCompatModelId preserves colons inside Ollama model tags', () => {
  const fullId = formatOpenAiCompatModelId('profile-1', 'llama3.2:latest');
  assert.equal(fullId, 'openai-compat:profile-1:llama3.2:latest');
  assert.equal(isOpenAiCompatibleModelId(fullId), true);
  assert.deepEqual(parseOpenAiCompatModelId(fullId), {
    profileId: 'profile-1',
    modelId: 'llama3.2:latest'
  });
  assert.equal(parseOpenAiCompatModelId('openrouter/free'), null);
  assert.equal(parseOpenAiCompatModelId('openai-compat:missingmodel'), null);
});

test('OpenAiCompatibleManager encrypts keys, sanitizes renderer output, and rejects plaintext when safeStorage unavailable', () => {
  const settingsStore = createMemorySettingsStore();
  const manager = createOpenAiCompatibleManager({
    settingsStore,
    secretStorage: createFakeSecretStorage(true)
  });

  const saved = manager.saveProfile({
    presetId: 'alibaba',
    name: 'Alibaba Studio',
    apiKey: 'sk-secret-dashscope',
    alibabaRegion: 'cn',
    alibabaSearchStrategy: 'max',
    manualModels: 'qwen-max, qwen-plus, qwen-max'
  });

  assert.equal(saved.presetId, 'alibaba');
  assert.equal(saved.baseUrl, resolveAlibabaBaseUrl('cn'));
  assert.equal(saved.alibabaRegion, 'cn');
  assert.equal(saved.alibabaSearchStrategy, 'max');
  assert.equal(saved.hasApiKey, true);
  assert.deepEqual(saved.manualModels, ['qwen-max', 'qwen-plus']);
  assert.equal('apiKey' in saved, false);
  assert.equal('apiKeyEncrypted' in saved, false);

  const rawStored = settingsStore.getSetting(OPENAI_COMPATIBLE_PROFILES_SETTING_KEY) || '';
  assert.equal(rawStored.includes('sk-secret-dashscope'), false);

  const secret = manager.getProfileSecret(saved.id);
  assert.equal(secret?.apiKey, 'sk-secret-dashscope');

  const updated = manager.saveProfile({
    id: saved.id,
    name: 'Alibaba Updated'
  });
  assert.equal(updated.name, 'Alibaba Updated');
  assert.equal(updated.hasApiKey, true);
  assert.equal(manager.getProfileSecret(saved.id)?.apiKey, 'sk-secret-dashscope');

  const unavailableManager = createOpenAiCompatibleManager({
    settingsStore: createMemorySettingsStore(),
    secretStorage: createFakeSecretStorage(false)
  });
  assert.throws(
    () => unavailableManager.saveProfile({ presetId: 'xai', apiKey: 'xai-123' }),
    /Secure OS credential storage is unavailable/
  );
});

test('OpenAiCompatibleManager discovers /v1/models, merges manual models, and falls back gracefully on error', async () => {
  const settingsStore = createMemorySettingsStore();
  let shouldFail = false;

  const manager = createOpenAiCompatibleManager({
    settingsStore,
    secretStorage: createFakeSecretStorage(true),
    fetchFn: async (url) => {
      assert.equal(String(url), 'http://localhost:11434/v1/models');
      if (shouldFail) {
        throw new Error('connect ECONNREFUSED 127.0.0.1:11434');
      }
      return new Response(
        JSON.stringify({
          data: [{ id: 'llama3.2:latest' }, { id: 'qwen2.5:14b' }]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
  });

  const profile = manager.saveProfile({
    presetId: 'ollama',
    manualModels: ['qwen2.5:14b', 'custom-local:7b']
  });

  const testOk = await manager.testConnection({ profileId: profile.id });
  assert.equal(testOk.ok, true);
  assert.equal(testOk.modelCount, 2);

  const discovered = await manager.discoverModels(profile.id);
  assert.equal(discovered.discoveryError, undefined);
  assert.deepEqual(
    discovered.models.map((m) => m.id),
    ['llama3.2:latest', 'qwen2.5:14b', 'custom-local:7b']
  );

  shouldFail = true;
  const staleWhileRevalidate = await manager.discoverModels(profile.id, { force: true });
  assert.match(staleWhileRevalidate.discoveryError || '', /ECONNREFUSED/);
  assert.deepEqual(
    staleWhileRevalidate.models.map((m) => m.id),
    ['llama3.2:latest', 'qwen2.5:14b', 'custom-local:7b']
  );

  const uncachedProfile = manager.saveProfile({
    presetId: 'ollama',
    manualModels: ['qwen2.5:14b', 'custom-local:7b']
  });
  const fallback = await manager.discoverModels(uncachedProfile.id);
  assert.match(fallback.discoveryError || '', /ECONNREFUSED/);
  assert.deepEqual(
    fallback.models.map((m) => m.id),
    ['qwen2.5:14b', 'custom-local:7b']
  );
  assert.equal(manager.deleteProfile(uncachedProfile.id), true);

  assert.equal(manager.deleteProfile(profile.id), true);
  assert.equal(manager.listProfiles().length, 0);
});
