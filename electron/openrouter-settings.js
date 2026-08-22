const { safeStorage } = require('electron');

const SETTINGS_KEYS = {
  OPENROUTER_API_KEY: 'openrouter_api_key',
  OPENROUTER_AUTH_METHOD: 'openrouter_auth_method',
  OPENROUTER_OAUTH_CONNECTED_AT: 'openrouter_oauth_connected_at',
  OPENROUTER_OAUTH_LAST_ERROR: 'openrouter_oauth_last_error',
  SELECTED_MODEL: 'selected_model',
  TEMPERATURE: 'openrouter_temperature',
  MAX_TOKENS: 'openrouter_max_tokens',
  PROVIDER_MODEL_OVERRIDES: 'provider_model_overrides',
  BEST_FREE_MODEL_ID: 'best_free_model_id',
  BEST_FREE_MODEL_AT: 'best_free_model_updated_at',
  BEST_FREE_MODEL_LIST: 'best_free_model_list',
  BEST_PROVIDER_MODEL_MAP: 'best_provider_model_map'
};

const DEFAULTS = {
  SELECTED_MODEL: 'openrouter/free',
  PROVIDER_MODEL_OVERRIDES: {},
  TEMPERATURE: 0.7,
  MAX_TOKENS: 5120
};

const PROVIDER_OVERRIDE_KEYS = ['free', 'openai', 'anthropic', 'google', 
                                'mistralai', 'x-ai', 'qwen', 'xiaomi', 
                                'moonshotai'];
const PROVIDER_SELECTION_KEYS = new Set(
  PROVIDER_OVERRIDE_KEYS
    .filter((key) => key !== 'free')
    .map((key) => `provider:${key}`)
);

/**
 * Normalize legacy model identifiers.
 * @param {string} modelId - Stored model identifier.
 * @returns {string}
 */
function normalizeSelectedModelId(modelId) {
  if (modelId === 'openrouter/auto') {
    return 'openrouter/free';
  }
  if (typeof modelId === 'string' && modelId.startsWith('provider:') && !PROVIDER_SELECTION_KEYS.has(modelId)) {
    return 'openrouter/free';
  }
  return modelId;
}

function isEncryptionAvailable() {
  return safeStorage.isEncryptionAvailable();
}

function normalizeAuthMethod(method) {
  return method === 'oauth' ? 'oauth' : 'manual';
}

function setOpenRouterApiKey(db, apiKey, { method = 'manual' } = {}) {
  if (!isEncryptionAvailable()) {
    return { success: false, error: 'Encryption is not available on this system.' };
  }

  if (!apiKey) {
    db.setSetting(SETTINGS_KEYS.OPENROUTER_API_KEY, '');
    db.setSetting(SETTINGS_KEYS.OPENROUTER_AUTH_METHOD, '');
    db.setSetting(SETTINGS_KEYS.OPENROUTER_OAUTH_CONNECTED_AT, '');
    db.setSetting(SETTINGS_KEYS.OPENROUTER_OAUTH_LAST_ERROR, '');
    return { success: true, hasKey: false };
  }

  const authMethod = normalizeAuthMethod(method);
  const encrypted = safeStorage.encryptString(apiKey);
  db.setSetting(SETTINGS_KEYS.OPENROUTER_API_KEY, encrypted.toString('base64'));
  db.setSetting(SETTINGS_KEYS.OPENROUTER_AUTH_METHOD, authMethod);
  db.setSetting(SETTINGS_KEYS.OPENROUTER_OAUTH_LAST_ERROR, '');

  if (authMethod === 'oauth') {
    db.setSetting(SETTINGS_KEYS.OPENROUTER_OAUTH_CONNECTED_AT, String(Date.now()));
  } else {
    db.setSetting(SETTINGS_KEYS.OPENROUTER_OAUTH_CONNECTED_AT, '');
  }

  return { success: true, hasKey: true, authMethod };
}

function getOpenRouterApiKey(db) {
  const encrypted = db.getSetting(SETTINGS_KEYS.OPENROUTER_API_KEY);
  if (!encrypted) return null;

  if (!isEncryptionAvailable()) {
    return null;
  }

  try {
    const buffer = Buffer.from(encrypted, 'base64');
    return safeStorage.decryptString(buffer);
  } catch {
    return null;
  }
}

function getOpenRouterKeyStatus(db) {
  const status = getOpenRouterAuthStatus(db);
  return {
    hasKey: status.hasKey,
    encryptionAvailable: status.encryptionAvailable
  };
}

function getOpenRouterAuthStatus(db) {
  const encrypted = db.getSetting(SETTINGS_KEYS.OPENROUTER_API_KEY);
  const hasKey = Boolean(encrypted);
  const encryptionAvailable = isEncryptionAvailable();
  const rawMethod = db.getSetting(SETTINGS_KEYS.OPENROUTER_AUTH_METHOD);
  const authMethod = hasKey
    ? (rawMethod === 'oauth' || rawMethod === 'manual' ? rawMethod : 'manual')
    : null;

  return {
    hasKey,
    encryptionAvailable,
    authMethod
  };
}

function setOpenRouterOAuthLastError(db, message) {
  db.setSetting(SETTINGS_KEYS.OPENROUTER_OAUTH_LAST_ERROR, message ? String(message) : '');
}

function getSelectedModel(db) {
  const storedModel = db.getSetting(SETTINGS_KEYS.SELECTED_MODEL) || DEFAULTS.SELECTED_MODEL;
  const normalizedModel = normalizeSelectedModelId(storedModel);

  if (normalizedModel !== storedModel) {
    db.setSetting(SETTINGS_KEYS.SELECTED_MODEL, normalizedModel);
  }

  return normalizedModel;
}

function setSelectedModel(db, modelId) {
  if (!modelId || typeof modelId !== 'string') {
    return { success: false, error: 'Invalid model id' };
  }

  const normalizedModelId = normalizeSelectedModelId(modelId);
  db.setSetting(SETTINGS_KEYS.SELECTED_MODEL, normalizedModelId);
  return { success: true, model: normalizedModelId };
}

function parseNumberSetting(rawValue, fallback) {
  if (rawValue === null || rawValue === undefined || rawValue === '') return fallback;
  const parsed = Number(rawValue);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Parse provider override map from settings storage.
 * @param {string|null} rawValue - Raw JSON value.
 * @returns {Record<string, string>}
 */
function parseProviderModelOverrides(rawValue) {
  if (!rawValue) return {};

  let parsed = null;
  try {
    parsed = JSON.parse(rawValue);
  } catch {
    return {};
  }

  if (!parsed || typeof parsed !== 'object') {
    return {};
  }

  const normalized = {};
  for (const key of PROVIDER_OVERRIDE_KEYS) {
    const value = parsed[key];
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (trimmed.length === 0) continue;
    normalized[key] = trimmed;
  }

  return normalized;
}

/**
 * Persist provider override map into settings storage.
 * @param {Object} db - Database adapter.
 * @param {Record<string, string>} overrides - Provider override map.
 * @returns {Record<string, string>}
 */
function setProviderModelOverrides(db, overrides) {
  const normalized = {};
  const source = overrides && typeof overrides === 'object' ? overrides : {};

  for (const key of PROVIDER_OVERRIDE_KEYS) {
    const value = source[key];
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (trimmed.length === 0) continue;
    normalized[key] = trimmed;
  }

  db.setSetting(SETTINGS_KEYS.PROVIDER_MODEL_OVERRIDES, JSON.stringify(normalized));
  return normalized;
}

/**
 * Read provider override map from settings storage.
 * @param {Object} db - Database adapter.
 * @returns {Record<string, string>}
 */
function getProviderModelOverrides(db) {
  const raw = db.getSetting(SETTINGS_KEYS.PROVIDER_MODEL_OVERRIDES);
  const normalized = parseProviderModelOverrides(raw);
  const serializedNormalized = JSON.stringify(normalized);
  if (raw !== serializedNormalized) {
    db.setSetting(SETTINGS_KEYS.PROVIDER_MODEL_OVERRIDES, serializedNormalized);
  }
  return normalized;
}

/**
 * Set one provider override model id or clear it for automatic mode.
 * @param {Object} db - Database adapter.
 * @param {string} providerKey - Provider key (or `free`).
 * @param {string|null} modelId - OpenRouter model ID, or null for automatic.
 * @returns {{success: boolean, overrides?: Record<string, string>, error?: string}}
 */
function setProviderModelOverride(db, providerKey, modelId) {
  const key = String(providerKey || '').trim().toLowerCase();
  if (!PROVIDER_OVERRIDE_KEYS.includes(key)) {
    return { success: false, error: 'Invalid provider key' };
  }

  const overrides = getProviderModelOverrides(db);
  if (modelId == null) {
    delete overrides[key];
    return { success: true, overrides: setProviderModelOverrides(db, overrides) };
  }

  if (typeof modelId !== 'string' || modelId.trim().length === 0) {
    return { success: false, error: 'Invalid model id' };
  }

  overrides[key] = modelId.trim();
  return { success: true, overrides: setProviderModelOverrides(db, overrides) };
}

function getLlmSettings(db) {
  const selectedModel = getSelectedModel(db);
  const temperature = parseNumberSetting(db.getSetting(SETTINGS_KEYS.TEMPERATURE), DEFAULTS.TEMPERATURE);
  const maxTokens = parseNumberSetting(db.getSetting(SETTINGS_KEYS.MAX_TOKENS), DEFAULTS.MAX_TOKENS);

  return {
    selectedModel,
    providerModelOverrides: getProviderModelOverrides(db),
    temperature,
    maxTokens,
    ...getOpenRouterKeyStatus(db)
  };
}

function setLlmParams(db, { temperature, maxTokens }) {
  if (typeof temperature === 'number' && Number.isFinite(temperature)) {
    db.setSetting(SETTINGS_KEYS.TEMPERATURE, String(temperature));
  }

  if (typeof maxTokens === 'number' && Number.isFinite(maxTokens)) {
    db.setSetting(SETTINGS_KEYS.MAX_TOKENS, String(maxTokens));
  }

  return {
    success: true,
    temperature: parseNumberSetting(db.getSetting(SETTINGS_KEYS.TEMPERATURE), DEFAULTS.TEMPERATURE),
    maxTokens: parseNumberSetting(db.getSetting(SETTINGS_KEYS.MAX_TOKENS), DEFAULTS.MAX_TOKENS)
  };
}

function getBestFreeModelCache(db) {
  const id = db.getSetting(SETTINGS_KEYS.BEST_FREE_MODEL_ID) || null;
  const raw = db.getSetting(SETTINGS_KEYS.BEST_FREE_MODEL_AT);
  const updatedAt = raw ? Number(raw) : null;
  return { id, updatedAt: Number.isFinite(updatedAt) ? updatedAt : null };
}

function setBestFreeModelCache(db, modelId) {
  if (!modelId) return;
  db.setSetting(SETTINGS_KEYS.BEST_FREE_MODEL_ID, modelId);
  db.setSetting(SETTINGS_KEYS.BEST_FREE_MODEL_AT, String(Date.now()));
}

function getBestFreeModelListCache(db) {
  const rawList = db.getSetting(SETTINGS_KEYS.BEST_FREE_MODEL_LIST);
  const rawAt = db.getSetting(SETTINGS_KEYS.BEST_FREE_MODEL_AT);
  const updatedAt = rawAt ? Number(rawAt) : null;
  if (!rawList) return { list: [], updatedAt: Number.isFinite(updatedAt) ? updatedAt : null };

  try {
    const list = JSON.parse(rawList);
    return { list: Array.isArray(list) ? list : [], updatedAt: Number.isFinite(updatedAt) ? updatedAt : null };
  } catch {
    return { list: [], updatedAt: Number.isFinite(updatedAt) ? updatedAt : null };
  }
}

function setBestFreeModelListCache(db, list) {
  if (!Array.isArray(list)) return;
  db.setSetting(SETTINGS_KEYS.BEST_FREE_MODEL_LIST, JSON.stringify(list));
  db.setSetting(SETTINGS_KEYS.BEST_FREE_MODEL_AT, String(Date.now()));
}

function getProviderModelMap(db) {
  const raw = db.getSetting(SETTINGS_KEYS.BEST_PROVIDER_MODEL_MAP);
  if (!raw) return {};

  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function getBestProviderModelCache(db, provider) {
  if (!provider) return { id: null, updatedAt: null };
  const map = getProviderModelMap(db);
  const entry = map[provider];
  if (!entry || typeof entry !== 'object') {
    return { id: null, updatedAt: null };
  }

  const id = typeof entry.id === 'string' ? entry.id : null;
  const updatedAt = Number(entry.updatedAt);
  return {
    id,
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : null
  };
}

function setBestProviderModelCache(db, provider, modelId) {
  if (!provider || !modelId) return;
  const map = getProviderModelMap(db);
  map[provider] = {
    id: modelId,
    updatedAt: Date.now()
  };
  db.setSetting(SETTINGS_KEYS.BEST_PROVIDER_MODEL_MAP, JSON.stringify(map));
}

module.exports = {
  SETTINGS_KEYS,
  DEFAULTS,
  getOpenRouterApiKey,
  setOpenRouterApiKey,
  getOpenRouterKeyStatus,
  getOpenRouterAuthStatus,
  setOpenRouterOAuthLastError,
  getSelectedModel,
  setSelectedModel,
  getLlmSettings,
  setLlmParams,
  getProviderModelOverrides,
  setProviderModelOverrides,
  setProviderModelOverride,
  PROVIDER_OVERRIDE_KEYS,
  getBestFreeModelCache,
  setBestFreeModelCache,
  getBestFreeModelListCache,
  setBestFreeModelListCache,
  getBestProviderModelCache,
  setBestProviderModelCache
};
