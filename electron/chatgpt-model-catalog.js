const log = require('electron-log');

const OPENAI_MODELS_URL = 'https://api.openai.com/v1/models';
const REQUEST_TIMEOUT_MS = 15000;

/**
 * Format a human-readable display name for a model slug when no server display_name exists.
 * Preserves server-provided names and dynamically formats slugs without hardcoded models.
 * @param {string} slug - Raw model slug.
 * @returns {string}
 */
function formatModelDisplayName(slug) {
  if (typeof slug !== 'string' || slug.trim().length === 0) {
    return 'ChatGPT Model';
  }

  const normalized = slug.trim();
  return normalized
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * Parse and normalize models payload from the OpenAI models endpoint.
 * @param {Object} payload - Raw API JSON payload.
 * @returns {Array<{slug: string, displayName: string, supportedFeatures: Array<string>}>}
 */
function normalizeModelsPayload(payload) {
  const rawList = Array.isArray(payload?.models)
    ? payload.models
    : Array.isArray(payload?.data)
      ? payload.data
      : [];

  const candidates = rawList.filter((item) => {
    if (!item || typeof item !== 'object') return false;
    if (item.visibility && item.visibility !== 'list') return false;
    const slug = item.slug || item.id;
    return typeof slug === 'string' && slug.trim().length > 0;
  });

  return candidates.map((item) => {
    const slug = String(item.slug || item.id).trim();
    const displayName = item.display_name || item.name || formatModelDisplayName(slug);
    const supportedFeatures = Array.isArray(item.supported_features)
      ? item.supported_features.map((f) => String(f).trim())
      : [];

    return {
      slug,
      displayName,
      supportedFeatures
    };
  });
}

/**
 * Fetch discovered models from the ChatGPT models endpoint.
 * @param {Object} params
 * @param {string} params.accessToken - Active OAuth access token.
 * @param {Function} [params.fetchFn] - Custom fetch implementation for testing.
 * @returns {Promise<Array<{slug: string, displayName: string, supportedFeatures: Array<string>}>>}
 */
async function fetchDiscoveredModels({ accessToken, fetchFn = globalThis.fetch }) {
  if (!accessToken) {
    throw new Error('Missing access token for model discovery.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetchFn(OPENAI_MODELS_URL, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json'
      },
      signal: controller.signal
    });

    if (!response.ok) {
      throw new Error(`Model discovery request failed with HTTP status ${response.status}`);
    }

    const payload = await response.json().catch(() => null);
    return normalizeModelsPayload(payload);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Get cached model catalog or fetch fresh models using session manager.
 * @param {Object} sessionManager - ChatGPT session manager instance.
 * @param {Object} [options]
 * @param {boolean} [options.force] - Force network fetch.
 * @returns {Promise<Array<{slug: string, displayName: string, supportedFeatures: Array<string>}>>}
 */
async function getOrRefreshModelCatalog(sessionManager, { force = false } = {}) {
  const accountId = sessionManager.getStatus?.().activeAccountId;
  if (!force) {
    const cached = sessionManager.getModelCache();
    if (Array.isArray(cached) && cached.length > 0) {
      return cached;
    }
  }

  try {
    const accessToken = await sessionManager.getValidAccessToken();
    const models = await fetchDiscoveredModels({ accessToken });
    if (sessionManager.getStatus?.().activeAccountId !== accountId) return [];
    if (models.length > 0) {
      sessionManager.setModelCache(models);
      return models;
    }
  } catch (err) {
    log.warn('[ChatGPT] Failed to refresh model catalog:', err.message);
  }

  return sessionManager.getModelCache() || [];
}

module.exports = {
  OPENAI_MODELS_URL,
  formatModelDisplayName,
  normalizeModelsPayload,
  fetchDiscoveredModels,
  getOrRefreshModelCatalog
};
