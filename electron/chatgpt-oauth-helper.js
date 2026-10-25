const http = require('http');
const crypto = require('crypto');

const OPENAI_AUTH_BASE = 'https://auth.openai.com';
const OPENAI_AUTHORIZE_URL = `${OPENAI_AUTH_BASE}/api/accounts/authorize`;
const OPENAI_TOKEN_URL = `${OPENAI_AUTH_BASE}/api/accounts/oauth/token`;
const OPENAI_REVOKE_URL = `${OPENAI_AUTH_BASE}/api/accounts/oauth/revoke`;
const DEFAULT_RESOURCE = 'https://api.openai.com/v1';
const DEFAULT_SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const DYNAMIC_CLIENT_ID = 'dynamic_agent_client';
const AGENT_NAME_HINT = 'PromptCatcher';
const DEFAULT_TIMEOUT_MS = 180000;
const HTTP_REQUEST_TIMEOUT_MS = 20000;

/**
 * Custom error builder for ChatGPT OAuth operations.
 * @param {string} message - Error description.
 * @param {string} code - Machine-readable error code.
 * @returns {Error}
 */
function makeOAuthError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * Base64 URL encode a binary buffer.
 * @param {Buffer} buffer - Raw bytes.
 * @returns {string}
 */
function base64UrlEncode(buffer) {
  return buffer
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

/**
 * Generate PKCE code verifier and SHA256 challenge.
 * @returns {{verifier: string, challenge: string}}
 */
function createPkceMaterial() {
  const verifier = base64UrlEncode(crypto.randomBytes(64));
  const challenge = base64UrlEncode(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

/**
 * Generate a cryptographically random OAuth state string.
 * @returns {string}
 */
function createState() {
  return base64UrlEncode(crypto.randomBytes(24));
}

/**
 * Generate a cryptographically random OAuth nonce string.
 * @returns {string}
 */
function createNonce() {
  return base64UrlEncode(crypto.randomBytes(24));
}

/**
 * Safely parse a JWT payload without verifying signature.
 * @param {string} token - Raw JWT string.
 * @returns {Object|null}
 */
function parseJwtPayload(token) {
  if (typeof token !== 'string' || !token.includes('.')) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length < 2) {
    return null;
  }
  try {
    const raw = Buffer.from(parts[1], 'base64url').toString('utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Validate essential ID token claims.
 * @param {string} idToken - Raw ID token JWT.
 * @param {string} expectedNonce - Nonce sent in authorization request.
 * @returns {{valid: boolean, error?: string, claims?: Object}}
 */
function validateIdToken(idToken, expectedNonce) {
  const claims = parseJwtPayload(idToken);
  if (!claims || typeof claims !== 'object') {
    return { valid: false, error: 'Malformed ID token structure.' };
  }

  if (expectedNonce && claims.nonce !== expectedNonce) {
    return { valid: false, error: 'ID token nonce mismatch.' };
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (claims.exp && claims.exp < nowSeconds) {
    return { valid: false, error: 'ID token has expired.' };
  }

  if (claims.iss && !String(claims.iss).includes('auth.openai.com')) {
    return { valid: false, error: `Unexpected token issuer: ${claims.iss}` };
  }

  return { valid: true, claims };
}

/**
 * Construct the full ChatGPT authorization URL.
 * @param {Object} params
 * @param {string} params.clientId - Issued client ID or dynamic_agent_client.
 * @param {string} params.redirectUri - Loopback callback URL.
 * @param {string} params.codeChallenge - PKCE challenge string.
 * @param {string} params.state - OAuth state string.
 * @param {string} params.nonce - Nonce string.
 * @param {string} params.hostId - Persistent ext_agent_host_id.
 * @returns {string}
 */
function buildAuthorizationUrl({
  clientId,
  redirectUri,
  codeChallenge,
  state,
  nonce,
  hostId
}) {
  const url = new URL(OPENAI_AUTHORIZE_URL);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', clientId || DYNAMIC_CLIENT_ID);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', DEFAULT_SCOPES);
  url.searchParams.set('resource', DEFAULT_RESOURCE);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('ext_agent_host_id', hostId);
  url.searchParams.set('agent_name_hint', AGENT_NAME_HINT);

  return url.toString();
}

/**
 * Send an HTML response to the loopback browser client.
 * @param {http.ServerResponse} response
 * @param {number} statusCode
 * @param {string} title
 * @param {string} message
 */
function sendLoopbackHtml(response, statusCode, title, message) {
  response.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  response.end(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <title>${title}</title>
  </head>
  <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding:32px;background:#1e202c;color:#f0f2f5;">
    <div style="max-width:480px;margin:40px auto;background:#262938;padding:24px 28px;border-radius:12px;border:1px solid #363b50;">
      <h2 style="margin:0 0 12px 0;font-size:20px;color:#ff822e;">${title}</h2>
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.5;color:#c4c8d4;">${message}</p>
      <p style="margin:0;font-size:12px;color:#878c9f;">You can close this tab and return to PromptCatcher.</p>
    </div>
  </body>
</html>`);
}

/**
 * Start an ephemeral loopback HTTP listener to receive the authorization code.
 * @param {Object} options
 * @param {string} options.expectedState - OAuth state to validate.
 * @param {number} [options.timeoutMs] - Maximum wait time before timeout.
 * @returns {Promise<{server: http.Server, redirectUri: string, completionPromise: Promise<{code: string, redirectUri: string}>, cancel: () => void}>}
 */
function startLoopbackListener({ expectedState, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  return new Promise((resolveStart, rejectStart) => {
    let timer = null;
    let server = null;
    let settled = false;

    let finishResolve = null;
    let finishReject = null;

    const completionPromise = new Promise((resolveFinish, rejectFinish) => {
      finishResolve = resolveFinish;
      finishReject = rejectFinish;
    });

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (server) {
        server.close();
        server = null;
      }
    };

    const cancel = (reason = 'Authorization cancelled by user.') => {
      if (settled) return;
      settled = true;
      cleanup();
      finishReject(makeOAuthError(reason, 'AUTH_CANCELLED'));
    };

    server = http.createServer((request, response) => {
      const requestUrl = new URL(request.url || '/', 'http://127.0.0.1');
      if (request.method !== 'GET' || requestUrl.pathname !== '/chatgpt/callback') {
        response.writeHead(404, { 'Content-Type': 'text/plain' });
        response.end('Not Found');
        return;
      }

      if (settled) {
        sendLoopbackHtml(response, 400, 'Expired Request', 'This authorization request is no longer active.');
        return;
      }

      const returnedState = requestUrl.searchParams.get('state');
      const errorCode = requestUrl.searchParams.get('error');
      const errorDescription = requestUrl.searchParams.get('error_description');
      const authCode = requestUrl.searchParams.get('code');

      if (returnedState !== expectedState) {
        settled = true;
        cleanup();
        sendLoopbackHtml(response, 400, 'Security Error', 'Authorization state validation failed.');
        finishReject(makeOAuthError('OAuth state validation mismatch.', 'STATE_MISMATCH'));
        return;
      }

      if (errorCode) {
        settled = true;
        cleanup();
        const displayError = errorDescription || errorCode;
        sendLoopbackHtml(response, 400, 'Sign-In Failed', `Authorization was not completed: ${displayError}`);
        finishReject(makeOAuthError(displayError, 'REMOTE_AUTH_ERROR'));
        return;
      }

      if (!authCode) {
        settled = true;
        cleanup();
        sendLoopbackHtml(response, 400, 'Missing Code', 'No authorization code returned from provider.');
        finishReject(makeOAuthError('Missing authorization code in callback.', 'MISSING_CODE'));
        return;
      }

      settled = true;
      sendLoopbackHtml(response, 200, 'Connected to ChatGPT', 'Sign-in verified. You can return to PromptCatcher now.');
      const finalRedirectUri = `http://127.0.0.1:${server.address().port}/chatgpt/callback`;
      cleanup();
      finishResolve({ code: authCode, redirectUri: finalRedirectUri });
    });

    server.once('error', (err) => {
      cleanup();
      rejectStart(makeOAuthError(`Loopback server error: ${err.message}`, 'SERVER_START_FAILED'));
    });

    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const redirectUri = `http://127.0.0.1:${address.port}/chatgpt/callback`;

      timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          finishReject(makeOAuthError('Authorization timed out waiting for user response.', 'TIMEOUT'));
        }
      }, timeoutMs);

      resolveStart({
        server,
        redirectUri,
        completionPromise,
        cancel
      });
    });
  });
}

/**
 * Exchange an authorization code for ChatGPT tokens.
 * @param {Object} params
 * @param {string} params.clientId - Client ID to send.
 * @param {string} params.code - Authorization code.
 * @param {string} params.codeVerifier - PKCE code verifier.
 * @param {string} params.redirectUri - Exact loopback redirect URI used.
 * @returns {Promise<Object>}
 */
async function exchangeCodeForTokens({ clientId, code, codeVerifier, redirectUri }) {
  const body = new URLSearchParams();
  body.set('grant_type', 'authorization_code');
  body.set('client_id', clientId || DYNAMIC_CLIENT_ID);
  body.set('code', code);
  body.set('redirect_uri', redirectUri);
  body.set('code_verifier', codeVerifier);
  body.set('resource', DEFAULT_RESOURCE);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), HTTP_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(OPENAI_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json'
      },
      body: body.toString(),
      signal: controller.signal
    });

    const payload = await response.json().catch(() => null);

    if (!response.ok) {
      const message = payload?.error_description || payload?.error || `HTTP ${response.status}`;
      throw makeOAuthError(`Token exchange failed: ${message}`, 'EXCHANGE_FAILED');
    }

    if (!payload?.access_token || !payload?.refresh_token) {
      throw makeOAuthError('Incomplete token response from OpenAI.', 'INVALID_TOKEN_RESPONSE');
    }

    return payload;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Refresh an expiring access token using a refresh token.
 * @param {Object} params
 * @param {string} params.clientId - Issued client ID.
 * @param {string} params.refreshToken - Current refresh token.
 * @returns {Promise<Object>}
 */
async function refreshTokens({ clientId, refreshToken }) {
  const body = new URLSearchParams();
  body.set('grant_type', 'refresh_token');
  body.set('client_id', clientId || DYNAMIC_CLIENT_ID);
  body.set('refresh_token', refreshToken);
  body.set('resource', DEFAULT_RESOURCE);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), HTTP_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(OPENAI_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json'
      },
      body: body.toString(),
      signal: controller.signal
    });

    const payload = await response.json().catch(() => null);

    if (!response.ok) {
      const message = payload?.error_description || payload?.error || `HTTP ${response.status}`;
      throw makeOAuthError(`Token refresh failed: ${message}`, 'REFRESH_FAILED');
    }

    if (!payload?.access_token) {
      throw makeOAuthError('Incomplete refresh response from OpenAI.', 'INVALID_REFRESH_RESPONSE');
    }

    return payload;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Attempt revocation of an issued token.
 * @param {Object} params
 * @param {string} params.clientId - Issued client ID.
 * @param {string} params.token - Token to revoke.
 * @returns {Promise<boolean>}
 */
async function revokeToken({ clientId, token }) {
  if (!token) return true;

  const body = new URLSearchParams();
  body.set('client_id', clientId || DYNAMIC_CLIENT_ID);
  body.set('token', token);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), HTTP_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(OPENAI_REVOKE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: body.toString(),
      signal: controller.signal
    });

    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeoutId);
  }
}

module.exports = {
  OPENAI_AUTHORIZE_URL,
  OPENAI_TOKEN_URL,
  OPENAI_REVOKE_URL,
  DEFAULT_RESOURCE,
  DEFAULT_SCOPES,
  DYNAMIC_CLIENT_ID,
  AGENT_NAME_HINT,
  makeOAuthError,
  createPkceMaterial,
  createState,
  createNonce,
  parseJwtPayload,
  validateIdToken,
  buildAuthorizationUrl,
  sendLoopbackHtml,
  startLoopbackListener,
  exchangeCodeForTokens,
  refreshTokens,
  revokeToken
};
