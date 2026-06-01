const { streamChatCompletion } = require('./ai-provider-client');

/**
 * Parse finite numeric values with null fallback.
 * @param {unknown} value - Raw numeric-like value.
 * @returns {number|null}
 */
function parseFiniteNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Normalize per-model metadata map used for ranking.
 * @param {Object<string, {contextLength?: number, created?: number}>|null|undefined} modelMetadata - Raw metadata map.
 * @returns {Record<string, {contextLength: number|null, created: number|null}>}
 */
function normalizeModelMetadata(modelMetadata) {
  const normalized = {};
  if (!modelMetadata || typeof modelMetadata !== 'object') {
    return normalized;
  }

  for (const [modelId, entry] of Object.entries(modelMetadata)) {
    const normalizedModelId = String(modelId || '').trim();
    if (!normalizedModelId) continue;

    normalized[normalizedModelId] = {
      contextLength: parseFiniteNumber(entry?.contextLength),
      created: parseFiniteNumber(entry?.created)
    };
  }

  return normalized;
}

/**
 * Compare two healthy probe entries using context-first precedence.
 * @param {Object} a - Healthy probe entry.
 * @param {Object} b - Healthy probe entry.
 * @returns {number}
 */
function compareHealthyModels(a, b) {
  const contextA = parseFiniteNumber(a?.contextLength);
  const contextB = parseFiniteNumber(b?.contextLength);
  const hasContextA = contextA != null;
  const hasContextB = contextB != null;

  if (hasContextA && hasContextB && contextA !== contextB) {
    return contextB - contextA;
  }
  if (hasContextA && !hasContextB) return -1;
  if (!hasContextA && hasContextB) return 1;

  const latencyA = parseFiniteNumber(a?.latencyMs);
  const latencyB = parseFiniteNumber(b?.latencyMs);
  const hasLatencyA = latencyA != null;
  const hasLatencyB = latencyB != null;

  if (hasLatencyA && hasLatencyB && latencyA !== latencyB) {
    return latencyA - latencyB;
  }
  if (hasLatencyA && !hasLatencyB) return -1;
  if (!hasLatencyA && hasLatencyB) return 1;

  const createdA = parseFiniteNumber(a?.created);
  const createdB = parseFiniteNumber(b?.created);
  const hasCreatedA = createdA != null;
  const hasCreatedB = createdB != null;

  if (hasCreatedA && hasCreatedB && createdA !== createdB) {
    return createdB - createdA;
  }
  if (hasCreatedA && !hasCreatedB) return -1;
  if (!hasCreatedA && hasCreatedB) return 1;

  return String(a?.model || '').localeCompare(String(b?.model || ''));
}

/**
 * Build ranked healthy-model entries from probe results.
 * @param {Object[]} results - Probe results.
 * @param {Record<string, {contextLength: number|null, created: number|null}>} metadataByModel - Metadata map.
 * @returns {Array<{model: string, latencyMs: number, contextLength: number|null, created: number|null}>}
 */
function rankHealthyModels(results, metadataByModel = {}) {
  const list = Array.isArray(results) ? results : [];

  return list
    .filter((entry) => entry?.success && Number.isFinite(Number(entry?.latencyMs)))
    .map((entry) => {
      const model = String(entry?.model || '').trim();
      const metadata = metadataByModel[model] || {};
      return {
        model,
        latencyMs: Number(entry.latencyMs),
        contextLength: parseFiniteNumber(metadata.contextLength),
        created: parseFiniteNumber(metadata.created)
      };
    })
    .filter((entry) => entry.model.length > 0)
    .sort(compareHealthyModels);
}

/**
 * Convert unknown error values into text.
 * @param {unknown} error - Unknown error value.
 * @returns {string}
 */
function toErrorMessage(error) {
  if (!error) return 'Unknown probe error';
  if (typeof error === 'string') return error;
  if (error?.name === 'AbortError') return 'Probe timed out';
  return error?.message || String(error);
}

/**
 * Probe one model and resolve on first non-empty streamed token.
 * @param {Object} params - Probe params.
 * @param {string} params.apiKey - OpenRouter API key.
 * @param {string} params.model - Model id.
 * @param {number} params.timeoutMs - Timeout in milliseconds.
 * @returns {Promise<{model: string, success: boolean, latencyMs: number|null, timedOut: boolean, error: string|null}>}
 */
async function probeSingleModel({ apiKey, model, timeoutMs }) {
  const startedAt = Date.now();
  const abortController = new AbortController();
  const timeoutHandle = setTimeout(() => {
    abortController.abort();
  }, timeoutMs);

  try {
    let hasToken = false;
    await streamChatCompletion({
      apiKey,
      model,
      fallbackModels: null,
      promptText: 'Reply with: OK',
      messages: [{ role: 'user', content: 'Reply with: OK' }],
      attachments: [],
      enableWebSearch: false,
      temperature: 0,
      maxTokens: 8,
      allowedModels: null,
      signal: abortController.signal,
      injectDateSystemMessage: false,
      onDelta: ({ delta }) => {
        if (typeof delta === 'string' && delta.trim().length > 0) {
          hasToken = true;
          abortController.abort();
        }
      }
    });

    clearTimeout(timeoutHandle);
    return {
      model,
      success: hasToken,
      latencyMs: hasToken ? Date.now() - startedAt : null,
      timedOut: false,
      error: hasToken ? null : 'Probe stream finished without non-empty token'
    };
  } catch (error) {
    clearTimeout(timeoutHandle);
    const timedOut = error?.name === 'AbortError';
    if (hasAbortSignalAbortError(error) && Date.now() - startedAt < timeoutMs) {
      return {
        model,
        success: true,
        latencyMs: Date.now() - startedAt,
        timedOut: false,
        error: null
      };
    }
    return {
      model,
      success: false,
      latencyMs: null,
      timedOut,
      error: toErrorMessage(error)
    };
  }
}

/**
 * Determine whether one error is an abort-triggered failure.
 * @param {unknown} error
 * @returns {boolean}
 */
function hasAbortSignalAbortError(error) {
  return error?.name === 'AbortError' || String(error?.message || '').toLowerCase().includes('cancel');
}

/**
 * Probe multiple models concurrently and rank healthy models by context and latency.
 * @param {Object} params - Probe params.
 * @param {string} params.apiKey - OpenRouter API key.
 * @param {string[]} params.modelIds - Candidate model ids.
 * @param {Object<string, {contextLength?: number, created?: number}>} [params.modelMetadata] - Optional per-model metadata.
 * @param {number} params.timeoutMs - Timeout in milliseconds.
 * @returns {Promise<{results: Array<Object>, healthyModels: Array<{model: string, latencyMs: number, contextLength: number|null, created: number|null}>, winnerModel: string|null, durationMs: number}>}
 */
async function probeFreeModels({ apiKey, modelIds, modelMetadata, timeoutMs }) {
  const startedAt = Date.now();
  const normalizedIds = Array.isArray(modelIds)
    ? modelIds
      .map((value) => String(value || '').trim())
      .filter((value) => value.length > 0)
    : [];

  const uniqueIds = [...new Set(normalizedIds)];
  const results = await Promise.all(
    uniqueIds.map((model) => probeSingleModel({ apiKey, model, timeoutMs }))
  );

  const metadataByModel = normalizeModelMetadata(modelMetadata);
  const healthyModels = rankHealthyModels(results, metadataByModel);

  return {
    results,
    healthyModels,
    winnerModel: healthyModels[0]?.model || null,
    durationMs: Date.now() - startedAt
  };
}

module.exports = {
  probeFreeModels,
  rankHealthyModels
};
