import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterChatModelsForProvider,
  formatDirectByokModelId,
  isDirectByokModelId,
  parseDirectByokModelId
} from '../../src/shared/direct-byok-providers';
import {
  createDirectByokManager,
  DIRECT_BYOK_KEYS_SETTING_KEY
} from '../direct-byok-manager';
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

test('Direct BYOK prefix helpers parse openai:, anthropic:, google: without colliding with openai-compat:', () => {
  assert.equal(isDirectByokModelId('openai:gpt-5.6-terra'), true);
  assert.equal(isDirectByokModelId('anthropic:claude-sonnet-5'), true);
  assert.equal(isDirectByokModelId('google:gemini-3.5-flash-lite'), true);
  assert.equal(isDirectByokModelId('openai-compat:prof-1:gpt-4o'), false);
  assert.equal(isDirectByokModelId('openrouter/free'), false);

  assert.deepEqual(parseDirectByokModelId(formatDirectByokModelId('openai', 'gpt-4o')), {
    providerId: 'openai',
    modelId: 'gpt-4o'
  });
  assert.equal(parseDirectByokModelId('openai-compat:prof-1:gpt-4o'), null);
});

test('filterChatModelsForProvider excludes non-chat models and normalizes Google model names', () => {
  const openaiFiltered = filterChatModelsForProvider('openai', [
    { id: 'gpt-4o' },
    { id: 'o3-mini' },
    { id: 'whisper-1' },
    { id: 'text-embedding-3-large' },
    { id: 'tts-1' },
    { id: 'dall-e-3' }
  ]);
  assert.deepEqual(openaiFiltered.map((m) => m.id), ['gpt-4o', 'o3-mini']);

  const googleFiltered = filterChatModelsForProvider('google', [
    { id: 'models/gemini-2.5-flash', name: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
    { id: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
    { id: 'models/gemini-2.5-flash-tts', supportedGenerationMethods: ['generateContent'] }
  ]);
  assert.deepEqual(googleFiltered, [
    { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', source: 'discovered' }
  ]);
});

test('DirectByokManager encrypts keys via safeStorage, sanitizes status, and clears keys cleanly', () => {
  const settingsStore = createMemorySettingsStore();
  const manager = createDirectByokManager({
    settingsStore,
    secretStorage: createFakeSecretStorage(true),
    now: () => new Date('2026-12-21T10:00:00.000Z')
  });

  const savedStatus = manager.saveApiKey('openai', '  sk-openai-secret  ');
  assert.equal(savedStatus.openai.hasKey, true);
  assert.equal(savedStatus.anthropic.hasKey, false);
  assert.equal(manager.getApiKey('openai'), 'sk-openai-secret');

  const rawPersisted = settingsStore.getSetting(DIRECT_BYOK_KEYS_SETTING_KEY) || '';
  assert.equal(rawPersisted.includes('sk-openai-secret'), false);

  const clearedStatus = manager.clearApiKey('openai');
  assert.equal(clearedStatus.openai.hasKey, false);
  assert.equal(manager.getApiKey('openai'), null);

  const unavailableManager = createDirectByokManager({
    settingsStore,
    secretStorage: createFakeSecretStorage(false)
  });
  assert.throws(() => unavailableManager.saveApiKey('anthropic', 'sk-ant-123'), /unavailable/i);
});

test('DirectByokManager discovers models from provider /models endpoints and falls back to curated list on error', async () => {
  const settingsStore = createMemorySettingsStore();
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];

  const fakeFetch: typeof fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: (init?.headers as Record<string, string>) ?? {} });

    if (url.includes('api.openai.com')) {
      return new Response(
        JSON.stringify({ data: [{ id: 'gpt-4o' }, { id: 'whisper-1' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (url.includes('api.anthropic.com')) {
      return new Response('Unauthorized', { status: 401 });
    }
    return new Response(
      JSON.stringify({
        models: [
          {
            name: 'models/gemini-2.5-pro',
            displayName: 'Gemini 2.5 Pro',
            supportedGenerationMethods: ['generateContent']
          }
        ]
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as typeof fetch;

  const manager = createDirectByokManager({
    settingsStore,
    secretStorage: createFakeSecretStorage(true),
    fetchFn: fakeFetch
  });

  manager.saveApiKey('openai', 'sk-openai');
  manager.saveApiKey('anthropic', 'sk-ant');
  manager.saveApiKey('google', 'AIza-test');

  const testOk = await manager.testConnection('openai');
  assert.equal(testOk.ok, true);
  assert.equal(testOk.modelCount, 1);

  const testFail = await manager.testConnection('anthropic');
  assert.equal(testFail.ok, false);
  assert.match(testFail.error || '', /HTTP 401/);

  const discovered = await manager.discoverAllModels();
  assert.equal(discovered.length, 3);

  const openaiGroup = discovered.find((d) => d.providerId === 'openai');
  assert.deepEqual(openaiGroup?.models.map((m) => m.id), ['gpt-4o']);

  const anthropicGroup = discovered.find((d) => d.providerId === 'anthropic');
  assert.equal(anthropicGroup?.models[0]?.source, 'curated');
  assert.match(anthropicGroup?.discoveryError || '', /HTTP 401/);

  const googleGroup = discovered.find((d) => d.providerId === 'google');
  assert.deepEqual(googleGroup?.models.map((m) => m.id), ['gemini-2.5-pro']);

  assert.equal(calls.some((c) => c.headers.Authorization === 'Bearer sk-openai'), true);
  assert.equal(calls.some((c) => c.headers['x-api-key'] === 'sk-ant'), true);
  assert.equal(calls.some((c) => c.headers['x-goog-api-key'] === 'AIza-test'), true);
});
