const MODELS_URL = 'https://openrouter.ai/api/v1/models';
const NEWEST_POOL_SIZE = 10;
const CATALOG_LIMIT = 30;
const PRIMARY_INDEX = 4;
const FALLBACK_INDEX = 5;
const EXCLUDED_NAME_PATTERNS = ['pro', 'max', 'large', 'audio'];

/**
 * Normalize provider id text.
 * @param {string} value - Raw provider identifier.
 * @returns {string}
 */
function normalizeProvider(value) {
  return String(value || '').trim().toLowerCase();
}

/**
 * Parse numeric price values safely.
 * @param {unknown} value - Raw price value.
 * @returns {number|null}
 */
function parsePrice(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

/**
 * Determine whether model text fields include excluded keywords.
 * @param {Object} model - OpenRouter model entry.
 * @returns {boolean}
 */
function isExcludedByName(model) {
  const text = [
    model?.id,
    model?.name,
    model?.canonical_slug
  ]
    .filter((value) => value != null)
    .map((value) => String(value).toLowerCase())
    .join(' ');

  if (!text) return false;
  return EXCLUDED_NAME_PATTERNS.some((pattern) => text.includes(pattern));
}

/**
 * Determine whether a model supports image inputs.
 * @param {Object} model - OpenRouter model entry.
 * @returns {boolean}
 */
function isImageCapable(model) {
  const modalities = model?.architecture?.input_modalities;
  if (!Array.isArray(modalities)) return false;
  return modalities.some((value) => String(value || '').toLowerCase() === 'image');
}

/**
 * Determine whether a model is free by completion pricing.
 * @param {Object} model - OpenRouter model entry.
 * @returns {boolean}
 */
function isFreeByCompletion(model) {
  return parsePrice(model?.pricing?.completion) === 0;
}

/**
 * Fetch all OpenRouter models.
 * @param {string} apiKey - OpenRouter API key.
 * @returns {Promise<Object[]>}
 */
async function fetchModels(apiKey) {
  if (!apiKey) return [];

  const response = await fetch(MODELS_URL, {
    method: 'GET',
    signal: AbortSignal.timeout(3000),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    }
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(text || `Failed to fetch OpenRouter models (${response.status})`);
  }

  const payload = await response.json();
  return Array.isArray(payload?.data) ? payload.data : [];
}

/**
 * Group models by provider prefix.
 * @param {Object[]} models - OpenRouter model list.
 * @returns {Record<string, Object[]>}
 */
function groupByProvider(models) {
  const grouped = {};
  const list = Array.isArray(models) ? models : [];

  for (const model of list) {
    const id = String(model?.id || '').trim();
    if (!id) continue;

    const slashIndex = id.indexOf('/');
    if (slashIndex <= 0) continue;

    const provider = normalizeProvider(id.slice(0, slashIndex));
    if (!provider) continue;

    if (!grouped[provider]) {
      grouped[provider] = [];
    }

    grouped[provider].push(model);
  }

  return grouped;
}

/**
 * Select newest provider models.
 * @param {Object[]} models - Provider model list.
 * @param {number} limit - Number of newest models to keep.
 * @returns {Object[]}
 */
function selectNewest(models, limit = NEWEST_POOL_SIZE) {
  const list = Array.isArray(models) ? models.slice() : [];

  list.sort((a, b) => {
    const createdA = Number(a?.created);
    const createdB = Number(b?.created);
    const validA = Number.isFinite(createdA);
    const validB = Number.isFinite(createdB);

    if (validA && validB) return createdB - createdA;
    if (validA && !validB) return -1;
    if (!validA && validB) return 1;
    return 0;
  });

  return list.slice(0, limit);
}

/**
 * Sort models by completion price.
 * @param {Object[]} models - Model list.
 * @returns {Object[]}
 */
function sortByCompletionPrice(models) {
  const eligible = (Array.isArray(models) ? models : []).filter((model) => parsePrice(model?.pricing?.completion) != null);

  eligible.sort((a, b) => {
    const priceA = parsePrice(a?.pricing?.completion);
    const priceB = parsePrice(b?.pricing?.completion);
    if (priceA !== priceB) return priceA - priceB;
    return String(a?.id || '').localeCompare(String(b?.id || ''));
  });

  return eligible;
}

/**
 * Pick primary and fallback model ids from sorted list.
 * @param {Object[]} sortedModels - Price-sorted list.
 * @returns {{primary: string|null, fallback: string|null}}
 */
function pickPrimaryAndFallback(sortedModels) {
  const list = Array.isArray(sortedModels) ? sortedModels : [];
  if (list.length === 0) {
    return { primary: null, fallback: null };
  }

  const primaryIndex = list.length >= NEWEST_POOL_SIZE
    ? PRIMARY_INDEX
    : Math.floor((list.length - 1) / 2);
  const fallbackIndex = list.length > FALLBACK_INDEX ? FALLBACK_INDEX : list.length - 1;

  const primary = String(list[primaryIndex]?.id || '') || null;
  const fallback = String(list[fallbackIndex]?.id || '') || null;

  if (!primary) {
    return { primary: null, fallback: null };
  }

  if (!fallback || fallback === primary) {
    return { primary, fallback: null };
  }

  return { primary, fallback };
}

/**
 * Rank free models by context, recency, then id.
 * @param {Object[]} models - Free-model candidates.
 * @returns {Object[]}
 */
function rankFreeByContext(models) {
  const list = Array.isArray(models) ? models.slice() : [];

  list.sort((a, b) => {
    const contextA = Number(a?.context_length);
    const contextB = Number(b?.context_length);
    const validContextA = Number.isFinite(contextA);
    const validContextB = Number.isFinite(contextB);

    if (validContextA && validContextB && contextA !== contextB) {
      return contextB - contextA;
    }
    if (validContextA && !validContextB) return -1;
    if (!validContextA && validContextB) return 1;

    const createdA = Number(a?.created);
    const createdB = Number(b?.created);
    const validCreatedA = Number.isFinite(createdA);
    const validCreatedB = Number.isFinite(createdB);

    if (validCreatedA && validCreatedB && createdA !== createdB) {
      return createdB - createdA;
    }
    if (validCreatedA && !validCreatedB) return -1;
    if (!validCreatedA && validCreatedB) return 1;

    return String(a?.id || '').localeCompare(String(b?.id || ''));
  });

  return list;
}

/**
 * Pick free model primary and fallback ids.
 * @param {Object[]} rankedModels - Ranked free models.
 * @returns {{primary: string|null, fallback: string|null}}
 */
function pickFreePrimaryFallback(rankedModels) {
  const list = Array.isArray(rankedModels) ? rankedModels : [];
  const primary = String(list[0]?.id || '') || null;
  const fallback = String(list[1]?.id || '') || null;

  if (!primary) return { primary: null, fallback: null };
  if (!fallback || fallback === primary) return { primary, fallback: null };
  return { primary, fallback };
}

/**
 * Normalize a model entry for settings-catalog display.
 * @param {Object} model - OpenRouter model entry.
 * @returns {{id: string, name: string, created: number|null, contextLength: number|null}}
 */
function toCatalogEntry(model) {
  const id = String(model?.id || '').trim();
  const name = String(model?.name || '').trim() || id;
  const created = Number(model?.created);
  const contextLength = Number(model?.context_length);

  return {
    id,
    name,
    created: Number.isFinite(created) ? created : null,
    contextLength: Number.isFinite(contextLength) ? contextLength : null
  };
}

/**
 * Build a provider model catalog with newest-first ordering.
 * @param {Object[]} models - OpenRouter model list.
 * @param {number} limit - Max number of rows.
 * @returns {Record<string, Array<{id: string, name: string, created: number|null, contextLength: number|null}>>}
 */
function buildProviderModelCatalog(models, limit = CATALOG_LIMIT) {
  const grouped = groupByProvider(models);
  const catalog = {};

  for (const [provider, providerModels] of Object.entries(grouped)) {
    catalog[provider] = selectNewest(providerModels, limit)
      .map((model) => toCatalogEntry(model))
      .filter((entry) => entry.id.length > 0);
  }

  return catalog;
}

/**
 * Build free-model catalog list with newest-first ordering.
 * @param {Object[]} models - OpenRouter model list.
 * @param {number} limit - Max number of rows.
 * @returns {Array<{id: string, name: string, created: number|null, contextLength: number|null}>}
 */
function buildFreeModelCatalog(models, limit = CATALOG_LIMIT) {
  const freeCandidates = (Array.isArray(models) ? models : []).filter((model) => isFreeByCompletion(model));
  return selectNewest(freeCandidates, limit)
    .map((model) => toCatalogEntry(model))
    .filter((entry) => entry.id.length > 0);
}

/**
 * Collect all known model IDs from the OpenRouter response.
 * @param {Object[]} models - OpenRouter model list.
 * @returns {string[]}
 */
function collectAvailableModelIds(models) {
  return (Array.isArray(models) ? models : [])
    .map((model) => String(model?.id || '').trim())
    .filter((id) => id.length > 0);
}

/**
 * Build text and vision routing picks for one provider.
 * @param {Object[]} providerModels - Provider models before filtering.
 * @returns {{textPrimary: string|null, textFallback: string|null, visionPrimary: string|null, visionFallback: string|null}}
 */
function buildProviderSelection(providerModels) {
  const filtered = (Array.isArray(providerModels) ? providerModels : []).filter((model) => !isExcludedByName(model));
  const newest = selectNewest(filtered, NEWEST_POOL_SIZE);

  const textSorted = sortByCompletionPrice(newest);
  const textPick = pickPrimaryAndFallback(textSorted);

  const visionCandidates = newest.filter((model) => isImageCapable(model));
  const visionSorted = sortByCompletionPrice(visionCandidates);
  const visionPick = pickPrimaryAndFallback(visionSorted);

  return {
    textPrimary: textPick.primary,
    textFallback: textPick.fallback,
    visionPrimary: visionPick.primary || textPick.primary,
    visionFallback: visionPick.primary ? visionPick.fallback : textPick.fallback
  };
}

/**
 * Build per-provider routing table.
 * @param {Object[]} models - OpenRouter models response.
 * @returns {Record<string, {textPrimary: string|null, textFallback: string|null, visionPrimary: string|null, visionFallback: string|null}>}
 */
function buildProviderSelections(models) {
  const grouped = groupByProvider(models);
  const result = {};

  for (const [provider, providerModels] of Object.entries(grouped)) {
    result[provider] = buildProviderSelection(providerModels);
  }

  return result;
}

/**
 * Build free model primary and fallback picks.
 * @param {Object[]} models - OpenRouter model list.
 * @returns {{primary: string|null, fallback: string|null}}
 */
function buildFreeSelections(models) {
  const freeCandidates = (Array.isArray(models) ? models : []).filter((model) => isFreeByCompletion(model));
  const ranked = rankFreeByContext(freeCandidates);
  return pickFreePrimaryFallback(ranked);
}

/**
 * Detect whether request attachments include an image.
 * @param {Object[]|null|undefined} attachments - Normalized attachment list.
 * @returns {boolean}
 */
function hasImageAttachment(attachments) {
  if (!Array.isArray(attachments)) return false;
  return attachments.some((part) => part?.type === 'image_url' || part?.type === 'image');
}

/**
 * Prewarm provider selections in-memory.
 * @param {Object} params - Prewarm params.
 * @param {string|null} params.apiKey - OpenRouter API key.
 * @returns {Promise<{source: string, freePrimary: string|null, freeFallback: string|null, providerSelections: Record<string, Object>, updatedAt: number, lastError: string}>}
 */
async function prewarmProviderSelections({ apiKey }) {
  if (!apiKey) {
    return {
      source: 'missing-key',
      freePrimary: null,
      freeFallback: null,
      modelCatalog: {
        providers: {},
        free: []
      },
      availableModelIds: [],
      providerSelections: {},
      updatedAt: Date.now(),
      lastError: ''
    };
  }

  try {
    const models = await fetchModels(apiKey);
    const freeSelections = buildFreeSelections(models);
    return {
      source: 'api',
      freePrimary: freeSelections.primary,
      freeFallback: freeSelections.fallback,
      modelCatalog: {
        providers: buildProviderModelCatalog(models),
        free: buildFreeModelCatalog(models)
      },
      availableModelIds: collectAvailableModelIds(models),
      providerSelections: buildProviderSelections(models),
      updatedAt: Date.now(),
      lastError: ''
    };
  } catch (error) {
    return {
      source: 'error',
      freePrimary: null,
      freeFallback: null,
      modelCatalog: {
        providers: {},
        free: []
      },
      availableModelIds: [],
      providerSelections: {},
      updatedAt: Date.now(),
      lastError: error?.message || 'Failed to prewarm provider models.'
    };
  }
}

module.exports = {
  normalizeProvider,
  hasImageAttachment,
  prewarmProviderSelections
};
