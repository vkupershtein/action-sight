export type DirectByokProviderId = 'openai' | 'anthropic' | 'google';

export interface DirectByokModelEntry {
  id: string;
  name: string;
  source: 'discovered' | 'curated';
}

export interface DirectByokProviderMeta {
  id: DirectByokProviderId;
  label: string;
  defaultName: string;
  prefix: string;
  apiKeyPlaceholder: string;
  curatedModels: readonly DirectByokModelEntry[];
}

export interface RawDiscoveredModelInput {
  id: string;
  name?: string;
  supportedGenerationMethods?: string[];
}

export const DIRECT_BYOK_PROVIDERS: readonly DirectByokProviderMeta[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    defaultName: 'OpenAI',
    prefix: 'openai:',
    apiKeyPlaceholder: 'sk-...',
    curatedModels: [
      { id: 'gpt-5.6-terra', name: 'gpt-5.6-terra', source: 'curated' },
      { id: 'gpt-5.6-sol', name: 'gpt-5.6-sol', source: 'curated' },
      { id: 'gpt-4o', name: 'gpt-4o', source: 'curated' },
      { id: 'gpt-4o-mini', name: 'gpt-4o-mini', source: 'curated' },
      { id: 'o3-mini', name: 'o3-mini', source: 'curated' }
    ]
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    defaultName: 'Anthropic',
    prefix: 'anthropic:',
    apiKeyPlaceholder: 'sk-ant-...',
    curatedModels: [
      { id: 'claude-sonnet-5', name: 'claude-sonnet-5', source: 'curated' },
      { id: 'claude-opus-5', name: 'claude-opus-5', source: 'curated' },
      { id: 'claude-sonnet-4-5', name: 'claude-sonnet-4-5', source: 'curated' },
      { id: 'claude-haiku-4-5', name: 'claude-haiku-4-5', source: 'curated' }
    ]
  },
  {
    id: 'google',
    label: 'Google Gemini',
    defaultName: 'Google Gemini',
    prefix: 'google:',
    apiKeyPlaceholder: 'AIza...',
    curatedModels: [
      { id: 'gemini-3.5-flash-lite', name: 'gemini-3.5-flash-lite', source: 'curated' },
      { id: 'gemini-3.6-flash', name: 'gemini-3.6-flash', source: 'curated' },
      { id: 'gemini-2.5-pro', name: 'gemini-2.5-pro', source: 'curated' },
      { id: 'gemini-2.5-flash', name: 'gemini-2.5-flash', source: 'curated' }
    ]
  }
] as const;

const PROVIDER_META_MAP = new Map<DirectByokProviderId, DirectByokProviderMeta>(
  DIRECT_BYOK_PROVIDERS.map((meta) => [meta.id, meta])
);

const OPENAI_CHAT_PREFIXES = ['gpt-', 'o1', 'o3', 'o4', 'chatgpt-'];
const OPENAI_EXCLUDED_SUBSTRINGS = [
  'embedding',
  'whisper',
  'tts',
  'dall-e',
  'gpt-image',
  'moderation',
  'realtime',
  'audio',
  'transcribe',
  'search-preview',
  'babbage',
  'davinci',
  'ada',
  'curie',
  'instruct'
];

const GOOGLE_EXCLUDED_SUBSTRINGS = [
  'embedding',
  'imagen',
  'veo',
  'aqa',
  'gemma-',
  'tts',
  'robotics',
  'computer-use'
];

/**
 * Look up metadata for a direct BYOK provider identifier.
 * @param providerId Direct BYOK provider identifier.
 * @returns Matching metadata or undefined when unknown.
 */
export function getDirectByokProviderMeta(providerId: string): DirectByokProviderMeta | undefined {
  return PROVIDER_META_MAP.get(providerId as DirectByokProviderId);
}

/**
 * Determine whether a string is a supported direct BYOK provider identifier.
 * @param value Candidate provider identifier.
 * @returns True if value is openai, anthropic, or google.
 */
export function isDirectByokProviderId(value: unknown): value is DirectByokProviderId {
  return typeof value === 'string' && PROVIDER_META_MAP.has(value as DirectByokProviderId);
}

/**
 * Determine whether a model identifier targets a direct BYOK provider (openai:, anthropic:, google:).
 * @param modelId Model identifier to inspect.
 * @returns True when the model uses a direct BYOK prefix.
 */
export function isDirectByokModelId(modelId: unknown): boolean {
  if (typeof modelId !== 'string') {
    return false;
  }
  return (
    modelId.startsWith('openai:') ||
    modelId.startsWith('anthropic:') ||
    modelId.startsWith('google:')
  );
}

/**
 * Format a full direct BYOK model identifier from provider and model IDs.
 * @param providerId Direct BYOK provider identifier.
 * @param modelId Provider model identifier.
 * @returns Formatted model identifier.
 */
export function formatDirectByokModelId(providerId: DirectByokProviderId, modelId: string): string {
  return `${providerId}:${modelId}`;
}

/**
 * Parse a direct BYOK model identifier (<providerId>:<modelId>) into its components.
 * @param fullModelId Full model identifier.
 * @returns Parsed providerId and modelId, or null when invalid.
 */
export function parseDirectByokModelId(
  fullModelId: unknown
): { providerId: DirectByokProviderId; modelId: string } | null {
  if (typeof fullModelId !== 'string' || !isDirectByokModelId(fullModelId)) {
    return null;
  }
  const separatorIndex = fullModelId.indexOf(':');
  if (separatorIndex <= 0) {
    return null;
  }
  const providerRaw = fullModelId.slice(0, separatorIndex).trim();
  const modelId = fullModelId.slice(separatorIndex + 1).trim();
  if (!isDirectByokProviderId(providerRaw) || !modelId) {
    return null;
  }
  return { providerId: providerRaw, modelId };
}

/**
 * Strip a leading "models/" resource prefix from Google model identifiers.
 * @param rawId Raw Google model name or ID.
 * @returns Normalized model ID.
 */
export function normalizeGoogleModelId(rawId: string): string {
  return rawId.startsWith('models/') ? rawId.slice('models/'.length) : rawId;
}

/**
 * Determine whether an OpenAI model ID is a supported chat or reasoning model.
 * @param lowerId Lowercase model identifier.
 * @returns True if the model should appear in chat model selectors.
 */
function isSupportedOpenAiChatModel(lowerId: string): boolean {
  if (!OPENAI_CHAT_PREFIXES.some((prefix) => lowerId.startsWith(prefix))) {
    return false;
  }
  return !OPENAI_EXCLUDED_SUBSTRINGS.some((token) => lowerId.includes(token));
}

/**
 * Determine whether a Google model entry is a supported Gemini chat/reasoning model.
 * @param normalizedId Normalized model ID without "models/" prefix.
 * @param supportedGenerationMethods Optional generation methods reported by the Google API.
 * @returns True if the model should appear in chat model selectors.
 */
function isSupportedGoogleChatModel(
  normalizedId: string,
  supportedGenerationMethods?: string[]
): boolean {
  const lowerId = normalizedId.toLowerCase();
  if (!lowerId.startsWith('gemini-')) {
    return false;
  }
  if (GOOGLE_EXCLUDED_SUBSTRINGS.some((token) => lowerId.includes(token))) {
    return false;
  }
  if (Array.isArray(supportedGenerationMethods) && supportedGenerationMethods.length > 0) {
    return supportedGenerationMethods.includes('generateContent');
  }
  return true;
}

/**
 * Filter raw discovered /models entries to chat/reasoning models for a direct BYOK provider.
 * @param providerId Direct BYOK provider identifier.
 * @param rawModels Raw model entries returned by the provider /models endpoint.
 * @returns Deduplicated, filtered model entries marked as discovered.
 */
export function filterChatModelsForProvider(
  providerId: DirectByokProviderId,
  rawModels: RawDiscoveredModelInput[]
): DirectByokModelEntry[] {
  const seen = new Set<string>();
  const filtered: DirectByokModelEntry[] = [];

  for (const entry of rawModels) {
    const rawId = typeof entry?.id === 'string' ? entry.id.trim() : '';
    if (!rawId) {
      continue;
    }

    const normalizedId = providerId === 'google' ? normalizeGoogleModelId(rawId) : rawId;
    const lowerId = normalizedId.toLowerCase();

    let keep = false;
    if (providerId === 'openai') {
      keep = isSupportedOpenAiChatModel(lowerId);
    } else if (providerId === 'anthropic') {
      keep = lowerId.startsWith('claude-');
    } else if (providerId === 'google') {
      keep = isSupportedGoogleChatModel(normalizedId, entry.supportedGenerationMethods);
    }

    if (!keep || seen.has(normalizedId)) {
      continue;
    }
    seen.add(normalizedId);

    const displayName = typeof entry?.name === 'string' && entry.name.trim().length > 0
      ? entry.name.trim()
      : normalizedId;
    filtered.push({
      id: normalizedId,
      name: displayName,
      source: 'discovered'
    });
  }

  return filtered;
}
