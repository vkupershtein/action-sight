const {
  getBestFreeModelCache,
  setBestFreeModelCache,
  getBestFreeModelListCache,
  setBestFreeModelListCache,
  getBestProviderModelCache,
  setBestProviderModelCache
} = require('./openrouter-settings');

const MODELS_USER_URL = 'https://openrouter.ai/api/v1/models/user';
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const PROVIDER_NEWEST_POOL_SIZE = 5;

function isZero(value) {
  return value === 0 || value === '0' || value === '0.0' || value === 0.0;
}

function isFreePricing(pricing) {
  if (!pricing) return false;
  if (!isZero(pricing.prompt) || !isZero(pricing.completion)) return false;
  if (pricing.request !== undefined && pricing.request !== null && !isZero(pricing.request)) {
    return false;
  }
  return true;
}

function rankModels(a, b) {
  const ctxA = a.context_length || 0;
  const ctxB = b.context_length || 0;
  if (ctxA !== ctxB) return ctxB - ctxA;

  const createdA = a.created || 0;
  const createdB = b.created || 0;
  if (createdA !== createdB) return createdB - createdA;

  return String(a.id || '').localeCompare(String(b.id || ''));
}

function isCacheFresh(updatedAt) {
  return Number.isFinite(updatedAt) && (Date.now() - updatedAt) < CACHE_TTL_MS;
}

function normalizeProvider(provider) {
  return String(provider || '').trim().toLowerCase();
}

function rankByCreatedDesc(a, b) {
  const createdA = a?.created || 0;
  const createdB = b?.created || 0;
  if (createdA !== createdB) return createdB - createdA;
  return String(a?.id || '').localeCompare(String(b?.id || ''));
}

async function fetchUserModels(apiKey) {
  const response = await fetch(MODELS_USER_URL, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    }
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(text || `Failed to fetch models (${response.status})`);
  }

  const payload = await response.json();
  return Array.isArray(payload?.data) ? payload.data : [];
}

async function resolveBestFreeModel({ db, apiKey }) {
  const cached = getBestFreeModelCache(db);
  if (cached?.id && isCacheFresh(cached.updatedAt)) {
    return { id: cached.id, source: 'cache' };
  }

  if (!apiKey) {
    return { id: null, source: 'missing-key' };
  }

  const models = await fetchUserModels(apiKey);
  const freeModels = models.filter((model) => isFreePricing(model.pricing));
  freeModels.sort(rankModels);

  const selected = freeModels[0];
  if (!selected?.id) {
    return { id: null, source: 'no-free-models' };
  }

  setBestFreeModelCache(db, selected.id);
  return { id: selected.id, source: 'api' };
}

async function resolveBestFreeModels({ db, apiKey, limit = 10 }) {
  const cached = getBestFreeModelListCache(db);
  if (cached?.list?.length && isCacheFresh(cached.updatedAt)) {
    return { list: cached.list.slice(0, limit), source: 'cache' };
  }

  if (!apiKey) {
    return { list: [], source: 'missing-key' };
  }

  const models = await fetchUserModels(apiKey);
  const freeModels = models.filter((model) => isFreePricing(model.pricing));
  freeModels.sort(rankModels);
  const list = freeModels.slice(0, limit).map((model) => model.id).filter(Boolean);

  if (list.length > 0) {
    setBestFreeModelListCache(db, list);
  }

  return { list, source: 'api' };
}

function selectBestProviderModelFromList(models, provider) {
  const normalizedProvider = normalizeProvider(provider);
  if (!normalizedProvider) return null;

  const providerPrefix = `${normalizedProvider}/`;
  const providerModels = models.filter((model) => String(model?.id || '').toLowerCase().startsWith(providerPrefix));
  if (providerModels.length === 0) return null;

  const newestProviderModels = providerModels
    .slice()
    .sort(rankByCreatedDesc)
    .slice(0, PROVIDER_NEWEST_POOL_SIZE);

  newestProviderModels.sort(rankModels);
  return newestProviderModels[0] || null;
}

async function resolveBestProviderModel({ db, apiKey, provider }) {
  const normalizedProvider = normalizeProvider(provider);
  if (!normalizedProvider) {
    return { id: null, source: 'invalid-provider' };
  }

  const cached = getBestProviderModelCache(db, normalizedProvider);
  if (cached?.id && isCacheFresh(cached.updatedAt)) {
    return { id: cached.id, source: 'cache', provider: normalizedProvider };
  }

  if (!apiKey) {
    return { id: null, source: 'missing-key', provider: normalizedProvider };
  }

  const models = await fetchUserModels(apiKey);
  const selected = selectBestProviderModelFromList(models, normalizedProvider);
  if (!selected?.id) {
    return { id: null, source: 'no-provider-models', provider: normalizedProvider };
  }

  setBestProviderModelCache(db, normalizedProvider, selected.id);
  return { id: selected.id, source: 'api', provider: normalizedProvider };
}

async function prewarmModelResolutions({ db, apiKey, providers = [], freeLimit = 10 }) {
  if (!apiKey) {
    return { source: 'missing-key', freeModels: [], providerModels: {} };
  }

  const models = await fetchUserModels(apiKey);
  const freeModels = models.filter((model) => isFreePricing(model.pricing));
  freeModels.sort(rankModels);
  const bestFreeList = freeModels.slice(0, freeLimit).map((model) => model.id).filter(Boolean);

  if (bestFreeList.length > 0) {
    setBestFreeModelListCache(db, bestFreeList);
    setBestFreeModelCache(db, bestFreeList[0]);
  }

  const providerModels = {};
  for (const provider of providers) {
    const normalizedProvider = normalizeProvider(provider);
    if (!normalizedProvider) continue;

    const selected = selectBestProviderModelFromList(models, normalizedProvider);
    if (!selected?.id) continue;

    providerModels[normalizedProvider] = selected.id;
    setBestProviderModelCache(db, normalizedProvider, selected.id);
  }

  return { source: 'api', freeModels: bestFreeList, providerModels };
}

module.exports = {
  resolveBestFreeModel,
  resolveBestFreeModels,
  resolveBestProviderModel,
  prewarmModelResolutions
};
