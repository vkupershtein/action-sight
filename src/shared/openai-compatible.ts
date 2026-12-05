export const OPENAI_COMPATIBLE_MODEL_PREFIX = 'openai-compatible:';
export const OPENAI_COMPATIBLE_PROVIDER_LABEL = 'Custom Endpoint';
export const DEFAULT_OPENAI_COMPATIBLE_BASE_URL = 'http://localhost:11434/v1';

/**
 * Build a stored model identifier for a generic OpenAI-compatible endpoint.
 * @param {unknown} model - Bare model name returned by the endpoint.
 * @returns {string} Prefixed model identifier, or empty string when the name is empty.
 */
export function buildOpenAiCompatibleModelId(model: unknown): string {
  if (typeof model !== 'string') return '';
  const bare = stripOpenAiCompatiblePrefix(model).trim();
  return bare ? `${OPENAI_COMPATIBLE_MODEL_PREFIX}${bare}` : '';
}

/**
 * Remove the OpenAI-compatible model prefix from an identifier when present.
 * @param {unknown} modelId - Model identifier, prefixed or bare.
 * @returns {string} Bare model name.
 */
export function stripOpenAiCompatiblePrefix(modelId: unknown): string {
  if (typeof modelId !== 'string') return '';
  const trimmed = modelId.trim();
  if (!trimmed.toLowerCase().startsWith(OPENAI_COMPATIBLE_MODEL_PREFIX)) {
    return trimmed;
  }
  return trimmed.slice(OPENAI_COMPATIBLE_MODEL_PREFIX.length).trim();
}

/**
 * Determine whether a model identifier targets the generic OpenAI-compatible provider.
 * @param {unknown} modelId - Model identifier to inspect.
 * @returns {boolean} True when the identifier carries the OpenAI-compatible prefix.
 */
export function isOpenAiCompatibleModelId(modelId: unknown): boolean {
  if (typeof modelId !== 'string') return false;
  return modelId.trim().toLowerCase().startsWith(OPENAI_COMPATIBLE_MODEL_PREFIX);
}

/**
 * Normalize a user-entered base URL into a trimmed http(s) URL without a trailing slash.
 * @param {unknown} raw - Raw base URL text.
 * @returns {string} Normalized base URL, or empty string when invalid.
 */
export function normalizeOpenAiCompatibleBaseUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
  } catch {
    return '';
  }

  return trimmed.replace(/\/+$/, '');
}

/**
 * Build the model-list URL for an OpenAI-compatible base URL.
 * @param {string} baseUrl - Normalized base URL.
 * @returns {string} Absolute models endpoint URL.
 */
export function buildOpenAiCompatibleModelsUrl(baseUrl: string): string {
  const normalized = normalizeOpenAiCompatibleBaseUrl(baseUrl);
  return normalized ? `${normalized}/models` : '';
}
