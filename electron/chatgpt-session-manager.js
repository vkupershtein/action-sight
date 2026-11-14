const { shell } = require('electron');
const crypto = require('node:crypto');
const { isEncryptionAvailable, getOrCreateHostId } = require('./chatgpt-token-store');
const { ChatGptAccountStore } = require('./chatgpt-account-store');
const { ChatGptAuthClient, makeOAuthError, requireIssuedClientId, TERMINAL_REFRESH_ERRORS, DYNAMIC_CLIENT_ID } = require('./chatgpt-auth-client');
const { createPkceMaterial, createState, createNonce, buildAuthorizationUrl, startLoopbackListener } = require('./chatgpt-oauth-helper');

const TOKEN_REFRESH_LEEWAY_MS = 5 * 60 * 1000;
const PLAN_USE_SCOPE = 'chatgpt.tokens.use.direct';

/** Build session metadata from the granted scopes and actual token expiry. */
function sessionFromTokens(payload, previous = {}) {
  const scopes = typeof payload.scope === 'string' ? payload.scope.split(/\s+/).filter(Boolean) : previous.scopes || [];
  return {
    scopes, hasPlanUse: scopes.includes(PLAN_USE_SCOPE), expiresAt: Date.now() + payload.expires_in * 1000,
    expiresIn: payload.expires_in, earliestRefreshAt: payload.earliest_refresh_at ?? previous.earliestRefreshAt ?? null
  };
}

class ChatGptSessionManager {
  /** Initialize protected account storage and the shared OpenAI authentication adapter. */
  constructor(db, { fetchFn, onStatusChanged, onSessionChanged } = {}) {
    this.db = db;
    this.store = new ChatGptAccountStore(db);
    this.authClient = new ChatGptAuthClient({ fetchFn });
    this.onStatusChanged = onStatusChanged;
    this.onSessionChanged = onSessionChanged;
    this.attempt = null;
    this.refreshes = new Map();
    this.lastError = null;
    this.disconnecting = false;
  }

  /** Prepare this installation's stable host identity before opening a browser. */
  init() {
    return { encryptionAvailable: isEncryptionAvailable(), hostId: getOrCreateHostId(this.db) };
  }

  /** Notify renderers only after state transitions are visible through getStatus. */
  notify() { this.onStatusChanged?.(); }

  /** Return only display metadata, opaque registration IDs and connection state. */
  getStatus() {
    let state;
    try { state = this.store.load(); } catch (error) {
      return { connected: false, authInProgress: Boolean(this.attempt), error: error.message, accounts: [] };
    }
    const account = state.accounts.find((item) => item.id === state.activeId);
    const connected = Boolean(account?.identityVerified && account?.credentials?.accessToken && !this.disconnecting);
    return {
      connected, authInProgress: Boolean(this.attempt), disconnecting: this.disconnecting,
      email: account?.profile?.email || null, name: account?.profile?.name || null,
      hasPlanUse: Boolean(connected && account?.session?.hasPlanUse), scopes: account?.session?.scopes || [],
      expiresAt: account?.session?.expiresAt || null, selectedModel: account?.selectedModel || null,
      activeAccountId: state.activeId, pendingAccountId: state.pendingId || null, error: this.lastError,
      accounts: state.accounts.map((item, index) => ({ id: item.id, label: `${item.profile.email || item.profile.name || 'ChatGPT'} (Account ${index + 1})` }))
    };
  }

  /** Reject stale or cancelled work before it can replace saved credentials. */
  assertAttempt(attempt) {
    if (this.attempt !== attempt || attempt.controller.signal.aborted) throw makeOAuthError('Authorization cancelled.', 'AUTH_CANCELLED');
  }

  /** Validate callback registration metadata before exchanging a single-use code. */
  resolveClientId(callback, selected) {
    if (selected) {
      if (callback.clientId && callback.clientId !== selected.id) throw makeOAuthError('The callback does not match the selected ChatGPT registration.', 'CLIENT_ID_MISMATCH');
      return requireIssuedClientId(selected.id);
    }
    return requireIssuedClientId(callback.clientId);
  }

  /** Start registration or deliberate reauthorization while keeping the active account intact. */
  async startAuthorization({ openBrowser, timeoutMs, accountId, newAccount = false } = {}) {
    if (!isEncryptionAvailable()) throw makeOAuthError('Secure encryption is not available on this platform.', 'ENCRYPTION_UNAVAILABLE');
    if (this.disconnecting) throw makeOAuthError('ChatGPT is signing out. Please wait.', 'SESSION_BUSY');
    this.cancelAuthorization();
    let state;
    try {
      state = this.store.load();
    } catch (error) {
      if (error?.code !== 'CREDENTIAL_STORAGE_ERROR') throw error;
      this.store.reset();
      state = { version: 1, activeId: null, accounts: [] };
    }
    const selectedId = newAccount ? null : accountId || state.activeId || state.pendingId;
    const selected = selectedId ? state.accounts.find((item) => item.id === selectedId) : null;
    if (selectedId && !selected) throw makeOAuthError('The selected ChatGPT account is unavailable.', 'ACCOUNT_NOT_FOUND');
    const attempt = { controller: new AbortController(), listener: null };
    this.attempt = attempt;
    this.lastError = null;
    this.notify();
    let browserPromise;
    try {
      const { verifier, challenge } = createPkceMaterial();
      const oauthState = createState();
      const nonce = createNonce();
      attempt.listener = await startLoopbackListener({ expectedState: oauthState, timeoutMs, onCancel: () => attempt.controller.abort() });
      this.assertAttempt(attempt);
      const url = buildAuthorizationUrl({
        clientId: selected?.id || DYNAMIC_CLIENT_ID, redirectUri: attempt.listener.redirectUri,
        codeChallenge: challenge, state: oauthState, nonce, hostId: getOrCreateHostId(this.db),
        idTokenHint: selected?.credentials?.idToken, loginHint: selected?.identityVerified ? selected.profile.email : null,
        requestConsent: Boolean(selected?.identityVerified && !selected.session?.hasPlanUse)
      });
      browserPromise = Promise.resolve().then(() => (openBrowser || shell.openExternal)(url)).catch(() => {
        throw makeOAuthError('Could not open the ChatGPT sign-in page. Please try again.', 'BROWSER_OPEN_FAILED');
      });
      const callback = await Promise.race([
        attempt.listener.completionPromise,
        browserPromise.then(() => new Promise(() => {}))
      ]);
      this.assertAttempt(attempt);
      const clientId = this.resolveClientId(callback, selected);
      this.store.retainRegistration(clientId);
      const payload = await this.authClient.exchangeCodeForTokens({ clientId, code: callback.code, codeVerifier: verifier, redirectUri: callback.redirectUri, signal: attempt.controller.signal });
      this.assertAttempt(attempt);
      const identity = await this.authClient.validateIdToken(payload.id_token, { clientId, nonce, signal: attempt.controller.signal });
      this.assertAttempt(attempt);
      if (!identity.valid) throw makeOAuthError(identity.error, 'INVALID_ID_TOKEN');
      if (selected?.identityVerified && (identity.claims.sub !== selected.profile.accountId || identity.claims.iss !== selected.profile.issuer)) throw makeOAuthError('Sign-in returned a different account. Use Add another account to switch.', 'IDENTITY_MISMATCH');
      const existing = this.store.load().accounts.find((item) => item.id === clientId);
      if (existing?.identityVerified && identity.claims.sub !== existing.profile.accountId) throw makeOAuthError('Registration identity mismatch.', 'IDENTITY_MISMATCH');
      const account = {
        id: clientId, identityVerified: true, sessionId: crypto.randomUUID(),
        profile: { issuedClientId: clientId, issuer: identity.claims.iss, accountId: identity.claims.sub, email: identity.claims.email || null, name: identity.claims.name || null },
        credentials: { accessToken: payload.access_token, refreshToken: payload.refresh_token, idToken: payload.id_token, nonce },
        session: sessionFromTokens(payload), modelCache: null, selectedModel: existing?.selectedModel || null
      };
      this.onSessionChanged?.();
      this.store.put(account, true);
      attempt.listener.complete(true);
      await browserPromise.catch(() => {});
      return { ...this.getStatus(), authInProgress: false };
    } catch (error) {
      attempt.controller.abort();
      attempt.listener?.complete(false);
      if (browserPromise) await browserPromise.catch(() => {});
      if (this.attempt === attempt) this.lastError = error.message;
      throw error;
    } finally {
      attempt.listener?.cancel();
      if (this.attempt === attempt) { this.attempt = null; this.notify(); }
    }
  }

  /** Cancel callback waiting and token validation, preventing late credential writes. */
  cancelAuthorization() {
    const attempt = this.attempt;
    if (!attempt) return;
    this.attempt = null;
    attempt.controller.abort();
    attempt.listener?.cancel();
    this.notify();
  }

  /** Require a verified inference-ready account before sending a plan-funded request. */
  requireActiveAccount() {
    const account = this.store.active();
    if (this.disconnecting || !account?.identityVerified || !account?.credentials?.refreshToken) throw makeOAuthError('Sign in to ChatGPT to continue.', 'NOT_CONNECTED');
    if (!account.session?.hasPlanUse) throw makeOAuthError('ChatGPT plan usage is not enabled. Reconnect to grant access.', 'PLAN_USE_NOT_ENABLED');
    return account;
  }

  /** Verify that asynchronous token work still belongs to the same renewable session. */
  assertSession(account) {
    const current = this.store.active();
    if (current?.id !== account.id || current?.sessionId !== account.sessionId || !current.credentials) throw makeOAuthError('The ChatGPT account changed. Please retry.', 'SESSION_CHANGED');
  }

  /** Serialize rotating refresh tokens and retain credentials across transient failures. */
  async refreshSessionIfNeeded({ force = false } = {}) {
    const account = this.requireActiveAccount();
    const key = account.sessionId;
    if (this.refreshes.has(key)) return this.refreshes.get(key);
    if (!force && account.session.expiresAt - Date.now() > TOKEN_REFRESH_LEEWAY_MS) return account.credentials.accessToken;
    const promise = this.refreshAccount(account);
    this.refreshes.set(key, promise);
    try { return await promise; } finally { if (this.refreshes.get(key) === promise) this.refreshes.delete(key); }
  }

  /** Refresh one account and atomically commit credentials, grant metadata and expiry. */
  async refreshAccount(account) {
    try {
      const payload = await this.authClient.refreshTokens({ clientId: account.id, refreshToken: account.credentials.refreshToken });
      this.assertSession(account);
      let idToken = account.credentials.idToken;
      if (payload.id_token) {
        const identity = await this.authClient.validateIdToken(payload.id_token, { clientId: account.id, nonce: account.credentials.nonce, requireNonce: false });
        this.assertSession(account);
        if (!identity.valid || identity.claims.sub !== account.profile.accountId || identity.claims.iss !== account.profile.issuer) throw makeOAuthError('Refreshed ChatGPT identity could not be verified. Please reconnect.', 'INVALID_ID_TOKEN');
        idToken = payload.id_token;
      }
      const updated = { ...this.store.active(), credentials: { ...account.credentials, accessToken: payload.access_token, refreshToken: payload.refresh_token, idToken }, session: sessionFromTokens(payload, account.session) };
      this.store.put(updated);
      this.notify();
      if (this.disconnecting) throw makeOAuthError('ChatGPT is signing out.', 'SESSION_CHANGED');
      if (!updated.session.hasPlanUse) throw makeOAuthError('ChatGPT plan usage is not enabled. Reconnect to grant access.', 'PLAN_USE_NOT_ENABLED');
      return payload.access_token;
    } catch (error) {
      if (TERMINAL_REFRESH_ERRORS.has(error.oauthCode)) {
        const current = this.store.active();
        if (current?.sessionId === account.sessionId) {
          this.store.put({ ...current, credentials: null, session: null, sessionId: crypto.randomUUID(), modelCache: null });
          this.lastError = 'Your ChatGPT session expired. Please reconnect.';
          this.onSessionChanged?.();
          this.notify();
        }
      }
      throw error;
    }
  }

  /** Obtain a token without allowing identity-only grants to invoke inference. */
  async getValidAccessToken() { return this.refreshSessionIfNeeded(); }

  /** Sign out locally, revoke the renewable session and preserve the account registration. */
  async disconnect({ revoke = true } = {}) {
    this.cancelAuthorization();
    if (this.disconnecting) throw makeOAuthError('ChatGPT is already signing out.', 'SESSION_BUSY');
    let account = null;
    try {
      account = this.store.active();
    } catch (error) {
      if (error?.code !== 'CREDENTIAL_STORAGE_ERROR') throw error;
      this.store.reset();
      this.lastError = null;
      this.onSessionChanged?.();
      this.notify();
      return { ...this.getStatus(), revocationConfirmed: false };
    }
    this.disconnecting = true;
    this.onSessionChanged?.();
    this.notify();
    let revoked = true;
    try {
      const refresh = account?.sessionId && this.refreshes.get(account.sessionId);
      if (refresh) await refresh.catch(() => {});
      const latest = this.store.active();
      if (revoke && latest?.credentials?.refreshToken) revoked = await this.authClient.revokeToken({ clientId: latest.id, token: latest.credentials.refreshToken });
      if (account) this.store.put({ ...account, credentials: null, session: null, sessionId: crypto.randomUUID(), modelCache: null });
      this.lastError = revoked ? null : 'Signed out locally. Remote revocation was not confirmed; disconnect ActionSight in ChatGPT Settings.';
    } finally { this.disconnecting = false; this.notify(); }
    return { ...this.getStatus(), revocationConfirmed: revoked };
  }

  /** Cache models for only the currently selected registration. */
  setModelCache(models) {
    const account = this.store.active();
    if (account) this.store.put({ ...account, modelCache: Array.isArray(models) ? models : null });
  }

  /** Read the selected registration's cached model catalog. */
  getModelCache() { return this.store.active()?.modelCache || null; }

  /** Save a model preference alongside its owning registration. */
  setSelectedModel(slug) {
    const account = this.store.active();
    if (account) this.store.put({ ...account, selectedModel: typeof slug === 'string' ? slug.trim() : null });
  }

  /** Read the selected registration's model preference. */
  getSelectedModel() { return this.store.active()?.selectedModel || null; }
}

module.exports = { ChatGptSessionManager, PLAN_USE_SCOPE };
