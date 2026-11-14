const { safeStorage } = require('electron');
const {
  CHATGPT_SETTINGS_KEYS, getProfile, getDecryptedCredentials, getSession,
  getModelCache, getSelectedModel, isEncryptionAvailable
} = require('./chatgpt-token-store');
const { makeOAuthError, DYNAMIC_CLIENT_ID } = require('./chatgpt-auth-client');

const ACCOUNTS_KEY = 'chatgpt_accounts_encrypted';

class ChatGptAccountStore {
  /** Keep registrations, credentials and active selection in one encrypted settings row. */
  constructor(db) { this.db = db; }

  /** Load protected registrations, retaining older metadata for deliberate reauthorization. */
  load() {
    const encoded = this.db.getSetting(ACCOUNTS_KEY);
    if (encoded) {
      try {
        const value = JSON.parse(safeStorage.decryptString(Buffer.from(encoded, 'base64')));
        if (value.version !== 1 || !Array.isArray(value.accounts)) throw new Error('Invalid account store');
        return value;
      } catch {
        throw makeOAuthError('ChatGPT credentials could not be decrypted. Check OS secure storage and retry.', 'CREDENTIAL_STORAGE_ERROR');
      }
    }
    const profile = getProfile(this.db);
    if (!profile?.issuedClientId || profile.issuedClientId === DYNAMIC_CLIENT_ID) return { version: 1, activeId: null, accounts: [] };
    const account = {
      id: profile.issuedClientId, profile, credentials: getDecryptedCredentials(this.db),
      session: getSession(this.db), modelCache: getModelCache(this.db)?.models || null,
      selectedModel: getSelectedModel(this.db), identityVerified: false
    };
    return { version: 1, activeId: account.id, accounts: [account] };
  }

  /** Encrypt and atomically replace the complete registration state in one database write. */
  save(state) {
    if (!isEncryptionAvailable()) throw makeOAuthError('Secure encryption is not available on this platform.', 'ENCRYPTION_UNAVAILABLE');
    const encrypted = safeStorage.encryptString(JSON.stringify(state));
    this.db.setSetting(ACCOUNTS_KEY, encrypted.toString('base64'));
    this.clearLegacyRecords();
  }

  /** Remove superseded copies after the protected state was saved successfully. */
  clearLegacyRecords() {
    for (const key of Object.values(CHATGPT_SETTINGS_KEYS)) {
      if (key !== CHATGPT_SETTINGS_KEYS.HOST_ID && this.db.getSetting(key)) this.db.setSetting(key, '');
    }
  }

  /** Clear unreadable encrypted account state so a fresh sign-in can proceed. */
  reset() {
    this.db.setSetting(ACCOUNTS_KEY, '');
    this.clearLegacyRecords();
  }

  /** Read the selected registration without returning secrets to the renderer. */
  active() {
    const state = this.load();
    return state.accounts.find((account) => account.id === state.activeId) || null;
  }

  /** Retain a callback-issued registration for retry without replacing the active identity. */
  retainRegistration(id) {
    const state = this.load();
    if (state.accounts.some((account) => account.id === id)) return;
    state.accounts.push({ id, profile: { issuedClientId: id }, credentials: null, session: null, identityVerified: false });
    state.pendingId = id;
    this.save(state);
  }

  /** Replace one registration and optionally make it active in the same atomic write. */
  put(account, activate = false) {
    const state = this.load();
    const index = state.accounts.findIndex((item) => item.id === account.id);
    if (index < 0) state.accounts.push(account);
    else state.accounts[index] = account;
    if (activate) {
      state.activeId = account.id;
      if (state.pendingId === account.id) state.pendingId = null;
    }
    this.save(state);
  }
}

module.exports = { ChatGptAccountStore, ACCOUNTS_KEY };
