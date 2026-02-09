const http = require('http');
const crypto = require('crypto');
const { shell } = require('electron');

const OPENROUTER_OAUTH_URL = 'https://openrouter.ai/auth';
const OPENROUTER_EXCHANGE_URL = 'https://openrouter.ai/api/v1/auth/keys';
const CALLBACK_HOST = 'localhost';
const CALLBACK_PORT = 3000;
const CALLBACK_PATH = '/openrouter/callback';
const DEFAULT_SCOPE = 'model.request';
const DEFAULT_TIMEOUT_MS = 180000;
const EXCHANGE_TIMEOUT_MS = 20000;

function makeOAuthError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function base64UrlEncode(buffer) {
  return buffer
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function createPkcePair() {
  const verifier = base64UrlEncode(crypto.randomBytes(64));
  const challenge = base64UrlEncode(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

function createState() {
  return base64UrlEncode(crypto.randomBytes(24));
}

function buildOAuthUrl({ callbackUrl, codeChallenge, state, scope }) {
  const url = new URL(OPENROUTER_OAUTH_URL);
  url.searchParams.set('callback_url', callbackUrl);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', state);
  if (scope) {
    url.searchParams.set('scope', scope);
  }
  return url.toString();
}

function writeHtmlResponse(response, statusCode, title, message) {
  response.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  response.end(`<!doctype html>
<html>
  <head><meta charset="utf-8"><title>${title}</title></head>
  <body style="font-family:Segoe UI,Arial,sans-serif;padding:24px;background:#111;color:#f1f1f1;">
    <h2 style="margin:0 0 10px 0;">${title}</h2>
    <p style="margin:0;color:#d0d0d0;">${message}</p>
    <p style="margin-top:14px;color:#a0a0a0;">You can close this tab and return to PromptCatcher.</p>
  </body>
</html>`);
}

async function parseExchangeResponse(response) {
  const raw = await response.text();
  if (!raw) return null;

  try {
    return JSON.parse(raw);
  } catch {
    return raw.trim();
  }
}

function extractErrorMessage(payload) {
  if (!payload) return null;

  if (typeof payload === 'string') {
    return payload.trim() || null;
  }

  if (typeof payload?.error === 'string') {
    return payload.error;
  }

  if (payload?.error && typeof payload.error === 'object') {
    const nested = payload.error.message || payload.error.code || payload.error.type;
    if (nested) return String(nested);
  }

  if (typeof payload?.message === 'string') {
    return payload.message;
  }

  return null;
}

function extractApiKey(payload) {
  if (!payload) return null;

  if (typeof payload === 'string') {
    return payload.startsWith('sk-or-') ? payload : null;
  }

  const candidates = [
    payload.key,
    payload.api_key,
    payload.apiKey,
    payload.access_token,
    payload?.data?.key,
    payload?.data?.api_key,
    payload?.result?.key
  ];

  for (const value of candidates) {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }

  return null;
}

async function exchangeCodeForKey({ code, codeVerifier }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), EXCHANGE_TIMEOUT_MS);

  try {
    const response = await fetch(OPENROUTER_EXCHANGE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        code,
        code_verifier: codeVerifier,
        code_challenge_method: 'S256'
      }),
      signal: controller.signal
    });

    const payload = await parseExchangeResponse(response);
    if (!response.ok) {
      const reason = extractErrorMessage(payload) || `HTTP ${response.status}`;
      throw makeOAuthError(`OpenRouter OAuth exchange failed: ${reason}`, 'exchange_failed');
    }

    const apiKey = extractApiKey(payload);
    if (!apiKey) {
      throw makeOAuthError('OpenRouter OAuth exchange succeeded but no API key was returned.', 'missing_api_key');
    }

    return apiKey;
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw makeOAuthError('OpenRouter OAuth exchange timed out.', 'exchange_timeout');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function startOpenRouterOAuthFlow({ timeoutMs = DEFAULT_TIMEOUT_MS, scope = DEFAULT_SCOPE } = {}) {
  const { verifier, challenge } = createPkcePair();
  const expectedState = createState();
  const startedAt = Date.now();
  const diagnostics = {
    callbackPath: CALLBACK_PATH,
    startedAt,
    completedAt: null
  };

  let done = false;
  let timer = null;
  let server = null;
  let callbackUrl = null;
  let settleResolve = null;
  let settleReject = null;

  const finalize = (error, payload) => {
    if (done) return;
    done = true;
    diagnostics.completedAt = Date.now();

    if (timer) {
      clearTimeout(timer);
      timer = null;
    }

    if (server) {
      server.close();
      server = null;
    }

    if (error) {
      settleReject(error);
    } else {
      settleResolve({
        success: true,
        apiKey: payload.apiKey,
        diagnostics
      });
    }
  };

  const promise = new Promise((resolve, reject) => {
    settleResolve = resolve;
    settleReject = reject;

    server = http.createServer((request, response) => {
      if (!callbackUrl) {
        writeHtmlResponse(response, 503, 'PromptCatcher', 'OAuth callback is not ready yet.');
        return;
      }

      const requestUrl = new URL(request.url || '/', callbackUrl);
      if (request.method !== 'GET' || requestUrl.pathname !== CALLBACK_PATH) {
        writeHtmlResponse(response, 404, 'Not Found', 'Unexpected callback URL.');
        return;
      }

      const returnedState = requestUrl.searchParams.get('state');
      const oauthError = requestUrl.searchParams.get('error');
      const oauthErrorDescription = requestUrl.searchParams.get('error_description');
      const authCode = requestUrl.searchParams.get('code');

      if (returnedState !== expectedState) {
        writeHtmlResponse(response, 400, 'Authentication failed', 'Invalid OAuth state.');
        finalize(makeOAuthError('OpenRouter OAuth state validation failed.', 'invalid_state'));
        return;
      }

      if (oauthError) {
        writeHtmlResponse(response, 400, 'Authentication cancelled', 'OpenRouter returned an authentication error.');
        finalize(
          makeOAuthError(
            `OpenRouter OAuth failed: ${oauthErrorDescription || oauthError}`,
            'oauth_error'
          )
        );
        return;
      }

      if (!authCode) {
        writeHtmlResponse(response, 400, 'Authentication failed', 'Missing OAuth code.');
        finalize(makeOAuthError('OpenRouter OAuth callback is missing code.', 'missing_code'));
        return;
      }

      writeHtmlResponse(response, 200, 'Authentication complete', 'Returning to PromptCatcher...');
      void (async () => {
        try {
          const apiKey = await exchangeCodeForKey({
            code: authCode,
            codeVerifier: verifier
          });
          finalize(null, { apiKey });
        } catch (error) {
          finalize(error);
        }
      })();
    });

    server.once('error', (error) => {
      if (error?.code === 'EADDRINUSE') {
        finalize(
          makeOAuthError(
            `OpenRouter OAuth callback requires port ${CALLBACK_PORT}, but it is already in use.`,
            'server_port_in_use'
          )
        );
        return;
      }
      finalize(makeOAuthError(`OpenRouter OAuth server error: ${error.message}`, 'server_error'));
    });

    server.listen(CALLBACK_PORT, CALLBACK_HOST, async () => {
      const address = server.address();
      if (!address || typeof address !== 'object') {
        finalize(makeOAuthError('OpenRouter OAuth callback server failed to start.', 'server_bind_failed'));
        return;
      }

      callbackUrl = `http://${CALLBACK_HOST}:${CALLBACK_PORT}${CALLBACK_PATH}`;
      const authUrl = buildOAuthUrl({
        callbackUrl,
        codeChallenge: challenge,
        state: expectedState,
        scope
      });

      timer = setTimeout(() => {
        finalize(makeOAuthError('OpenRouter OAuth login timed out.', 'oauth_timeout'));
      }, timeoutMs);

      try {
        await shell.openExternal(authUrl);
      } catch (error) {
        finalize(makeOAuthError(`Failed to open browser for OpenRouter OAuth: ${error.message}`, 'open_browser_failed'));
      }
    });
  });

  const cancel = () => {
    finalize(makeOAuthError('OpenRouter OAuth login canceled.', 'oauth_canceled'));
  };

  return { promise, cancel };
}

module.exports = {
  startOpenRouterOAuthFlow
};
