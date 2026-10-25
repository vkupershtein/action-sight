const http = require('node:http');
const crypto = require('node:crypto');
const {
  ChatGptAuthClient, makeOAuthError, parseJwtPayload, OPENAI_AUTH_BASE,
  OPENAI_TOKEN_URL, DEFAULT_RESOURCE, DYNAMIC_CLIENT_ID
} = require('./chatgpt-auth-client');

const OPENAI_AUTHORIZE_URL = `${OPENAI_AUTH_BASE}/api/accounts/authorize`;
const DEFAULT_SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const AGENT_NAME_HINT = 'PromptCatcher';
const DEFAULT_TIMEOUT_MS = 180000;
const client = new ChatGptAuthClient();

/** Generate a fresh S256 PKCE verifier and challenge. */
function createPkceMaterial() {
  const verifier = crypto.randomBytes(64).toString('base64url');
  return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') };
}

/** Generate a fresh random OAuth state bound to one attempt. */
function createState() { return crypto.randomBytes(24).toString('base64url'); }

/** Generate a fresh OIDC nonce bound to one attempt. */
function createNonce() { return crypto.randomBytes(24).toString('base64url'); }

/** Build registration or returning authorization without mixing account hints. */
function buildAuthorizationUrl({ clientId = DYNAMIC_CLIENT_ID, redirectUri, codeChallenge, state, nonce, hostId, idTokenHint, loginHint, requestConsent = false }) {
  const url = new URL(OPENAI_AUTHORIZE_URL);
  const params = {
    response_type: 'code', client_id: clientId, redirect_uri: redirectUri,
    scope: DEFAULT_SCOPES, resource: DEFAULT_RESOURCE, code_challenge: codeChallenge,
    code_challenge_method: 'S256', state, nonce, ext_agent_host_id: hostId
  };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  if (clientId === DYNAMIC_CLIENT_ID) url.searchParams.set('agent_name_hint', AGENT_NAME_HINT);
  else {
    if (idTokenHint) url.searchParams.set('id_token_hint', idTokenHint);
    if (loginHint) url.searchParams.set('login_hint', loginHint);
    if (requestConsent) url.searchParams.set('prompt', 'consent');
  }
  return url.toString();
}

/** Escape text before inserting it into a local browser response. */
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

/** Render a safe callback result containing no credentials or remote HTML. */
function sendLoopbackHtml(response, statusCode, title, message) {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
    'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff'
  });
  response.end(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body style="font-family:system-ui;padding:40px;background:#1e202c;color:#f0f2f5"><h2>${escapeHtml(title)}</h2>
<p>${escapeHtml(message)}</p><p>You can close this tab and return to PromptCatcher.</p></body></html>`);
}

/** Receive one callback, retaining its response until session validation has completed. */
function startLoopbackListener({ expectedState, timeoutMs = DEFAULT_TIMEOUT_MS, onCancel }) {
  return new Promise((resolveStart, rejectStart) => {
    let received = false;
    let finished = false;
    let pendingResponse = null;
    let timer;
    let resolveCallback;
    let rejectCallback;
    const completionPromise = new Promise((resolve, reject) => { resolveCallback = resolve; rejectCallback = reject; });
    completionPromise.catch(() => {});
    /** Release listener and idle keepalive connections after finishing the browser response. */
    function cleanup() {
      clearTimeout(timer);
      server.close();
      server.closeIdleConnections?.();
    }
    /** Complete the held browser response after validation or a safe failure. */
    function complete(success, message) {
      if (finished) return;
      finished = true;
      if (pendingResponse) sendLoopbackHtml(pendingResponse, success ? 200 : 400,
        success ? 'Connected to ChatGPT' : 'Sign-In Failed', message || (success ? 'Sign-in verified.' : 'Sign-in could not be completed. Please return to the app.'));
      cleanup();
    }
    /** Cancel both the pending callback and any held browser response. */
    function cancel(reason = 'Authorization cancelled by user.') {
      if (finished) return;
      onCancel?.();
      complete(false, 'Sign-in was cancelled or timed out. Please return to the app.');
      rejectCallback(makeOAuthError(reason, 'AUTH_CANCELLED'));
    }
    /** Validate callback state before exposing code or registration metadata. */
    function handleRequest(request, response) {
      const requestUrl = new URL(request.url || '/', 'http://127.0.0.1');
      if (request.method !== 'GET' || requestUrl.pathname !== '/chatgpt/callback') {
        response.writeHead(404); response.end('Not Found'); return;
      }
      if (received || finished) {
        sendLoopbackHtml(response, 400, 'Expired Request', 'This sign-in callback has already been handled.'); return;
      }
      if (requestUrl.searchParams.getAll('state').length !== 1 || requestUrl.searchParams.get('state') !== expectedState) {
        sendLoopbackHtml(response, 400, 'Security Error', 'Authorization state validation failed.');
        return;
      }
      received = true;
      pendingResponse = response;
      const errorCode = requestUrl.searchParams.get('error');
      const code = requestUrl.searchParams.get('code');
      if (errorCode || !code || requestUrl.searchParams.getAll('code').length !== 1
        || requestUrl.searchParams.getAll('client_id').length > 1) {
        complete(false);
        rejectCallback(makeOAuthError(errorCode ? 'ChatGPT authorization was declined or could not be completed.' : 'Invalid authorization callback.', errorCode ? 'REMOTE_AUTH_ERROR' : 'MISSING_CODE'));
        return;
      }
      const redirectUri = `http://127.0.0.1:${server.address().port}/chatgpt/callback`;
      resolveCallback({ code, clientId: requestUrl.searchParams.get('client_id'), redirectUri });
    }
    const server = http.createServer(handleRequest);
    server.requestTimeout = 0;
    server.once('error', () => {
      complete(false);
      const error = makeOAuthError('Unable to start the local sign-in callback listener.', 'SERVER_START_FAILED');
      rejectStart(error); rejectCallback(error);
    });
    server.listen(0, '127.0.0.1', () => {
      timer = setTimeout(() => { cancel('Authorization timed out. Please try again.'); }, timeoutMs);
      resolveStart({ server, redirectUri: `http://127.0.0.1:${server.address().port}/chatgpt/callback`, completionPromise, complete, cancel });
    });
  });
}

/** Validate an ID token with discovered OpenAI signing keys. */
async function validateIdToken(idToken, options) { return client.validateIdToken(idToken, options); }

/** Exchange a callback code through the shared authentication HTTP adapter. */
async function exchangeCodeForTokens(options) { return client.exchangeCodeForTokens(options); }

/** Refresh credentials through the shared authentication HTTP adapter. */
async function refreshTokens(options) { return client.refreshTokens(options); }

/** Revoke a renewable session through the discovered revocation endpoint. */
async function revokeToken(options) { return client.revokeToken(options); }

module.exports = {
  OPENAI_AUTHORIZE_URL, OPENAI_TOKEN_URL, DEFAULT_RESOURCE, DEFAULT_SCOPES, DYNAMIC_CLIENT_ID, AGENT_NAME_HINT,
  makeOAuthError, createPkceMaterial, createState, createNonce, parseJwtPayload, validateIdToken,
  buildAuthorizationUrl, sendLoopbackHtml, startLoopbackListener, exchangeCodeForTokens, refreshTokens, revokeToken
};
