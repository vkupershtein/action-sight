import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGroupedModelOptions,
  createModelCatalogStore,
  resolveModelDisplayLabel,
  type ModelCatalogApi
} from '../model-catalog-store';
import type { ChatGptModelEntry, ChatGptStatus } from '../../../types/electron-api';

/**
 * Create a controllable in-memory fake for the ModelCatalogApi seam.
 * @param {object} [initial] - Optional initial fixture state.
 * @returns {object}
 */
function createFakeModelApi(initial?: {
  selectedModel?: string;
  status?: ChatGptStatus;
  models?: ChatGptModelEntry[];
}) {
  let selectedModel = initial?.selectedModel ?? 'openrouter/free';
  let status: ChatGptStatus = initial?.status ?? { connected: false };
  let models: ChatGptModelEntry[] = initial?.models ?? [];
  const savedModels: string[] = [];
  let onSelectedModelChangedCb: ((modelId: string) => void) | null = null;
  let onChatGptStatusChangedCb: ((nextStatus?: ChatGptStatus) => void) | null = null;

  const api: ModelCatalogApi = {
    async getLlmSettings() {
      return { selectedModel };
    },
    async setSelectedModel(modelId: string) {
      selectedModel = modelId;
      savedModels.push(modelId);
      return { success: true };
    },
    async getChatGptStatus() {
      return status;
    },
    async getChatGptModels() {
      return models;
    },
    onSelectedModelChanged(cb) {
      onSelectedModelChangedCb = cb;
    },
    onChatGptStatusChanged(cb) {
      onChatGptStatusChangedCb = cb;
    }
  };

  return {
    api,
    savedModels,
    setStatus(nextStatus: ChatGptStatus) {
      status = nextStatus;
    },
    setModels(nextModels: ChatGptModelEntry[]) {
      models = nextModels;
    },
    emitSelectedModelChanged(modelId: string) {
      onSelectedModelChangedCb?.(modelId);
    },
    emitChatGptStatusChanged() {
      onChatGptStatusChangedCb?.(status);
    }
  };
}

describe('ModelCatalogStore', () => {
  it('loads persisted model and discovered ChatGPT groups on initialize', async () => {
    const fake = createFakeModelApi({
      selectedModel: 'openrouter/free',
      status: { connected: true, hasPlanUse: true, activeAccountId: 'acct-1' },
      models: [
        { slug: 'gpt-plan-a', displayName: 'Plan Model A' },
        { slug: '   ', displayName: 'Invalid Blank' },
        { slug: 'gpt-plan-b', displayName: '' }
      ]
    });

    const store = createModelCatalogStore(fake.api);
    await store.getState().initialize();

    const state = store.getState();
    assert.equal(state.selectedModelId, 'openrouter/free');
    assert.deepEqual(state.chatGptModels, [
      { id: 'chatgpt:gpt-plan-a', label: 'Plan Model A' },
      { id: 'chatgpt:gpt-plan-b', label: 'gpt-plan-b' }
    ]);
    assert.equal(state.groupedOptions.length, 2);
    assert.equal(state.groupedOptions[0].group, 'ChatGPT Plan');
    assert.equal(state.groupedOptions[1].group, 'OpenRouter');
    assert.equal(state.resolveLabel(), 'Free model');
    assert.equal(state.resolveLabel('chatgpt:gpt-plan-a'), 'Plan Model A');
  });

  it('persists model selection and syncs external IPC updates without re-persisting', async () => {
    const fake = createFakeModelApi({
      selectedModel: 'openrouter/free',
      status: { connected: false }
    });

    const store = createModelCatalogStore(fake.api);
    await store.getState().initialize();

    await store.getState().selectModel('provider:anthropic');
    assert.equal(store.getState().selectedModelId, 'provider:anthropic');
    assert.deepEqual(fake.savedModels, ['provider:anthropic']);
    assert.equal(store.getState().resolveLabel(), 'Claude');

    fake.emitSelectedModelChanged('vendor/custom-model');
    assert.equal(store.getState().selectedModelId, 'vendor/custom-model');
    assert.deepEqual(fake.savedModels, ['provider:anthropic']);
    assert.equal(store.getState().groupedOptions[0].items[0].id, 'vendor/custom-model');
    assert.equal(store.getState().groupedOptions[0].items[0].label, 'Custom: vendor/custom-model');
  });

  it('clears ChatGPT models on sign-out and refreshes on account switch', async () => {
    const fake = createFakeModelApi({
      selectedModel: 'openrouter/free',
      status: { connected: true, hasPlanUse: true, activeAccountId: 'acct-1' },
      models: [{ slug: 'plan-one', displayName: 'Plan One' }]
    });

    const store = createModelCatalogStore(fake.api);
    await store.getState().initialize();
    assert.equal(store.getState().groupedOptions.length, 2);

    fake.setStatus({ connected: false, accounts: [] });
    fake.emitChatGptStatusChanged();
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.deepEqual(store.getState().chatGptModels, []);
    assert.equal(store.getState().groupedOptions.length, 1);
    assert.equal(store.getState().groupedOptions[0].group, null);

    fake.setStatus({ connected: true, hasPlanUse: true, activeAccountId: 'acct-2' });
    fake.setModels([{ slug: 'plan-two', displayName: 'Plan Two' }]);
    fake.emitChatGptStatusChanged();
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.deepEqual(store.getState().chatGptModels, [
      { id: 'chatgpt:plan-two', label: 'Plan Two' }
    ]);
    assert.equal(store.getState().resolveLabel('chatgpt:plan-two'), 'Plan Two');
  });

  it('discards stale discovery responses when a newer refresh or account switch occurs', async () => {
    const deferred: { resolve: ((models: ChatGptModelEntry[]) => void) | null } = { resolve: null };
    let callCount = 0;

    const api: ModelCatalogApi = {
      async getChatGptStatus() {
        return { connected: true, hasPlanUse: true, activeAccountId: 'acct-1' };
      },
      async getChatGptModels() {
        callCount += 1;
        if (callCount === 1) {
          return new Promise<ChatGptModelEntry[]>((resolve) => {
            deferred.resolve = resolve;
          });
        }
        return [{ slug: 'fresh-model', displayName: 'Fresh Model' }];
      }
    };

    const store = createModelCatalogStore(api);
    const firstPromise = store.getState().refreshChatGptModels();
    const secondPromise = store.getState().refreshChatGptModels();

    await secondPromise;
    assert.deepEqual(store.getState().chatGptModels, [
      { id: 'chatgpt:fresh-model', label: 'Fresh Model' }
    ]);

    deferred.resolve?.([{ slug: 'stale-model', displayName: 'Stale Model' }]);
    await firstPromise;

    assert.deepEqual(store.getState().chatGptModels, [
      { id: 'chatgpt:fresh-model', label: 'Fresh Model' }
    ]);
  });

  it('formats unknown chatgpt slugs and custom fallback labels deterministically', () => {
    const groups = buildGroupedModelOptions('chatgpt:unlisted-slug', []);
    assert.equal(groups[0].items[0].id, 'chatgpt:unlisted-slug');
    assert.equal(groups[0].items[0].label, 'ChatGPT: unlisted-slug');
    assert.equal(resolveModelDisplayLabel('chatgpt:unlisted-slug', []), 'ChatGPT: unlisted-slug');
    assert.equal(resolveModelDisplayLabel('', [], undefined, 'Select'), 'Select');
  });

  it('groups discovered OpenAI-compatible profiles by profile name and resolves labels', async () => {
    const fake = createFakeModelApi({ selectedModel: 'openai-compat:ollama-1:llama3.2:latest' });
    let onProfilesChangedCb: (() => void) | null = null;
    let compatCalls = 0;
    const api: ModelCatalogApi = {
      ...fake.api,
      async getOpenAiCompatModels() {
        compatCalls += 1;
        return [
          {
            profileId: 'ollama-1',
            profileName: 'Ollama',
            presetId: 'ollama',
            models: [{ id: 'llama3.2:latest', name: 'llama3.2:latest', source: 'discovered' }]
          },
          {
            profileId: 'ali-1',
            profileName: 'Alibaba Cloud Model Studio',
            presetId: 'alibaba',
            models: [{ id: 'qwen-plus', name: 'qwen-plus', source: 'manual' }]
          }
        ];
      },
      onOpenAiCompatProfilesChanged(cb) {
        onProfilesChangedCb = () => cb([]);
      }
    };

    const store = createModelCatalogStore(api);
    await store.getState().initialize();

    const groups = store.getState().groupedOptions;
    assert.equal(groups.some((g) => g.group === 'Ollama' && g.items[0].id === 'openai-compat:ollama-1:llama3.2:latest'), true);
    assert.equal(groups.some((g) => g.group === 'Alibaba Cloud Model Studio' && g.items[0].id === 'openai-compat:ali-1:qwen-plus'), true);
    assert.equal(groups.some((g) => g.group === 'OpenRouter'), true);
    assert.equal(store.getState().resolveLabel(), 'Ollama: llama3.2:latest');

    const triggerChange = onProfilesChangedCb as (() => void) | null;
    triggerChange?.();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(compatCalls >= 2, true);
  });

  it('groups connected Direct BYOK providers, resolves labels, and refreshes on direct-byok-changed', async () => {
    const fake = createFakeModelApi({ selectedModel: 'anthropic:claude-sonnet-5' });
    let onDirectChangedCb: (() => void) | null = null;
    let directCalls = 0;

    const api: ModelCatalogApi = {
      ...fake.api,
      async getDirectByokModels() {
        directCalls += 1;
        return [
          {
            providerId: 'openai',
            providerLabel: 'OpenAI',
            models: [{ id: 'gpt-4o', name: 'gpt-4o', source: 'discovered' }]
          },
          {
            providerId: 'anthropic',
            providerLabel: 'Anthropic',
            models: [{ id: 'claude-sonnet-5', name: 'Claude Sonnet 5', source: 'curated' }]
          }
        ];
      },
      onDirectByokChanged(cb) {
        onDirectChangedCb = () => cb();
      }
    };

    const store = createModelCatalogStore(api);
    await store.getState().initialize();

    const groups = store.getState().groupedOptions;
    assert.equal(groups.some((g) => g.group === 'OpenAI' && g.items[0].id === 'openai:gpt-4o'), true);
    assert.equal(groups.some((g) => g.group === 'Anthropic' && g.items[0].id === 'anthropic:claude-sonnet-5'), true);
    assert.equal(groups.some((g) => g.group === 'OpenRouter'), true);
    assert.equal(store.getState().resolveLabel(), 'Anthropic: Claude Sonnet 5');
    assert.equal(store.getState().resolveLabel('google:gemini-2.5-pro'), 'Google Gemini: gemini-2.5-pro');

    const triggerChange = onDirectChangedCb as (() => void) | null;
    triggerChange?.();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(directCalls >= 2, true);
  });
});
