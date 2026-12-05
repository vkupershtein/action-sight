import { createStore, type StoreApi } from 'zustand/vanilla';
import { MODEL_OPTIONS } from '../config/model-options';
import {
  buildOpenAiCompatibleModelId,
  isOpenAiCompatibleModelId,
  OPENAI_COMPATIBLE_PROVIDER_LABEL,
  stripOpenAiCompatiblePrefix
} from '../../shared/openai-compatible';
import type { ChatGptModelEntry, ChatGptStatus, LlmSettings } from '../../types/electron-api';

export interface ModelOption {
  id: string;
  label: string;
  badge?: string;
}

export interface ModelOptionGroup {
  group: string | null;
  items: ModelOption[];
}

export interface ModelCatalogApi {
  getLlmSettings?: () => Promise<LlmSettings | null | undefined>;
  setSelectedModel?: (modelId: string) => Promise<unknown>;
  getChatGptStatus?: () => Promise<ChatGptStatus | null | undefined>;
  getChatGptModels?: () => Promise<ChatGptModelEntry[] | null | undefined>;
  getOpenAiCompatibleConfig?: () => Promise<{ baseUrl?: string | null; model?: string | null } | null | undefined>;
  onOpenAiCompatibleConfigChanged?: (callback: () => void) => void;
  onSelectedModelChanged?: (callback: (modelId: string) => void) => void;
  onChatGptStatusChanged?: (callback: (status?: ChatGptStatus) => void) => void;
}

export interface SelectModelOptions {
  persist?: boolean;
}

export interface ModelCatalogState {
  selectedModelId: string;
  chatGptModels: ModelOption[];
  customEndpointModels: ModelOption[];
  groupedOptions: ModelOptionGroup[];
  initialize: () => Promise<void>;
  refreshChatGptModels: () => Promise<ModelOption[]>;
  refreshCustomEndpointModels: () => Promise<ModelOption[]>;
  selectModel: (modelId: string, options?: SelectModelOptions) => Promise<void>;
  applyExternalModelChange: (modelId: string) => void;
  resolveLabel: (modelId?: string, emptyFallback?: string) => string;
  dispose: () => void;
}

export type ModelCatalogStore = StoreApi<ModelCatalogState>;

/**
 * Build grouped model options from discovered ChatGPT models, OpenRouter defaults, and an optional custom current ID.
 * @param {string} currentModelId - Currently selected model identifier.
 * @param {ModelOption[]} chatGptModels - Discovered ChatGPT Plan models.
 * @param {ModelOption[]} baseModels - Base OpenRouter provider options.
 * @returns {ModelOptionGroup[]}
 */
export function buildGroupedModelOptions(
  currentModelId: string,
  chatGptModels: ModelOption[],
  baseModels: ModelOption[] = MODEL_OPTIONS,
  customEndpointModels: ModelOption[] = []
): ModelOptionGroup[] {
  const normalizedCurrent = String(currentModelId || '').trim();
  const options: ModelOptionGroup[] = [];

  if (chatGptModels.length > 0) {
    options.push({ group: 'ChatGPT Plan', items: [...chatGptModels] });
    options.push({ group: 'OpenRouter', items: [...baseModels] });
  } else {
    options.push({ group: null, items: [...baseModels] });
  }

  if (customEndpointModels.length > 0) {
    options.push({ group: OPENAI_COMPATIBLE_PROVIDER_LABEL, items: [...customEndpointModels] });
  }

  const knownIds = new Set<string>([
    ...chatGptModels.map((model) => model.id),
    ...baseModels.map((model) => model.id),
    ...customEndpointModels.map((model) => model.id)
  ]);

  if (normalizedCurrent && !knownIds.has(normalizedCurrent)) {
    const customLabel = normalizedCurrent.startsWith('chatgpt:')
      ? `ChatGPT: ${normalizedCurrent.slice('chatgpt:'.length)}`
      : isOpenAiCompatibleModelId(normalizedCurrent)
        ? stripOpenAiCompatiblePrefix(normalizedCurrent)
        : `Custom: ${normalizedCurrent}`;
    options[0].items = [{ id: normalizedCurrent, label: customLabel }, ...options[0].items];
  }

  return options;
}

/**
 * Resolve a display label for one model identifier against discovered ChatGPT models and base options.
 * @param {string} modelId - Model identifier.
 * @param {ModelOption[]} chatGptModels - Discovered ChatGPT Plan models.
 * @param {ModelOption[]} baseModels - Base OpenRouter provider options.
 * @param {string} emptyFallback - Label returned when modelId is empty.
 * @returns {string}
 */
export function resolveModelDisplayLabel(
  modelId: string,
  chatGptModels: ModelOption[],
  baseModels: ModelOption[] = MODEL_OPTIONS,
  emptyFallback = 'Select Model'
): string {
  const normalizedModelId = String(modelId || '').trim();
  if (!normalizedModelId) {
    return emptyFallback;
  }

  const discoveredMatch = chatGptModels.find((item) => item.id === normalizedModelId);
  if (discoveredMatch) {
    return discoveredMatch.label;
  }

  const baseMatch = baseModels.find((item) => item.id === normalizedModelId);
  if (baseMatch) {
    return baseMatch.label;
  }

  if (normalizedModelId.startsWith('chatgpt:')) {
    return `ChatGPT: ${normalizedModelId.slice('chatgpt:'.length)}`;
  }

  if (isOpenAiCompatibleModelId(normalizedModelId)) {
    return stripOpenAiCompatiblePrefix(normalizedModelId);
  }

  return normalizedModelId;
}

/**
 * Normalize raw OpenAI-compatible model names into renderer model options.
 * @param {string[] | null | undefined} models - Model identifiers returned by IPC.
 * @returns {ModelOption[]}
 */
function normalizeCustomEndpointModels(models: string[] | null | undefined): ModelOption[] {
  if (!Array.isArray(models)) {
    return [];
  }

  return models
    .map((model) => (typeof model === 'string' ? model.trim() : ''))
    .filter((model) => model.length > 0)
    .map((model) => ({ id: buildOpenAiCompatibleModelId(model), label: model }));
}

/**
 * Normalize raw ChatGPT discovery entries into renderer model options.
 * @param {ChatGptModelEntry[] | null | undefined} models - Raw model entries from IPC.
 * @returns {ModelOption[]}
 */
function normalizeChatGptModels(models: ChatGptModelEntry[] | null | undefined): ModelOption[] {
  if (!Array.isArray(models)) {
    return [];
  }

  return models
    .filter((model) => typeof model?.slug === 'string' && model.slug.trim().length > 0)
    .map((model) => ({
      id: `chatgpt:${model.slug}`,
      label: model.displayName || model.slug
    }));
}

/**
 * Check whether a ChatGPT status snapshot authorizes plan-use model discovery.
 * @param {ChatGptStatus | null | undefined} status - Status returned by IPC.
 * @returns {boolean}
 */
function hasPlanDiscoveryAccess(status: ChatGptStatus | null | undefined): boolean {
  return Boolean(status?.connected && (status.hasPlanUse || status.hasDirectUseGrant));
}

/**
 * Create a framework-agnostic Model Catalog store behind an injected ElectronAPI seam.
 * @param {ModelCatalogApi} api - Injected IPC adapter.
 * @param {ModelOption[]} baseModels - Static OpenRouter model options.
 * @returns {ModelCatalogStore}
 */
export function createModelCatalogStore(
  api: ModelCatalogApi,
  baseModels: ModelOption[] = MODEL_OPTIONS
): ModelCatalogStore {
  let discoveryGeneration = 0;
  let subscribed = false;
  let disposed = false;

  return createStore<ModelCatalogState>((set, get) => ({
    selectedModelId: '',
    chatGptModels: [],
    customEndpointModels: [],
    groupedOptions: buildGroupedModelOptions('', [], baseModels),

    async refreshChatGptModels(): Promise<ModelOption[]> {
      const generation = ++discoveryGeneration;
      try {
        const status = await api.getChatGptStatus?.();
        if (hasPlanDiscoveryAccess(status)) {
          const rawModels = await api.getChatGptModels?.();
          const currentStatus = await api.getChatGptStatus?.();
          if (disposed || generation !== discoveryGeneration) {
            return get().chatGptModels;
          }
          const initialAccount = status?.activeAccountId ?? status?.accountId ?? null;
          const currentAccount = currentStatus?.activeAccountId ?? currentStatus?.accountId ?? null;
          if (!currentStatus?.connected || currentAccount !== initialAccount) {
            set((state) => ({
              chatGptModels: [],
              groupedOptions: buildGroupedModelOptions(state.selectedModelId, [], baseModels, state.customEndpointModels)
            }));
            return [];
          }
          const normalized = normalizeChatGptModels(rawModels);
          set((state) => ({
            chatGptModels: normalized,
            groupedOptions: buildGroupedModelOptions(
              state.selectedModelId,
              normalized,
              baseModels,
              state.customEndpointModels
            )
          }));
          return normalized;
        }
      } catch {
        if (!disposed && generation === discoveryGeneration) {
          set((state) => ({
            chatGptModels: [],
            groupedOptions: buildGroupedModelOptions(state.selectedModelId, [], baseModels, state.customEndpointModels)
          }));
        }
        return [];
      }

      if (disposed || generation !== discoveryGeneration) {
        return get().chatGptModels;
      }

      set((state) => ({
        chatGptModels: [],
        groupedOptions: buildGroupedModelOptions(state.selectedModelId, [], baseModels, state.customEndpointModels)
      }));
      return [];
    },

    async refreshCustomEndpointModels(): Promise<ModelOption[]> {
      if (!api.getOpenAiCompatibleConfig) {
        return get().customEndpointModels;
      }

      try {
        const config = await api.getOpenAiCompatibleConfig();
        if (disposed) {
          return get().customEndpointModels;
        }

        const baseUrl = typeof config?.baseUrl === 'string' ? config.baseUrl.trim() : '';
        const model = typeof config?.model === 'string' ? config.model.trim() : '';
        const normalized = baseUrl && model ? normalizeCustomEndpointModels([model]) : [];

        set((state) => ({
          customEndpointModels: normalized,
          groupedOptions: buildGroupedModelOptions(
            state.selectedModelId,
            state.chatGptModels,
            baseModels,
            normalized
          )
        }));
        return normalized;
      } catch {
        return get().customEndpointModels;
      }
    },

    async selectModel(modelId: string, options: SelectModelOptions = {}): Promise<void> {
      const normalizedModelId = String(modelId || '').trim();
      if (!normalizedModelId || disposed) {
        return;
      }

      set((state) => ({
        selectedModelId: normalizedModelId,
        groupedOptions: buildGroupedModelOptions(
          normalizedModelId,
          state.chatGptModels,
          baseModels,
          state.customEndpointModels
        )
      }));

      if (options.persist === false) {
        return;
      }

      try {
        await api.setSelectedModel?.(normalizedModelId);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn('[ModelCatalog] Failed to persist selected model:', message);
      }
    },

    applyExternalModelChange(modelId: string): void {
      const normalizedModelId = String(modelId || '').trim();
      if (disposed || !normalizedModelId || normalizedModelId === get().selectedModelId) {
        return;
      }

      set((state) => ({
        selectedModelId: normalizedModelId,
        groupedOptions: buildGroupedModelOptions(
          normalizedModelId,
          state.chatGptModels,
          baseModels,
          state.customEndpointModels
        )
      }));
    },

    resolveLabel(modelId?: string, emptyFallback = 'Select Model'): string {
      const state = get();
      const targetId = modelId === undefined ? state.selectedModelId : modelId;
      return resolveModelDisplayLabel(targetId, state.chatGptModels, baseModels, emptyFallback);
    },

    async initialize(): Promise<void> {
      if (disposed) {
        return;
      }

      let persistedModelId = '';
      try {
        const settings = await api.getLlmSettings?.();
        persistedModelId = String(settings?.selectedModel || '').trim();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn('[ModelCatalog] Failed to load selected model:', message);
      }

      if (disposed) {
        return;
      }

      if (persistedModelId) {
        set((state) => ({
          selectedModelId: persistedModelId,
          groupedOptions: buildGroupedModelOptions(
            persistedModelId,
            state.chatGptModels,
            baseModels,
            state.customEndpointModels
          )
        }));
      }

      await get().refreshChatGptModels();
      await get().refreshCustomEndpointModels();

      if (!subscribed && !disposed) {
        subscribed = true;
        api.onChatGptStatusChanged?.(() => {
          if (!disposed) {
            void get().refreshChatGptModels();
          }
        });
        api.onOpenAiCompatibleConfigChanged?.(() => {
          if (!disposed) {
            void get().refreshCustomEndpointModels();
          }
        });
        api.onSelectedModelChanged?.((modelId: string) => {
          get().applyExternalModelChange(modelId);
        });
      }
    },

    dispose(): void {
      disposed = true;
    }
  }));
}
