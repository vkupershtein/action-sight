import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildOpenAiCompatibleModelId,
  buildOpenAiCompatibleModelsUrl,
  isOpenAiCompatibleModelId,
  normalizeOpenAiCompatibleBaseUrl,
  stripOpenAiCompatiblePrefix
} from '../../src/shared/openai-compatible';
import {
  createOpenAiCompatibleManager,
  extractModelIdsFromPayload,
  OPENAI_COMPATIBLE_SETTINGS_KEYS,
  type OpenAiCompatibleFetch,
  type OpenAiCompatibleSettingsStore
} from '../openai-compatible-manager';
import {
  createOpenAiCompatibleProviderAdapter,
  createOpenRouterProviderAdapter,
  type ProviderGenerateParams,
  type ProviderStreamParams,
  type ProviderStreamResult
} from '../ai-provider-adapters';
import { createAiExecutionEngine } from '../ai-execution';

interface FakeSettingsStore extends OpenAiCompatibleSettingsStore {
  values: Map<string, string>;
}

/**
 * Create an in-memory settings store adapter.
 * @returns Settings store with an inspectable value map.
 */
function createFakeSettingsStore(): FakeSettingsStore {
  const values = new Map<string, string>();
  return {
    values,
    getSetting: (key: string) => values.get(key) ?? null,
    setSetting: (key: string, value: string) => {
      values.set(key, value);
    }
  };
}

/**
 * Create a fake secret storage adapter that prefixes values instead of encrypting.
 * @returns Secret storage adapter.
 */
function createFakeSecretStorage() {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(`enc:${value}`),
    decryptString: (value: Buffer) => value.toString().replace(/^enc:/, '')
  };
}

/**
 * Create a fake HTTP adapter returning a fixed JSON payload.
 * @param payload Response payload text.
 * @param status HTTP status code.
 * @returns Fetch adapter plus captured request data.
 */
function createFakeFetch(
  payload: string,
  status = 200
): { fetchFn: OpenAiCompatibleFetch; requests: Array<{ url: string; headers: Record<string, string> }> } {
  const requests: Array<{ url: string; headers: Record<string, string> }> = [];
  return {
    requests,
    fetchFn: async (url, init) => {
      requests.push({ url, headers: init.headers });
      return {
        ok: status >= 200 && status < 300,
        status,
        text: async () => payload
      };
    }
  };
}

test('OpenAI-compatible model identifiers round-trip through the shared prefix helpers', () => {
  assert.equal(buildOpenAiCompatibleModelId('llama3.2'), 'openai-compatible:llama3.2');
  assert.equal(buildOpenAiCompatibleModelId('openai-compatible:llama3.2'), 'openai-compatible:llama3.2');
  assert.equal(buildOpenAiCompatibleModelId(''), '');
  assert.equal(stripOpenAiCompatiblePrefix('openai-compatible:llama3.2'), 'llama3.2');
  assert.equal(stripOpenAiCompatiblePrefix('llama3.2'), 'llama3.2');
  assert.equal(isOpenAiCompatibleModelId('openai-compatible:llama3.2'), true);
  assert.equal(isOpenAiCompatibleModelId('openrouter/auto'), false);
  assert.equal(isOpenAiCompatibleModelId(null), false);
});

test('Base URL normalization accepts http(s) endpoints and rejects everything else', () => {
  assert.equal(normalizeOpenAiCompatibleBaseUrl(' http://localhost:11434/v1/ '), 'http://localhost:11434/v1');
  assert.equal(normalizeOpenAiCompatibleBaseUrl('https://api.example.com/v1///'), 'https://api.example.com/v1');
  assert.equal(normalizeOpenAiCompatibleBaseUrl('ftp://example.com'), '');
  assert.equal(normalizeOpenAiCompatibleBaseUrl('localhost:11434'), '');
  assert.equal(normalizeOpenAiCompatibleBaseUrl(''), '');
  assert.equal(normalizeOpenAiCompatibleBaseUrl(undefined), '');
  assert.equal(buildOpenAiCompatibleModelsUrl('http://localhost:11434/v1/'), 'http://localhost:11434/v1/models');
});

test('Model discovery payloads are normalized from OpenAI and Ollama style responses', () => {
  assert.deepEqual(
    extractModelIdsFromPayload({ data: [{ id: 'qwen2.5' }, { id: 'llama3.2' }, { id: 'llama3.2' }] }),
    ['llama3.2', 'qwen2.5']
  );
  assert.deepEqual(extractModelIdsFromPayload({ models: [{ name: 'mistral' }, 'phi3'] }), ['mistral', 'phi3']);
  assert.deepEqual(extractModelIdsFromPayload({ data: [] }), []);
  assert.deepEqual(extractModelIdsFromPayload(null), []);
});

test('Manager persists endpoint configuration and encrypts the API key', () => {
  const settingsStore = createFakeSettingsStore();
  const manager = createOpenAiCompatibleManager({
    settingsStore,
    secretStorage: createFakeSecretStorage(),
    fetchFn: createFakeFetch('{}').fetchFn
  });

  assert.equal(manager.getConfig().baseUrl, '');
  assert.equal(manager.getEndpoint(), null);

  const result = manager.setConfig({ baseUrl: 'http://localhost:11434/v1/', apiKey: 'secret-key', model: 'llama3.2' });

  assert.equal(result.success, true);
  assert.equal(result.config?.baseUrl, 'http://localhost:11434/v1');
  assert.equal(result.config?.model, 'llama3.2');
  assert.equal(result.config?.hasApiKey, true);
  const storedKey = settingsStore.values.get(OPENAI_COMPATIBLE_SETTINGS_KEYS.API_KEY) ?? '';
  assert.equal(Buffer.from(storedKey, 'base64').toString(), 'enc:secret-key');

  assert.deepEqual(manager.getEndpoint(), { baseUrl: 'http://localhost:11434/v1', apiKey: 'secret-key' });

  manager.clearApiKey();
  assert.deepEqual(manager.getEndpoint(), { baseUrl: 'http://localhost:11434/v1', apiKey: '' });
});

test('Manager rejects an invalid base URL without overwriting the stored one', () => {
  const settingsStore = createFakeSettingsStore();
  const manager = createOpenAiCompatibleManager({
    settingsStore,
    secretStorage: createFakeSecretStorage(),
    fetchFn: createFakeFetch('{}').fetchFn
  });

  manager.setConfig({ baseUrl: 'http://localhost:8080/v1' });
  const result = manager.setConfig({ baseUrl: 'not-a-url' });

  assert.equal(result.success, false);
  assert.match(result.error ?? '', /valid http/);
  assert.equal(manager.getConfig().baseUrl, 'http://localhost:8080/v1');
});

test('Manager sends the bearer token and returns discovered models', async () => {
  const settingsStore = createFakeSettingsStore();
  const { fetchFn, requests } = createFakeFetch(JSON.stringify({ data: [{ id: 'llama3.2' }, { id: 'qwen2.5' }] }));
  const manager = createOpenAiCompatibleManager({
    settingsStore,
    secretStorage: createFakeSecretStorage(),
    fetchFn
  });

  manager.setConfig({ baseUrl: 'http://localhost:11434/v1', apiKey: 'secret-key', model: 'llama3.2' });
  const result = await manager.listModels();

  assert.equal(result.success, true);
  assert.deepEqual(result.models, ['llama3.2', 'qwen2.5']);
  assert.equal(requests[0].url, 'http://localhost:11434/v1/models');
  assert.equal(requests[0].headers.Authorization, 'Bearer secret-key');
});

test('Manager omits the authorization header when no key is stored', async () => {
  const settingsStore = createFakeSettingsStore();
  const { fetchFn, requests } = createFakeFetch(JSON.stringify({ data: [{ id: 'llama3.2' }] }));
  const manager = createOpenAiCompatibleManager({
    settingsStore,
    secretStorage: createFakeSecretStorage(),
    fetchFn
  });

  manager.setConfig({ baseUrl: 'http://localhost:11434/v1' });
  await manager.listModels();

  assert.equal(requests[0].headers.Authorization, undefined);
});

test('Manager reports an endpoint failure instead of throwing', async () => {
  const settingsStore = createFakeSettingsStore();
  const manager = createOpenAiCompatibleManager({
    settingsStore,
    secretStorage: createFakeSecretStorage(),
    fetchFn: createFakeFetch('model not found', 404).fetchFn
  });

  manager.setConfig({ baseUrl: 'http://localhost:9999/v1' });
  const result = await manager.listModels();

  assert.equal(result.success, false);
  assert.match(result.error ?? '', /HTTP 404/);
});

test('Manager refuses model discovery without a base URL', async () => {
  const manager = createOpenAiCompatibleManager({
    settingsStore: createFakeSettingsStore(),
    secretStorage: createFakeSecretStorage(),
    fetchFn: createFakeFetch('{}').fetchFn
  });

  const result = await manager.listModels();
  assert.equal(result.success, false);
  assert.match(result.error ?? '', /base URL/);
});

test('The adapter claims only prefixed model ids and forwards the stripped model plus endpoint', async () => {
  const captured: ProviderStreamParams[] = [];
  const adapter = createOpenAiCompatibleProviderAdapter({
    getEndpoint: () => ({ baseUrl: 'http://localhost:11434/v1', apiKey: '' }),
    streamChatCompletion: async (params): Promise<ProviderStreamResult> => {
      captured.push(params);
      return { text: 'local answer', model: params.model };
    },
    generateChatCompletion: async (params: ProviderGenerateParams) => ({ text: `title ${params.model}` })
  });

  const openRouter = createOpenRouterProviderAdapter({
    getApiKey: () => 'or-key',
    getTitleModel: () => null,
    streamChatCompletion: async () => ({ text: 'or' }),
    generateChatCompletion: async () => ({ text: 'or title' })
  });

  assert.equal(adapter.matchesModel('openai-compatible:llama3.2'), true);
  assert.equal(adapter.matchesModel('openrouter/auto'), false);
  assert.equal(openRouter.matchesModel('openai-compatible:llama3.2'), false);
  assert.equal(adapter.requiresCredential, false);
  assert.equal(adapter.resolveTitleModel('openai-compatible:llama3.2'), 'llama3.2');

  const result = await adapter.streamCompletion({
    apiKey: '',
    model: 'openai-compatible:llama3.2',
    promptText: 'hi',
    messages: [],
    enableWebSearch: false,
    signal: new AbortController().signal,
    injectDateSystemMessage: false,
    traceLabel: 'test',
    onEvent: () => undefined,
    onDelta: () => undefined
  });

  assert.equal(result.text, 'local answer');
  assert.equal(captured[0].model, 'llama3.2');
  assert.deepEqual(captured[0].endpoint, { baseUrl: 'http://localhost:11434/v1', apiKey: '' });
});

test('The adapter reports a missing endpoint instead of attempting a request', async () => {
  const adapter = createOpenAiCompatibleProviderAdapter({
    getEndpoint: () => null,
    streamChatCompletion: async () => ({ text: 'unused' }),
    generateChatCompletion: async () => ({ text: 'unused' })
  });

  await assert.rejects(
    adapter.streamCompletion({
      apiKey: '',
      model: 'openai-compatible:llama3.2',
      promptText: 'hi',
      messages: [],
      enableWebSearch: false,
      signal: new AbortController().signal,
      injectDateSystemMessage: false,
      traceLabel: 'test',
      onEvent: () => undefined,
      onDelta: () => undefined
    }),
    /not configured/
  );
});

test('The execution engine runs a keyless OpenAI-compatible model without credential errors', async () => {
  const engine = createAiExecutionEngine({
    providers: [
      createOpenAiCompatibleProviderAdapter({
        getEndpoint: () => ({ baseUrl: 'http://localhost:11434/v1', apiKey: '' }),
        streamChatCompletion: async (params) => {
          params.onDelta({ fullText: 'local answer', model: params.model });
          return { text: 'local answer', model: params.model };
        },
        generateChatCompletion: async () => ({ text: 'Local Title' })
      })
    ],
    routing: {
      normalizeLegacyModelId: (modelId) => modelId,
      normalizeProvider: () => null,
      getProviderOverrides: () => null,
      getGlobalDefaultModel: () => null
    },
    delay: async () => undefined
  });

  const outcome = await engine.execute({ promptText: 'hello', model: 'openai-compatible:llama3.2' });

  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.text, 'local answer');
  assert.equal(outcome.model, 'openai-compatible:llama3.2');
});

test('The execution engine surfaces the missing endpoint message for an unconfigured adapter', async () => {
  const engine = createAiExecutionEngine({
    providers: [
      createOpenAiCompatibleProviderAdapter({
        getEndpoint: () => null,
        streamChatCompletion: async () => ({ text: 'unused' }),
        generateChatCompletion: async () => ({ text: 'unused' })
      })
    ],
    routing: {
      normalizeLegacyModelId: (modelId) => modelId,
      normalizeProvider: () => null,
      getProviderOverrides: () => null,
      getGlobalDefaultModel: () => null
    },
    delay: async () => undefined
  });

  const outcome = await engine.execute({ promptText: 'hello', model: 'openai-compatible:llama3.2' });

  assert.equal(outcome.status, 'error');
  assert.match(outcome.error ?? '', /not configured/);
});
