import { createStore, type StoreApi } from 'zustand/vanilla';
import {
  formatDirectByokModelId,
  getDirectByokProviderMeta,
  isDirectByokModelId,
  parseDirectByokModelId
} from '../../shared/direct-byok-providers';
import {
  formatOpenAiCompatModelId,
  isOpenAiCompatibleModelId,
  parseOpenAiCompatModelId
} from '../../shared/openai-compatible-presets';
import { MODEL_OPTIONS } from '../config/model-options';
import type {
  ChatGptModelEntry,
  ChatGptStatus,
  DirectByokProviderModels,
  DirectByokStatusMap,
  LlmSettings,
  OpenAiCompatProfile,
  OpenAiCompatProfileModels
} from '../../types/electron-api';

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
  getOpenAiCompatModels?: () => Promise<OpenAiCompatProfileModels[] | null | undefined>;
  getDirectByokModels?: () => Promise<DirectByokProviderModels[] | null | undefined>;
  onSelectedModelChanged?: (callback: (modelId: string) => void) => void;
  onChatGptStatusChanged?: (callback: (status?: ChatGptStatus) => void) => void;
  onOpenAiCompatProfilesChanged?: (callback: (profiles?: OpenAiCompatProfile[]) => void) => void;
  onDirectByokChanged?: (callback: (status?: DirectByokStatusMap) => void) => void;
  onModelsUpdated?: (callback: (payload?: { provider?: 'chatgpt' | 'direct-byok' | 'openai-compat' }) => void) => void;
}

export interface SelectModelOptions {
  persist?: boolean;
}

export interface ModelCatalogState {
  selectedModelId: string;
  chatGptModels: ModelOption[];
  directByokGroups: ModelOptionGroup[];
  openAiCompatGroups: ModelOptionGroup[];
  groupedOptions: ModelOptionGroup[];
  initialize: () => Promise<void>;
  refreshChatGptModels: () => Promise<ModelOption[]>;
  refreshDirectByokModels: () => Promise<ModelOptionGroup[]>;
  refreshOpenAiCompatModels: () => Promise<ModelOptionGroup[]>;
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
  openAiCompatGroups: ModelOptionGroup[] = [],
  directByokGroups: ModelOptionGroup[] = []
): ModelOptionGroup[] {
  const normalizedCurrent = String(currentModelId || '').trim();
  const options: ModelOptionGroup[] = [];
  const validDirectGroups = directByokGroups.filter((group) => group.items.length > 0);
  const validCompatGroups = openAiCompatGroups.filter((group) => group.items.length > 0);
  const hasProviderGroups = chatGptModels.length > 0 || validDirectGroups.length > 0 || validCompatGroups.length > 0;

  if (hasProviderGroups) {
    if (chatGptModels.length > 0) {
      options.push({ group: 'ChatGPT Plan', items: [...chatGptModels] });
    }
    for (const directGroup of validDirectGroups) {
      options.push({ group: directGroup.group, items: [...directGroup.items] });
    }
    for (const compatGroup of validCompatGroups) {
      options.push({ group: compatGroup.group, items: [...compatGroup.items] });
    }
    options.push({ group: 'OpenRouter', items: [...baseModels] });
  } else {
    options.push({ group: null, items: [...baseModels] });
  }

  const knownIds = new Set<string>([
    ...chatGptModels.map((model) => model.id),
    ...validDirectGroups.flatMap((group) => group.items.map((model) => model.id)),
    ...validCompatGroups.flatMap((group) => group.items.map((model) => model.id)),
    ...baseModels.map((model) => model.id)
  ]);

  if (normalizedCurrent && !knownIds.has(normalizedCurrent)) {
    let customLabel = `Custom: ${normalizedCurrent}`;
    if (normalizedCurrent.startsWith('chatgpt:')) {
      customLabel = `ChatGPT: ${normalizedCurrent.slice('chatgpt:'.length)}`;
    } else if (isDirectByokModelId(normalizedCurrent)) {
      const parsed = parseDirectByokModelId(normalizedCurrent);
      const meta = parsed ? getDirectByokProviderMeta(parsed.providerId) : undefined;
      customLabel = parsed ? `${meta?.label || parsed.providerId}: ${parsed.modelId}` : normalizedCurrent;
    } else if (isOpenAiCompatibleModelId(normalizedCurrent)) {
      const parsed = parseOpenAiCompatModelId(normalizedCurrent);
      customLabel = parsed ? parsed.modelId : normalizedCurrent;
    }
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
  emptyFallback = 'Select Model',
  openAiCompatGroups: ModelOptionGroup[] = [],
  directByokGroups: ModelOptionGroup[] = []
): string {
  const normalizedModelId = String(modelId || '').trim();
  if (!normalizedModelId) {
    return emptyFallback;
  }

  const discoveredMatch = chatGptModels.find((item) => item.id === normalizedModelId);
  if (discoveredMatch) {
    return discoveredMatch.label;
  }

  for (const group of directByokGroups) {
    const directMatch = group.items.find((item) => item.id === normalizedModelId);
    if (directMatch) {
      return group.group ? `${group.group}: ${directMatch.label}` : directMatch.label;
    }
  }

  for (const group of openAiCompatGroups) {
    const compatMatch = group.items.find((item) => item.id === normalizedModelId);
    if (compatMatch) {
      return group.group ? `${group.group}: ${compatMatch.label}` : compatMatch.label;
    }
  }

  const baseMatch = baseModels.find((item) => item.id === normalizedModelId);
  if (baseMatch) {
    return baseMatch.label;
  }

  if (normalizedModelId.startsWith('chatgpt:')) {
    return `ChatGPT: ${normalizedModelId.slice('chatgpt:'.length)}`;
  }

  if (isDirectByokModelId(normalizedModelId)) {
    const parsed = parseDirectByokModelId(normalizedModelId);
    const meta = parsed ? getDirectByokProviderMeta(parsed.providerId) : undefined;
    return parsed ? `${meta?.label || parsed.providerId}: ${parsed.modelId}` : normalizedModelId;
  }

  if (isOpenAiCompatibleModelId(normalizedModelId)) {
    const parsed = parseOpenAiCompatModelId(normalizedModelId);
    return parsed ? parsed.modelId : normalizedModelId;
  }

  return normalizedModelId;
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
 * Normalize discovered Direct BYOK provider model results into grouped ModelOptionGroups.
 * @param {DirectByokProviderModels[] | null | undefined} providerResults - Raw provider model results from IPC.
 * @returns {ModelOptionGroup[]}
 */
function normalizeDirectByokGroups(
  providerResults: DirectByokProviderModels[] | null | undefined
): ModelOptionGroup[] {
  if (!Array.isArray(providerResults)) {
    return [];
  }

  return providerResults
    .filter((entry) => typeof entry?.providerId === 'string' && Array.isArray(entry?.models) && entry.models.length > 0)
    .map((entry) => ({
      group: entry.providerLabel || getDirectByokProviderMeta(entry.providerId)?.label || entry.providerId,
      items: entry.models
        .filter((model) => typeof model?.id === 'string' && model.id.trim().length > 0)
        .map((model) => ({
          id: formatDirectByokModelId(entry.providerId, model.id),
          label: model.name || model.id
        }))
    }))
    .filter((group) => group.items.length > 0);
}

/**
 * Normalize discovered OpenAI-compatible profile results into grouped ModelOptionGroups.
 * @param {OpenAiCompatProfileModels[] | null | undefined} profileResults - Raw profile model results from IPC.
 * @returns {ModelOptionGroup[]}
 */
function normalizeOpenAiCompatGroups(
  profileResults: OpenAiCompatProfileModels[] | null | undefined
): ModelOptionGroup[] {
  if (!Array.isArray(profileResults)) {
    return [];
  }

  return profileResults
    .filter((entry) => typeof entry?.profileId === 'string' && Array.isArray(entry?.models) && entry.models.length > 0)
    .map((entry) => ({
      group: entry.profileName || entry.profileId,
      items: entry.models
        .filter((model) => typeof model?.id === 'string' && model.id.trim().length > 0)
        .map((model) => ({
          id: formatOpenAiCompatModelId(entry.profileId, model.id),
          label: model.name || model.id
        }))
    }))
    .filter((group) => group.items.length > 0);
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
  let directByokDiscoveryGeneration = 0;
  let compatDiscoveryGeneration = 0;
  let subscribed = false;
  let disposed = false;

  return createStore<ModelCatalogState>((set, get) => ({
    selectedModelId: '',
    chatGptModels: [],
    directByokGroups: [],
    openAiCompatGroups: [],
    groupedOptions: buildGroupedModelOptions('', [], baseModels, [], []),

    async refreshDirectByokModels(): Promise<ModelOptionGroup[]> {
      const generation = ++directByokDiscoveryGeneration;
      try {
        const rawGroups = await api.getDirectByokModels?.();
        if (disposed || generation !== directByokDiscoveryGeneration) {
          return get().directByokGroups;
        }
        const normalized = normalizeDirectByokGroups(rawGroups);
        set((state) => ({
          directByokGroups: normalized,
          groupedOptions: buildGroupedModelOptions(
            state.selectedModelId,
            state.chatGptModels,
            baseModels,
            state.openAiCompatGroups,
            normalized
          )
        }));
        return normalized;
      } catch {
        if (!disposed && generation === directByokDiscoveryGeneration) {
          set((state) => ({
            directByokGroups: [],
            groupedOptions: buildGroupedModelOptions(
              state.selectedModelId,
              state.chatGptModels,
              baseModels,
              state.openAiCompatGroups,
              []
            )
          }));
        }
        return [];
      }
    },

    async refreshOpenAiCompatModels(): Promise<ModelOptionGroup[]> {
      const generation = ++compatDiscoveryGeneration;
      try {
        const rawGroups = await api.getOpenAiCompatModels?.();
        if (disposed || generation !== compatDiscoveryGeneration) {
          return get().openAiCompatGroups;
        }
        const normalized = normalizeOpenAiCompatGroups(rawGroups);
        set((state) => ({
          openAiCompatGroups: normalized,
          groupedOptions: buildGroupedModelOptions(
            state.selectedModelId,
            state.chatGptModels,
            baseModels,
            normalized,
            state.directByokGroups
          )
        }));
        return normalized;
      } catch {
        if (!disposed && generation === compatDiscoveryGeneration) {
          set((state) => ({
            openAiCompatGroups: [],
            groupedOptions: buildGroupedModelOptions(
              state.selectedModelId,
              state.chatGptModels,
              baseModels,
              [],
              state.directByokGroups
            )
          }));
        }
        return [];
      }
    },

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
              groupedOptions: buildGroupedModelOptions(
                state.selectedModelId,
                [],
                baseModels,
                state.openAiCompatGroups,
                state.directByokGroups
              )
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
              state.openAiCompatGroups,
              state.directByokGroups
            )
          }));
          return normalized;
        }
      } catch {
        if (!disposed && generation === discoveryGeneration) {
          set((state) => ({
            chatGptModels: [],
            groupedOptions: buildGroupedModelOptions(
              state.selectedModelId,
              [],
              baseModels,
              state.openAiCompatGroups,
              state.directByokGroups
            )
          }));
        }
        return [];
      }

      if (disposed || generation !== discoveryGeneration) {
        return get().chatGptModels;
      }

      set((state) => ({
        chatGptModels: [],
        groupedOptions: buildGroupedModelOptions(
          state.selectedModelId,
          [],
          baseModels,
          state.openAiCompatGroups,
          state.directByokGroups
        )
      }));
      return [];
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
          state.openAiCompatGroups,
          state.directByokGroups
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
          state.openAiCompatGroups,
          state.directByokGroups
        )
      }));
    },

    resolveLabel(modelId?: string, emptyFallback = 'Select Model'): string {
      const state = get();
      const targetId = modelId === undefined ? state.selectedModelId : modelId;
      return resolveModelDisplayLabel(
        targetId,
        state.chatGptModels,
        baseModels,
        emptyFallback,
        state.openAiCompatGroups,
        state.directByokGroups
      );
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
            state.openAiCompatGroups,
            state.directByokGroups
          )
        }));
      }

      await Promise.all([
        get().refreshChatGptModels(),
        get().refreshDirectByokModels(),
        get().refreshOpenAiCompatModels()
      ]);

      if (!subscribed && !disposed) {
        subscribed = true;
        api.onChatGptStatusChanged?.(() => {
          if (!disposed) {
            void get().refreshChatGptModels();
          }
        });
        api.onDirectByokChanged?.(() => {
          if (!disposed) {
            void get().refreshDirectByokModels();
          }
        });
        api.onOpenAiCompatProfilesChanged?.(() => {
          if (!disposed) {
            void get().refreshOpenAiCompatModels();
          }
        });
        api.onSelectedModelChanged?.((modelId: string) => {
          get().applyExternalModelChange(modelId);
        });
        api.onModelsUpdated?.((payload) => {
          if (disposed) {
            return;
          }
          const provider = payload?.provider;
          if (!provider || provider === 'chatgpt') {
            void get().refreshChatGptModels();
          }
          if (!provider || provider === 'direct-byok') {
            void get().refreshDirectByokModels();
          }
          if (!provider || provider === 'openai-compat') {
            void get().refreshOpenAiCompatModels();
          }
        });
      }
    },

    dispose(): void {
      disposed = true;
    }
  }));
}
