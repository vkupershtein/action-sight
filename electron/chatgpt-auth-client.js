const crypto = require('node:crypto');

const OPENAI_AUTH_BASE = 'https://auth.openai.com';
const OPENAI_TOKEN_URL = `${OPENAI_AUTH_BASE}/api/accounts/oauth/token`;
const DEFAULT_RESOURCE = 'https://api.openai.com/v1';
const DYNAMIC_CLIENT_ID = 'dynamic_agent_client';
const REQUEST_TIMEOUT_MS = 20000;
const CACHE_TTL_MS = 60 * 60 * 1000;
const TERMINAL_REFRESH_ERRORS = new Set([
  'invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired',
  'refresh_token_invalidated', 'refresh_token_reused'
]);

/** Create a safe, machine-readable OAuth error. */
function makeOAuthError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/** Require an issued registration rather than the dynamic registration entry point. */
function requireIssuedClientId(clientId) {
  if (typeof clientId !== 'string' || !clientId.trim() || clientId === DYNAMIC_CLIENT_ID) {
    throw makeOAuthError('ChatGPT registration is incomplete. Please sign in again.', 'MISSING_CLIENT_ID');
  }
  return clientId;
}

/** Decode an untrusted JWT payload for display-independent parsing only. */
function parseJwtPayload(token) {
  try {
    if (typeof token !== 'string' || token.split('.').length !== 3) return null;
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  } catch { return null; }
}

/** Verify an OpenAI ID token with trusted JWKS and required OIDC claims. */
function verifyIdToken(idToken, { clientId, nonce, keys, issuer = OPENAI_AUTH_BASE, requireNonce = true }) {
  try {
    requireIssuedClientId(clientId);
    const claims = parseJwtPayload(idToken);
    if (!claims || typeof claims !== 'object') throw new Error('Malformed ID token.');
    const [encodedHeader, encodedClaims, signature] = idToken.split('.');
    const header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8'));
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.crit?.length) throw new Error('Unsupported ID token signature algorithm or key.');
    const matching = keys.filter((key) => key.kid === header.kid && key.kty === 'RSA'
      && (!key.use || key.use === 'sig') && (!key.alg || key.alg === 'RS256')
      && (!key.key_ops || key.key_ops.includes('verify')));
    if (matching.length !== 1) throw new Error('ID token signing key was not found.');
    const publicKey = crypto.createPublicKey({ key: matching[0], format: 'jwk' });
    if (!crypto.verify('RSA-SHA256', Buffer.from(`${encodedHeader}.${encodedClaims}`), publicKey, Buffer.from(signature, 'base64url'))) throw new Error('ID token signature verification failed.');
    if (claims.iss !== issuer) throw new Error('ID token issuer mismatch.');
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(clientId) || (audiences.length > 1 && claims.azp !== clientId)
      || (claims.azp && claims.azp !== clientId)) throw new Error('ID token audience mismatch.');
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(claims.exp) || claims.exp <= now) throw new Error('ID token is missing expiration or has expired.');
    if (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now + 60)) throw new Error('ID token is not yet valid.');
    if (claims.iat !== undefined && (!Number.isFinite(claims.iat) || claims.iat > now + 60)) throw new Error('ID token issued-at time is invalid.');
    if ((requireNonce || claims.nonce !== undefined) && (!nonce || claims.nonce !== nonce)) throw new Error('ID token nonce mismatch.');
    if (typeof claims.sub !== 'string' || !claims.sub) throw new Error('ID token subject is missing.');
    return { valid: true, claims };
  } catch (error) { return { valid: false, error: error.message }; }
}

/** Accept discovery URLs only from the fixed OpenAI authentication origin. */
function trustedAuthUrl(value) {
  const url = new URL(value);
  if (url.origin !== OPENAI_AUTH_BASE || url.username || url.password || url.hash) throw makeOAuthError('OpenAI authentication discovery returned an invalid endpoint.', 'INVALID_DISCOVERY');
  return url.toString();
}

class ChatGptAuthClient {
  /** Initialize the shared HTTP adapter with an optional isolated test transport. */
  constructor({ fetchFn = globalThis.fetch } = {}) {
    this.fetchFn = fetchFn;
    this.discovery = null;
    this.jwks = null;
  }

  /** Fetch authentication JSON with a bounded timeout and sanitized failures. */
  async request(url, { body, signal } = {}) {
    const controller = new AbortController();
    /** Propagate caller cancellation without exposing request contents. */
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) controller.abort();
    const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
    try {
      const response = await this.fetchFn(url, {
        method: body ? 'POST' : 'GET', redirect: 'error',
        headers: body ? { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' } : { Accept: 'application/json' },
        ...(body ? { body: body.toString() } : {}), signal: controller.signal
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const candidate = typeof payload?.error === 'string' ? payload.error : payload?.error?.code;
        const oauthCode = typeof candidate === 'string' && /^[a-z_]{1,80}$/.test(candidate) ? candidate : null;
        const error = makeOAuthError(`OpenAI authentication request failed (HTTP ${response.status}${oauthCode ? `, ${oauthCode}` : ''}).`, 'AUTH_HTTP_ERROR');
        error.oauthCode = oauthCode;
        error.status = response.status;
        throw error;
      }
      return payload;
    } catch (error) {
      if (error.code === 'AUTH_HTTP_ERROR') throw error;
      if (signal?.aborted) throw makeOAuthError('Authorization cancelled.', 'AUTH_CANCELLED');
      throw makeOAuthError('Could not reach OpenAI authentication. Please retry.', 'AUTH_NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }

  /** Discover and cache trusted issuer, signing keys URL, and revocation endpoint. */
  async getDiscovery(signal) {
    if (this.discovery?.expiresAt > Date.now()) return this.discovery.value;
    const payload = await this.request(`${OPENAI_AUTH_BASE}/.well-known/openid-configuration`, { signal });
    if (payload?.issuer !== OPENAI_AUTH_BASE) throw makeOAuthError('OpenAI issuer discovery failed.', 'INVALID_DISCOVERY');
    const value = { issuer: payload.issuer, jwksUri: trustedAuthUrl(payload.jwks_uri), revocationEndpoint: trustedAuthUrl(payload.revocation_endpoint) };
    this.discovery = { value, expiresAt: Date.now() + CACHE_TTL_MS };
    return value;
  }

  /** Fetch public signing keys, refreshing cached keys when the provider rotates them. */
  async getSigningKeys(idToken, signal) {
    const discovery = await this.getDiscovery(signal);
    let kid;
    try { kid = JSON.parse(Buffer.from(idToken.split('.')[0], 'base64url').toString()).kid; } catch { return []; }
    if (this.jwks?.expiresAt > Date.now() && this.jwks.keys.some((key) => key.kid === kid)) return this.jwks.keys;
    const payload = await this.request(discovery.jwksUri, { signal });
    if (!Array.isArray(payload?.keys)) throw makeOAuthError('OpenAI signing keys are unavailable.', 'INVALID_JWKS');
    this.jwks = { keys: payload.keys, expiresAt: Date.now() + CACHE_TTL_MS };
    return payload.keys;
  }

  /** Validate identity cryptographically before any account credentials are committed. */
  async validateIdToken(idToken, { clientId, nonce, signal, requireNonce = true }) {
    if (typeof idToken !== 'string' || !idToken) return { valid: false, error: 'Missing ID token.' };
    return verifyIdToken(idToken, { clientId, nonce, requireNonce, keys: await this.getSigningKeys(idToken, signal) });
  }

  /** Exchange a single-use code using its issued client ID and exact redirect URI. */
  async exchangeCodeForTokens({ clientId, code, codeVerifier, redirectUri, signal }) {
    requireIssuedClientId(clientId);
    const body = new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, code, code_verifier: codeVerifier, redirect_uri: redirectUri, resource: DEFAULT_RESOURCE });
    const payload = await this.request(OPENAI_TOKEN_URL, { body, signal });
    this.validateTokenResponse(payload, true);
    return payload;
  }

  /** Refresh a rotating grant with its saved issued client ID. */
  async refreshTokens({ clientId, refreshToken, signal }) {
    requireIssuedClientId(clientId);
    const body = new URLSearchParams({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken, resource: DEFAULT_RESOURCE });
    const payload = await this.request(OPENAI_TOKEN_URL, { body, signal });
    this.validateTokenResponse(payload, false);
    return payload;
  }

  /** Reject incomplete token responses rather than accepting empty credentials. */
  validateTokenResponse(payload, requireIdentity) {
    if (typeof payload?.access_token !== 'string' || !payload.access_token
      || typeof payload?.refresh_token !== 'string' || !payload.refresh_token
      || (requireIdentity && (typeof payload?.id_token !== 'string' || !payload.id_token))
      || !Number.isFinite(payload?.expires_in) || payload.expires_in <= 0
      || String(payload?.token_type).toLowerCase() !== 'bearer') throw makeOAuthError('OpenAI returned incomplete credentials. Please sign in again.', 'INVALID_TOKEN_RESPONSE');
  }

  /** Revoke the renewable session using discovery, retrying a transient failure once. */
  async revokeToken({ clientId, token }) {
    if (!token) return true;
    requireIssuedClientId(clientId);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const discovery = await this.getDiscovery();
        const body = new URLSearchParams({ client_id: clientId, token, token_type_hint: 'refresh_token' });
        await this.request(discovery.revocationEndpoint, { body });
        return true;
      } catch (error) {
        if (attempt || (error.status && error.status < 500)) return false;
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    }
    return false;
  }
}

module.exports = { ChatGptAuthClient, makeOAuthError, parseJwtPayload, verifyIdToken, requireIssuedClientId, TERMINAL_REFRESH_ERRORS, OPENAI_AUTH_BASE, OPENAI_TOKEN_URL, DEFAULT_RESOURCE, DYNAMIC_CLIENT_ID };
