const {
  getBestFreeModelCache,
  setBestFreeModelCache,
  getBestFreeModelListCache,
  setBestFreeModelListCache
} = require('./openrouter-settings');

const MODELS_USER_URL = 'https://openrouter.ai/api/v1/models/user';
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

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
  if (cached?.id && cached?.updatedAt && (Date.now() - cached.updatedAt) < CACHE_TTL_MS) {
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
  if (cached?.list?.length && cached?.updatedAt && (Date.now() - cached.updatedAt) < CACHE_TTL_MS) {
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

module.exports = {
  resolveBestFreeModel,
  resolveBestFreeModels
};
