const { safeStorage } = require('electron');
const crypto = require('crypto');

const CHATGPT_SETTINGS_KEYS = {
  HOST_ID: 'chatgpt_host_id',
  CREDENTIALS: 'chatgpt_credentials_encrypted',
  PROFILE: 'chatgpt_profile',
  SESSION: 'chatgpt_session',
  MODEL_CACHE: 'chatgpt_model_cache',
  SELECTED_MODEL: 'chatgpt_selected_model'
};

/**
 * Check whether system credential encryption is available.
 * @returns {boolean}
 */
function isEncryptionAvailable() {
  return Boolean(safeStorage?.isEncryptionAvailable?.());
}

/**
 * Get a persistent host URI, migrating legacy bare UUIDs in place.
 * @param {Object} db - Database access wrapper.
 * @returns {string}
 */
function getOrCreateHostId(db) {
  const existing = db.getSetting(CHATGPT_SETTINGS_KEYS.HOST_ID);
  if (existing && typeof existing === 'string' && existing.trim().length > 0) {
    const hostId = existing.trim();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(hostId)) {
      const migrated = `urn:uuid:${hostId}`;
      db.setSetting(CHATGPT_SETTINGS_KEYS.HOST_ID, migrated);
      return migrated;
    }
    return hostId;
  }

  const generated = `urn:uuid:${crypto.randomUUID()}`;
  db.setSetting(CHATGPT_SETTINGS_KEYS.HOST_ID, generated);
  return generated;
}

/**
 * Retrieve the persistent host identifier from storage.
 * @param {Object} db - Database access wrapper.
 * @returns {string|null}
 */
function getHostId(db) {
  const value = db.getSetting(CHATGPT_SETTINGS_KEYS.HOST_ID);
  return value ? value.trim() : null;
}

/**
 * Save encrypted ChatGPT credentials to local settings.
 * @param {Object} db - Database access wrapper.
 * @param {{accessToken: string, refreshToken: string, idToken?: string}} credentials
 * @returns {{success: boolean, error?: string}}
 */
function saveEncryptedCredentials(db, credentials) {
  if (!isEncryptionAvailable()) {
    return { success: false, error: 'Encryption is not available on this system.' };
  }

  if (!credentials || !credentials.accessToken || !credentials.refreshToken) {
    return { success: false, error: 'Incomplete credentials payload.' };
  }

  const serialized = JSON.stringify({
    accessToken: credentials.accessToken,
    refreshToken: credentials.refreshToken,
    idToken: credentials.idToken || null,
    savedAt: Date.now()
  });

  const encrypted = safeStorage.encryptString(serialized);
  db.setSetting(CHATGPT_SETTINGS_KEYS.CREDENTIALS, encrypted.toString('base64'));
  return { success: true };
}

/**
 * Read and decrypt ChatGPT credentials from local settings.
 * @param {Object} db - Database access wrapper.
 * @returns {{accessToken: string, refreshToken: string, idToken: string|null, savedAt: number}|null}
 */
function getDecryptedCredentials(db) {
  const encoded = db.getSetting(CHATGPT_SETTINGS_KEYS.CREDENTIALS);
  if (!encoded || !isEncryptionAvailable()) {
    return null;
  }

  try {
    const buffer = Buffer.from(encoded, 'base64');
    const decrypted = safeStorage.decryptString(buffer);
    return JSON.parse(decrypted);
  } catch {
    return null;
  }
}

/**
 * Clear stored ChatGPT credentials from local settings.
 * @param {Object} db - Database access wrapper.
 */
function clearCredentials(db) {
  db.setSetting(CHATGPT_SETTINGS_KEYS.CREDENTIALS, '');
}

/**
 * Save ChatGPT account profile metadata.
 * @param {Object} db - Database access wrapper.
 * @param {Object} profile - Sanitized profile data.
 */
function saveProfile(db, profile) {
  if (!profile) {
    db.setSetting(CHATGPT_SETTINGS_KEYS.PROFILE, '');
    return;
  }
  db.setSetting(CHATGPT_SETTINGS_KEYS.PROFILE, JSON.stringify(profile));
}

/**
 * Read ChatGPT account profile metadata.
 * @param {Object} db - Database access wrapper.
 * @returns {Object|null}
 */
function getProfile(db) {
  const value = db.getSetting(CHATGPT_SETTINGS_KEYS.PROFILE);
  if (!value) return null;

  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/**
 * Clear stored ChatGPT account profile metadata.
 * @param {Object} db - Database access wrapper.
 */
function clearProfile(db) {
  db.setSetting(CHATGPT_SETTINGS_KEYS.PROFILE, '');
}

/**
 * Save ChatGPT session metadata (scopes, expiration, plan eligibility).
 * @param {Object} db - Database access wrapper.
 * @param {Object} session - Session metadata.
 */
function saveSession(db, session) {
  if (!session) {
    db.setSetting(CHATGPT_SETTINGS_KEYS.SESSION, '');
    return;
  }
  db.setSetting(CHATGPT_SETTINGS_KEYS.SESSION, JSON.stringify(session));
}

/**
 * Read ChatGPT session metadata.
 * @param {Object} db - Database access wrapper.
 * @returns {Object|null}
 */
function getSession(db) {
  const value = db.getSetting(CHATGPT_SETTINGS_KEYS.SESSION);
  if (!value) return null;

  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/**
 * Clear stored ChatGPT session metadata.
 * @param {Object} db - Database access wrapper.
 */
function clearSession(db) {
  db.setSetting(CHATGPT_SETTINGS_KEYS.SESSION, '');
}

/**
 * Save cached discovered models for ChatGPT.
 * @param {Object} db - Database access wrapper.
 * @param {Array<Object>} models - Model list.
 */
function saveModelCache(db, models) {
  if (!Array.isArray(models)) {
    db.setSetting(CHATGPT_SETTINGS_KEYS.MODEL_CACHE, '');
    return;
  }
  const payload = {
    updatedAt: Date.now(),
    models
  };
  db.setSetting(CHATGPT_SETTINGS_KEYS.MODEL_CACHE, JSON.stringify(payload));
}

/**
 * Read cached discovered models for ChatGPT.
 * @param {Object} db - Database access wrapper.
 * @returns {{updatedAt: number, models: Array<Object>}|null}
 */
function getModelCache(db) {
  const value = db.getSetting(CHATGPT_SETTINGS_KEYS.MODEL_CACHE);
  if (!value) return null;

  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/**
 * Save selected ChatGPT model slug preference.
 * @param {Object} db - Database access wrapper.
 * @param {string} slug - Model slug.
 */
function saveSelectedModel(db, slug) {
  const normalized = typeof slug === 'string' ? slug.trim() : '';
  db.setSetting(CHATGPT_SETTINGS_KEYS.SELECTED_MODEL, normalized);
}

/**
 * Read selected ChatGPT model slug preference.
 * @param {Object} db - Database access wrapper.
 * @returns {string|null}
 */
function getSelectedModel(db) {
  const value = db.getSetting(CHATGPT_SETTINGS_KEYS.SELECTED_MODEL);
  return value && value.trim().length > 0 ? value.trim() : null;
}

module.exports = {
  CHATGPT_SETTINGS_KEYS,
  isEncryptionAvailable,
  getOrCreateHostId,
  getHostId,
  saveEncryptedCredentials,
  getDecryptedCredentials,
  clearCredentials,
  saveProfile,
  getProfile,
  clearProfile,
  saveSession,
  getSession,
  clearSession,
  saveModelCache,
  getModelCache,
  saveSelectedModel,
  getSelectedModel
};
