import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  createOpenRouterManager,
  GLOBAL_SETTINGS_CONFIG_FILE_NAME,
  GLOBAL_SETTINGS_FILE_NAME,
  OPENROUTER_SETTINGS_KEYS,
  SHARED_KEY_RESOURCE_FILE,
  type OpenRouterAuthStatus,
  type OpenRouterManagerDeps,
  type ProviderModelCatalogPayload,
  type SecretStorageAdapter,
  type SettingsStoreAdapter
} from '../openrouter-manager';

function createSettingsStore(initial: Record<string, string> = {}): SettingsStoreAdapter & { snapshot(): Record<string, string> } {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getSetting(key: string): string | null {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    setSetting(key: string, value: string): void {
      store.set(key, value);
    },
    snapshot(): Record<string, string> {
      return Object.fromEntries(store.entries());
    }
  };
}

function createSecretStorage(available = true): SecretStorageAdapter {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (value: string) => Buffer.from(`enc:${value}`, 'utf-8'),
    decryptString: (buffer: Buffer) => {
      const text = buffer.toString('utf-8');
      if (!text.startsWith('enc:')) {
        throw new Error('Corrupt ciphertext');
      }
      return text.slice(4);
    }
  };
}

function createNoopLogger() {
  return {
    info: () => {},
    warn: () => {},
    error: () => {}
  };
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeManager(
  overrides: Partial<OpenRouterManagerDeps> = {},
  initialSettings: Record<string, string> = {}
) {
  const tempDir = overrides.userDataPath ?? makeTempDir('openrouter-mgr-test-');
  const settingsStore = overrides.settingsStore ?? createSettingsStore(initialSettings);
  const manager = createOpenRouterManager({
    settingsStore,
    secretStorage: createSecretStorage(true),
    userDataPath: tempDir,
    cwd: tempDir,
    env: {},
    fetchFn: async () => new Response(JSON.stringify({ data: [] }), { status: 200 }),
    logger: createNoopLogger(),
    ...overrides
  });
  return { manager, settingsStore, tempDir };
}

test('reads existing encrypted user key without migration and prefers user key over shared key', () => {
  const existingCiphertext = Buffer.from('enc:sk-or-v1-existing-user-key', 'utf-8').toString('base64');
  const { manager, tempDir } = makeManager(
    { env: { OPENROUTER_SHARED_API_KEY: 'sk-or-v1-shared-env' } },
    {
      [OPENROUTER_SETTINGS_KEYS.OPENROUTER_API_KEY]: existingCiphertext,
      [OPENROUTER_SETTINGS_KEYS.OPENROUTER_AUTH_METHOD]: 'manual'
    }
  );

  try {
    assert.deepEqual(manager.getKeyStatus(), { hasKey: true, encryptionAvailable: true });
    assert.deepEqual(manager.resolveApiKeyWithSource(), {
      apiKey: 'sk-or-v1-existing-user-key',
      source: 'user'
    });

    manager.setApiKey('');
    assert.deepEqual(manager.resolveApiKeyWithSource(), {
      apiKey: 'sk-or-v1-shared-env',
      source: 'shared'
    });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('resolves shared key from build/openrouter-shared-key.json when user key is absent', () => {
  const tempDir = makeTempDir('openrouter-shared-file-');
  const buildDir = path.join(tempDir, 'build');
  fs.mkdirSync(buildDir, { recursive: true });
  fs.writeFileSync(
    path.join(buildDir, SHARED_KEY_RESOURCE_FILE),
    JSON.stringify({ openrouterSharedApiKey: 'sk-or-v1-file-key' }),
    'utf-8'
  );

  try {
    const { manager } = makeManager({ userDataPath: tempDir, cwd: tempDir, isPackaged: false });
    assert.deepEqual(manager.resolveApiKeyWithSource(), {
      apiKey: 'sk-or-v1-file-key',
      source: 'shared'
    });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('setApiKey fails cleanly when OS encryption is unavailable', () => {
  const { manager, tempDir } = makeManager({ secretStorage: createSecretStorage(false) });
  try {
    const result = manager.setApiKey('sk-or-v1-test');
    assert.equal(result.success, false);
    assert.match(result.error || '', /Encryption is not available/);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('normalizes legacy selected model and prunes stale overrides on dynamic routing refresh', async () => {
  const overrideEvents: Array<Record<string, string>> = [];
  const catalogEvents: ProviderModelCatalogPayload[] = [];
  const selectedEvents: string[] = [];

  const { manager, settingsStore, tempDir } = makeManager(
    {
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                id: 'x-ai/grok-4.3',
                name: 'Grok 4.3',
                created: 200,
                context_length: 128000,
                pricing: { completion: '0.00001' }
              },
              {
                id: 'meta-llama/llama-4:free',
                name: 'Llama 4 Free',
                created: 190,
                context_length: 64000,
                pricing: { completion: '0' }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
      events: {
        onOverridesChanged: (overrides) => overrideEvents.push(overrides),
        onCatalogChanged: (payload) => catalogEvents.push(payload),
        onSelectedModelChanged: (modelId) => selectedEvents.push(modelId)
      }
    },
    {
      [OPENROUTER_SETTINGS_KEYS.SELECTED_MODEL]: 'provider:obsolete-provider',
      [OPENROUTER_SETTINGS_KEYS.PROVIDER_MODEL_OVERRIDES]: JSON.stringify({
        'x-ai': 'x-ai/grok-4.3',
        openai: 'openai/deleted-model',
        unknown: 'vendor/model'
      }),
      [OPENROUTER_SETTINGS_KEYS.OPENROUTER_API_KEY]: Buffer.from('enc:sk-or-v1-key', 'utf-8').toString('base64')
    }
  );

  try {
    assert.equal(manager.getSelectedModel(), 'openrouter/free');
    assert.equal(settingsStore.getSetting(OPENROUTER_SETTINGS_KEYS.SELECTED_MODEL), 'openrouter/free');

    const setResult = manager.setSelectedModel('openrouter/auto');
    assert.equal(setResult.success, true);
    assert.equal(setResult.model, 'openrouter/free');
    assert.deepEqual(selectedEvents, ['openrouter/free']);

    const badOverride = manager.setProviderModelOverride('obsolete-provider', 'vendor/model');
    assert.equal(badOverride.success, false);

    const state = await manager.refreshDynamicRouting();
    assert.equal(state.source, 'api');
    assert.equal(state.freePrimary, 'meta-llama/llama-4:free');
    assert.deepEqual(manager.getProviderModelOverrides(), { 'x-ai': 'x-ai/grok-4.3' });
    assert.deepEqual(overrideEvents, [{ 'x-ai': 'x-ai/grok-4.3' }]);
    assert.equal(catalogEvents.length, 1);
    assert.equal(catalogEvents[0].modelCatalog.free.length, 1);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('startOAuth completes PKCE loopback exchange and persists encrypted key', async () => {
  const authEvents: OpenRouterAuthStatus[] = [];
  const exchangeBodies: Array<Record<string, unknown>> = [];

  const { manager, settingsStore, tempDir } = makeManager({
    fetchFn: async (input, init) => {
      const url = String(input);
      if (url.includes('/api/v1/auth/keys')) {
        exchangeBodies.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
        return new Response(JSON.stringify({ key: 'sk-or-v1-oauth-key' }), { status: 200 });
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    },
    openExternal: async (authUrl) => {
      const parsed = new URL(authUrl);
      const callbackUrl = new URL(parsed.searchParams.get('callback_url') || '');
      callbackUrl.searchParams.set('code', 'auth-code-123');
      callbackUrl.searchParams.set('state', parsed.searchParams.get('state') || '');
      await fetch(callbackUrl.toString());
    },
    createHttpServer: http.createServer,
    events: {
      onAuthChanged: (status) => authEvents.push(status)
    }
  });

  try {
    const result = await manager.startOAuth();
    assert.equal(result.success, true);
    assert.equal(manager.getApiKey(), 'sk-or-v1-oauth-key');
    assert.equal(settingsStore.getSetting(OPENROUTER_SETTINGS_KEYS.OPENROUTER_AUTH_METHOD), 'oauth');
    assert.equal(exchangeBodies[0]?.code, 'auth-code-123');
    assert.equal(exchangeBodies[0]?.code_challenge_method, 'S256');
    assert.equal(authEvents[0]?.authInProgress, true);
    assert.equal(authEvents[authEvents.length - 1]?.hasKey, true);
    assert.equal(authEvents[authEvents.length - 1]?.authInProgress, false);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('downloadGlobalSettings caches JSON and resolves default, reasoning, and task models', async () => {
  const tempDir = makeTempDir('openrouter-global-settings-');
  const buildDir = path.join(tempDir, 'build');
  fs.mkdirSync(buildDir, { recursive: true });
  fs.writeFileSync(
    path.join(buildDir, GLOBAL_SETTINGS_CONFIG_FILE_NAME),
    JSON.stringify({ globalSettingsUrl: 'https://example.test/global-settings.json' }),
    'utf-8'
  );

  const remotePayload = {
    default_models: {
      free: 'meta-llama/llama-4:free',
      openai: 'openai/gpt-5.6-terra',
      anthropic: 'anthropic/claude-sonnet-5'
    },
    reasoning_models: {
      openai: 'openai/gpt-5.6-sol'
    },
    task_models: {
      audio_transcription: 'openai/whisper-1',
      title_generation: 'google/gemini-2.5-flash-lite'
    }
  };

  try {
    const { manager } = makeManager({
      userDataPath: tempDir,
      cwd: tempDir,
      fetchFn: async (input) => {
        assert.equal(String(input), 'https://example.test/global-settings.json');
        return new Response(JSON.stringify(remotePayload), { status: 200 });
      }
    });

    const ok = await manager.downloadGlobalSettings();
    assert.equal(ok, true);
    assert.equal(fs.existsSync(path.join(tempDir, GLOBAL_SETTINGS_FILE_NAME)), true);

    assert.equal(manager.getGlobalDefaultModel('openai', { reasoningEffort: 'none' }), 'openai/gpt-5.6-terra');
    assert.equal(manager.getGlobalDefaultModel('openai', { reasoningEffort: 'high' }), 'openai/gpt-5.6-sol');
    assert.equal(manager.getGlobalDefaultModel('anthropic', { reasoningEffort: 'high' }), 'anthropic/claude-sonnet-5');
    assert.equal(manager.getGlobalTaskModel('audio_transcription'), 'openai/whisper-1');
    assert.equal(manager.getGlobalTaskModel('title_generation'), 'google/gemini-2.5-flash-lite');
    assert.equal(manager.getGlobalTaskModel('missing_task'), null);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('refreshDynamicRouting populates public pricing cache without API key and preserves missing-key source', async () => {
  const tempDir = makeTempDir('openrouter-public-pricing-');
  let nowMs = 1_700_000_000_000;
  let fetchCalls = 0;

  try {
    const { manager } = makeManager({
      userDataPath: tempDir,
      cwd: tempDir,
      now: () => nowMs,
      fetchFn: async (_input, init) => {
        fetchCalls += 1;
        const headers = (init?.headers ?? {}) as Record<string, string>;
        assert.equal(headers.Authorization, undefined);
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'openai/gpt-4o',
                pricing: { prompt: '0.0000025', completion: '0.00001' }
              },
              {
                id: 'deepseek/deepseek-chat',
                pricing: { prompt: '0.00000027', completion: '0.0000011' }
              }
            ]
          }),
          { status: 200 }
        );
      }
    });

    assert.equal(manager.isCatalogStale(24 * 60 * 60 * 1000), true);
    const state = await manager.refreshDynamicRouting();
    assert.equal(state.source, 'missing-key');
    assert.equal(fetchCalls, 1);
    assert.equal(manager.isCatalogStale(24 * 60 * 60 * 1000), false);

    assert.deepEqual(manager.lookupModelPricing('openai', 'openai:gpt-4o'), {
      prompt: 0.0000025,
      completion: 0.00001
    });
    assert.deepEqual(manager.lookupModelPricing('openai-compatible', 'openai-compat:p1:deepseek-chat', 'deepseek'), {
      prompt: 0.00000027,
      completion: 0.0000011
    });
    assert.equal(manager.lookupModelPricing('chatgpt', 'chatgpt:gpt-5'), null);
    assert.equal(manager.lookupModelPricing('openai-compatible', 'openai-compat:p1:llama3', 'ollama'), null);

    nowMs += 24 * 60 * 60 * 1000;
    assert.equal(manager.isCatalogStale(24 * 60 * 60 * 1000), true);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
