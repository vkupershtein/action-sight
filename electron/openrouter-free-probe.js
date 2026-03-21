const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';

/**
 * Build OpenRouter request headers.
 * @param {string} apiKey - OpenRouter API key.
 * @returns {Object}
 */
function buildHeaders(apiKey) {
  return {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    'X-Title': 'PromptCatcher',
    'HTTP-Referer': 'https://promptcatcher.local'
  };
}

/**
 * Build lightweight probe payload.
 * @param {string} model - OpenRouter model id.
 * @returns {Object}
 */
function buildProbePayload(model) {
  return {
    model,
    stream: true,
    max_tokens: 8,
    temperature: 0,
    messages: [{ role: 'user', content: 'Reply with: OK' }]
  };
}

/**
 * Extract first non-empty text delta from one SSE payload line.
 * @param {Object} payload - Parsed SSE event payload.
 * @returns {string}
 */
function extractDelta(payload) {
  return payload?.choices?.[0]?.delta?.content
    ?? payload?.choices?.[0]?.message?.content
    ?? '';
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
    const response = await fetch(OPENROUTER_API_URL, {
      method: 'POST',
      headers: buildHeaders(apiKey),
      body: JSON.stringify(buildProbePayload(model)),
      signal: abortController.signal
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      clearTimeout(timeoutHandle);
      return {
        model,
        success: false,
        latencyMs: null,
        timedOut: false,
        error: text?.trim() || `OpenRouter error ${response.status}`
      };
    }

    if (!response.body) {
      clearTimeout(timeoutHandle);
      return {
        model,
        success: false,
        latencyMs: null,
        timedOut: false,
        error: 'Probe response has no body'
      };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;

        try {
          const payload = JSON.parse(data);
          const delta = extractDelta(payload);
          if (typeof delta === 'string' && delta.trim().length > 0) {
            clearTimeout(timeoutHandle);
            abortController.abort();
            return {
              model,
              success: true,
              latencyMs: Date.now() - startedAt,
              timedOut: false,
              error: null
            };
          }
        } catch {
          continue;
        }
      }
    }

    clearTimeout(timeoutHandle);
    return {
      model,
      success: false,
      latencyMs: null,
      timedOut: false,
      error: 'Probe stream finished without non-empty token'
    };
  } catch (error) {
    clearTimeout(timeoutHandle);
    const timedOut = error?.name === 'AbortError';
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
 * Probe multiple models concurrently and rank successful models by latency.
 * @param {Object} params - Probe params.
 * @param {string} params.apiKey - OpenRouter API key.
 * @param {string[]} params.modelIds - Candidate model ids.
 * @param {number} params.timeoutMs - Timeout in milliseconds.
 * @returns {Promise<{results: Array<Object>, healthyModels: Array<{model: string, latencyMs: number}>, winnerModel: string|null, durationMs: number}>}
 */
async function probeFreeModels({ apiKey, modelIds, timeoutMs }) {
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

  const healthyModels = results
    .filter((entry) => entry.success && Number.isFinite(entry.latencyMs))
    .map((entry) => ({ model: entry.model, latencyMs: Number(entry.latencyMs) }))
    .sort((a, b) => a.latencyMs - b.latencyMs);

  return {
    results,
    healthyModels,
    winnerModel: healthyModels[0]?.model || null,
    durationMs: Date.now() - startedAt
  };
}

module.exports = {
  probeFreeModels
};
