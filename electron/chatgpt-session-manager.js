const { shell } = require('electron');
const log = require('electron-log');
const {
  isEncryptionAvailable,
  getOrCreateHostId,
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
} = require('./chatgpt-token-store');
const {
  makeOAuthError,
  createPkceMaterial,
  createState,
  createNonce,
  validateIdToken,
  buildAuthorizationUrl,
  startLoopbackListener,
  exchangeCodeForTokens,
  refreshTokens,
  revokeToken,
  DYNAMIC_CLIENT_ID
} = require('./chatgpt-oauth-helper');

const TOKEN_REFRESH_LEEWAY_MS = 5 * 60 * 1000;
const PLAN_USE_SCOPE = 'chatgpt.tokens.use.direct';

class ChatGptSessionManager {
  /**
   * Initialize session manager with database adapter.
   * @param {Object} db - Database wrapper.
   */
  constructor(db) {
    this.db = db;
    this.activeAuthCancel = null;
    this.refreshPromise = null;
    this.lastError = null;
  }

  /**
   * Initialize local host identifier and verify storage encryption.
   * @returns {{encryptionAvailable: boolean, hostId: string}}
   */
  init() {
    const encryptionAvailable = isEncryptionAvailable();
    const hostId = getOrCreateHostId(this.db);
    return { encryptionAvailable, hostId };
  }

  /**
   * Return a sanitized status object suitable for renderer IPC.
   * @returns {{connected: boolean, email: string|null, name: string|null, hasPlanUse: boolean, scopes: Array<string>, error: string|null, issuedClientId: string|null, expiresAt: number|null, selectedModel: string|null}}
   */
  getStatus() {
    const profile = getProfile(this.db);
    const session = getSession(this.db);
    const credentials = getDecryptedCredentials(this.db);
    const selectedModel = getSelectedModel(this.db);

    const connected = Boolean(profile && credentials && credentials.accessToken);

    return {
      connected,
      email: profile?.email || null,
      name: profile?.name || null,
      hasPlanUse: Boolean(session?.hasPlanUse),
      scopes: Array.isArray(session?.scopes) ? session.scopes : [],
      error: this.lastError,
      issuedClientId: profile?.issuedClientId || null,
      expiresAt: session?.expiresAt || null,
      selectedModel
    };
  }

  /**
   * Start interactive OAuth authorization using the loopback flow.
   * @param {Object} [options]
   * @param {Function} [options.openBrowser] - Custom browser launcher.
   * @param {number} [options.timeoutMs] - Ephemeral server timeout.
   * @returns {Promise<Object>}
   */
  async startAuthorization({ openBrowser, timeoutMs } = {}) {
    if (!isEncryptionAvailable()) {
      const err = makeOAuthError('Secure encryption is not available on this platform.', 'ENCRYPTION_UNAVAILABLE');
      this.lastError = err.message;
      throw err;
    }

    if (this.activeAuthCancel) {
      this.activeAuthCancel('Superseded by new authorization request.');
      this.activeAuthCancel = null;
    }

    this.lastError = null;
    const hostId = getOrCreateHostId(this.db);
    const existingProfile = getProfile(this.db);
    const clientId = existingProfile?.issuedClientId || DYNAMIC_CLIENT_ID;

    const { verifier, challenge } = createPkceMaterial();
    const state = createState();
    const nonce = createNonce();

    const listener = await startLoopbackListener({
      expectedState: state,
      timeoutMs
    });

    this.activeAuthCancel = listener.cancel;

    const authUrl = buildAuthorizationUrl({
      clientId,
      redirectUri: listener.redirectUri,
      codeChallenge: challenge,
      state,
      nonce,
      hostId
    });

    try {
      if (typeof openBrowser === 'function') {
        openBrowser(authUrl);
      } else {
        await shell.openExternal(authUrl);
      }

      const callbackResult = await listener.completionPromise;

      const tokenPayload = await exchangeCodeForTokens({
        clientId,
        code: callbackResult.code,
        codeVerifier: verifier,
        redirectUri: callbackResult.redirectUri
      });

      let claims = null;
      if (tokenPayload.id_token) {
        const idTokenCheck = validateIdToken(tokenPayload.id_token, nonce);
        if (idTokenCheck.valid) {
          claims = idTokenCheck.claims;
        } else {
          log.warn('[ChatGPT] ID token validation warning:', idTokenCheck.error);
        }
      }

      const scopes = typeof tokenPayload.scope === 'string'
        ? tokenPayload.scope.split(/\s+/).filter(Boolean)
        : [];
      const hasPlanUse = scopes.includes(PLAN_USE_SCOPE);

      saveEncryptedCredentials(this.db, {
        accessToken: tokenPayload.access_token,
        refreshToken: tokenPayload.refresh_token,
        idToken: tokenPayload.id_token || null
      });

      const issuedClientId = tokenPayload.client_id || existingProfile?.issuedClientId || null;

      saveProfile(this.db, {
        accountId: claims?.sub || null,
        email: claims?.email || null,
        name: claims?.name || null,
        issuedClientId,
        connectedAt: Date.now()
      });

      const expiresInSeconds = Number(tokenPayload.expires_in) || 3600;
      saveSession(this.db, {
        scopes,
        hasPlanUse,
        expiresAt: Date.now() + (expiresInSeconds * 1000)
      });

      return this.getStatus();
    } catch (error) {
      this.lastError = error.message;
      throw error;
    } finally {
      this.activeAuthCancel = null;
    }
  }

  /**
   * Cancel any in-flight authorization attempt.
   */
  cancelAuthorization() {
    if (this.activeAuthCancel) {
      this.activeAuthCancel('Authorization cancelled by user.');
      this.activeAuthCancel = null;
    }
  }

  /**
   * Refresh the stored access token if nearing expiration.
   * @param {Object} [options]
   * @param {boolean} [options.force] - Force refresh regardless of expiry.
   * @returns {Promise<string>} Valid access token.
   */
  async refreshSessionIfNeeded({ force = false } = {}) {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    const credentials = getDecryptedCredentials(this.db);
    if (!credentials || !credentials.refreshToken) {
      throw makeOAuthError('No ChatGPT refresh token available.', 'NOT_CONNECTED');
    }

    const session = getSession(this.db);
    const expiresAt = Number(session?.expiresAt) || 0;
    const now = Date.now();

    if (!force && credentials.accessToken && (expiresAt - now > TOKEN_REFRESH_LEEWAY_MS)) {
      return credentials.accessToken;
    }

    const profile = getProfile(this.db);
    const clientId = profile?.issuedClientId || DYNAMIC_CLIENT_ID;

    this.refreshPromise = (async () => {
      try {
        const payload = await refreshTokens({
          clientId,
          refreshToken: credentials.refreshToken
        });

        const newAccessToken = payload.access_token;
        const newRefreshToken = payload.refresh_token || credentials.refreshToken;
        const newIdToken = payload.id_token || credentials.idToken;

        saveEncryptedCredentials(this.db, {
          accessToken: newAccessToken,
          refreshToken: newRefreshToken,
          idToken: newIdToken
        });

        const expiresInSeconds = Number(payload.expires_in) || 3600;
        const currentSession = getSession(this.db) || {};
        saveSession(this.db, {
          ...currentSession,
          expiresAt: Date.now() + (expiresInSeconds * 1000)
        });

        return newAccessToken;
      } catch (err) {
        log.error('[ChatGPT] Token refresh failed:', err.message);
        if (err.code === 'REFRESH_FAILED' && err.message.includes('invalid_grant')) {
          this.disconnect({ revoke: false });
        }
        throw err;
      } finally {
        this.refreshPromise = null;
      }
    })();

    return this.refreshPromise;
  }

  /**
   * Retrieve a guaranteed fresh and valid access token.
   * @returns {Promise<string>}
   */
  async getValidAccessToken() {
    return this.refreshSessionIfNeeded({ force: false });
  }

  /**
   * Disconnect ChatGPT account and revoke tokens.
   * @param {Object} [options]
   * @param {boolean} [options.revoke] - Attempt remote token revocation.
   * @returns {Promise<Object>} Sanitized status.
   */
  async disconnect({ revoke = true } = {}) {
    this.cancelAuthorization();

    const credentials = getDecryptedCredentials(this.db);
    const profile = getProfile(this.db);

    if (revoke && credentials?.refreshToken && profile?.issuedClientId) {
      try {
        await revokeToken({
          clientId: profile.issuedClientId,
          token: credentials.refreshToken
        });
      } catch (err) {
        log.warn('[ChatGPT] Token revocation request failed:', err.message);
      }
    }

    clearCredentials(this.db);
    clearProfile(this.db);
    clearSession(this.db);
    saveModelCache(this.db, null);
    this.lastError = null;

    return this.getStatus();
  }

  /**
   * Cache discovered model catalog.
   * @param {Array<Object>} models
   */
  setModelCache(models) {
    saveModelCache(this.db, models);
  }

  /**
   * Retrieve cached model catalog.
   * @returns {Array<Object>|null}
   */
  getModelCache() {
    const cached = getModelCache(this.db);
    return cached?.models || null;
  }

  /**
   * Set user preferred model slug.
   * @param {string} slug
   */
  setSelectedModel(slug) {
    saveSelectedModel(this.db, slug);
  }

  /**
   * Get user preferred model slug.
   * @returns {string|null}
   */
  getSelectedModel() {
    return getSelectedModel(this.db);
  }
}

module.exports = {
  ChatGptSessionManager,
  PLAN_USE_SCOPE
};
