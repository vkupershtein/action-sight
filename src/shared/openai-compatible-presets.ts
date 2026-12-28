export type OpenAiCompatiblePresetId =
  | 'ollama'
  | 'lmstudio'
  | 'llamacpp'
  | 'alibaba'
  | 'xai'
  | 'deepseek'
  | 'custom';

export type AlibabaRegion = 'intl' | 'cn' | 'us';

export type AlibabaSearchStrategy = 'turbo' | 'max' | 'agent';

export type OpenAiCompatiblePresetGroup = 'cloud' | 'local' | 'custom';

export interface OpenAiCompatiblePresetMeta {
  id: OpenAiCompatiblePresetId;
  label: string;
  defaultName: string;
  group: OpenAiCompatiblePresetGroup;
  defaultBaseUrl: string;
  apiKeyRequired: boolean;
  apiKeyPlaceholder: string;
  supportsNativeWebSearch: boolean;
  supportsStreamUsage: boolean;
}

export const OPENAI_COMPAT_MODEL_PREFIX = 'openai-compat:';

export const ALIBABA_REGION_URLS: Record<AlibabaRegion, string> = {
  intl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  cn: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  us: 'https://dashscope-us.aliyuncs.com/compatible-mode/v1'
};

export const ALIBABA_REGION_LABELS: Record<AlibabaRegion, string> = {
  intl: 'International (Singapore)',
  cn: 'China Mainland (Beijing)',
  us: 'US (Virginia)'
};

export const ALIBABA_SEARCH_STRATEGIES: readonly AlibabaSearchStrategy[] = ['turbo', 'max', 'agent'] as const;

export const OPENAI_COMPATIBLE_PRESETS: readonly OpenAiCompatiblePresetMeta[] = [
  {
    id: 'alibaba',
    label: 'Alibaba Cloud Model Studio',
    defaultName: 'Alibaba Cloud Model Studio',
    group: 'cloud',
    defaultBaseUrl: ALIBABA_REGION_URLS.intl,
    apiKeyRequired: true,
    apiKeyPlaceholder: 'sk-...',
    supportsNativeWebSearch: true,
    supportsStreamUsage: true
  },
  {
    id: 'xai',
    label: 'xAI (Grok)',
    defaultName: 'xAI (Grok)',
    group: 'cloud',
    defaultBaseUrl: 'https://api.x.ai/v1',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'xai-...',
    supportsNativeWebSearch: false,
    supportsStreamUsage: true
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    defaultName: 'DeepSeek',
    group: 'cloud',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'sk-...',
    supportsNativeWebSearch: false,
    supportsStreamUsage: true
  },
  {
    id: 'ollama',
    label: 'Ollama',
    defaultName: 'Ollama',
    group: 'local',
    defaultBaseUrl: 'http://localhost:11434/v1',
    apiKeyRequired: false,
    apiKeyPlaceholder: 'Optional',
    supportsNativeWebSearch: false,
    supportsStreamUsage: true
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    defaultName: 'LM Studio',
    group: 'local',
    defaultBaseUrl: 'http://localhost:1234/v1',
    apiKeyRequired: false,
    apiKeyPlaceholder: 'Optional',
    supportsNativeWebSearch: false,
    supportsStreamUsage: true
  },
  {
    id: 'llamacpp',
    label: 'llama.cpp',
    defaultName: 'llama.cpp',
    group: 'local',
    defaultBaseUrl: 'http://localhost:8080/v1',
    apiKeyRequired: false,
    apiKeyPlaceholder: 'Optional',
    supportsNativeWebSearch: false,
    supportsStreamUsage: true
  },
  {
    id: 'custom',
    label: 'Custom OpenAI-Compatible Endpoint',
    defaultName: 'Custom Endpoint',
    group: 'custom',
    defaultBaseUrl: '',
    apiKeyRequired: false,
    apiKeyPlaceholder: 'Optional API key',
    supportsNativeWebSearch: false,
    supportsStreamUsage: false
  }
] as const;

const PRESET_MAP = new Map<OpenAiCompatiblePresetId, OpenAiCompatiblePresetMeta>(
  OPENAI_COMPATIBLE_PRESETS.map((preset) => [preset.id, preset])
);

/**
 * Look up preset metadata by identifier, falling back to custom when unknown.
 * @param presetId Preset identifier.
 * @returns Matching preset metadata.
 */
export function getOpenAiCompatiblePreset(presetId: string): OpenAiCompatiblePresetMeta {
  return PRESET_MAP.get(presetId as OpenAiCompatiblePresetId) ?? PRESET_MAP.get('custom')!;
}

/**
 * Resolve the Alibaba Cloud Model Studio base URL for a given region.
 * @param region Region key.
 * @returns Normalized base URL.
 */
export function resolveAlibabaBaseUrl(region: AlibabaRegion = 'intl'): string {
  return ALIBABA_REGION_URLS[region] ?? ALIBABA_REGION_URLS.intl;
}

/**
 * Determine whether a model identifier targets an OpenAI-compatible profile.
 * @param modelId Model identifier to inspect.
 * @returns True when the model uses the openai-compat: prefix.
 */
export function isOpenAiCompatibleModelId(modelId: unknown): boolean {
  return typeof modelId === 'string' && modelId.startsWith(OPENAI_COMPAT_MODEL_PREFIX);
}

/**
 * Format a full OpenAI-compatible model identifier from profile and model IDs.
 * @param profileId Saved endpoint profile identifier.
 * @param modelId Provider model identifier.
 * @returns Formatted model identifier.
 */
export function formatOpenAiCompatModelId(profileId: string, modelId: string): string {
  return `${OPENAI_COMPAT_MODEL_PREFIX}${profileId}:${modelId}`;
}

/**
 * Parse an openai-compat:<profileId>:<modelId> identifier while preserving colons inside modelId.
 * @param fullModelId Full model identifier.
 * @returns Parsed profileId and modelId, or null when invalid.
 */
export function parseOpenAiCompatModelId(fullModelId: unknown): { profileId: string; modelId: string } | null {
  if (typeof fullModelId !== 'string' || !fullModelId.startsWith(OPENAI_COMPAT_MODEL_PREFIX)) {
    return null;
  }

  const remainder = fullModelId.slice(OPENAI_COMPAT_MODEL_PREFIX.length);
  const separatorIndex = remainder.indexOf(':');
  if (separatorIndex <= 0) {
    return null;
  }

  const profileId = remainder.slice(0, separatorIndex).trim();
  const modelId = remainder.slice(separatorIndex + 1).trim();
  if (!profileId || !modelId) {
    return null;
  }

  return { profileId, modelId };
}
