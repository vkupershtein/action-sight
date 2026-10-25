const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const http = require('http');

const {
  createPkceMaterial,
  createState,
  createNonce,
  parseJwtPayload,
  validateIdToken,
  buildAuthorizationUrl,
  startLoopbackListener,
  DYNAMIC_CLIENT_ID,
  DEFAULT_SCOPES,
  DEFAULT_RESOURCE
} = require('../chatgpt-oauth-helper');

const {
  CHATGPT_SETTINGS_KEYS,
  getOrCreateHostId,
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
} = require('../chatgpt-token-store');

const {
  ChatGptSessionManager,
  PLAN_USE_SCOPE
} = require('../chatgpt-session-manager');

/**
 * In-memory settings DB mock.
 * @param {Record<string, string>} [initial]
 * @returns {Object}
 */
function createDbMock(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getSetting(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setSetting(key, value) {
      map.set(key, value);
    },
    snapshot() {
      return Object.fromEntries(map.entries());
    }
  };
}

/**
 * Generate a mock JWT for testing ID token validation.
 * @param {Object} payload
 * @returns {string}
 */
function createMockJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.mock_signature`;
}

test('PKCE material generation produces valid S256 challenge', () => {
  const { verifier, challenge } = createPkceMaterial();
  assert.ok(verifier.length >= 43);
  assert.ok(challenge.length >= 43);

  const expectedChallenge = crypto
    .createHash('sha256')
    .update(verifier)
    .digest()
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');

  assert.equal(challenge, expectedChallenge);
});

test('buildAuthorizationUrl contains required parameters', () => {
  const urlString = buildAuthorizationUrl({
    clientId: DYNAMIC_CLIENT_ID,
    redirectUri: 'http://127.0.0.1:54321/chatgpt/callback',
    codeChallenge: 'test-challenge',
    state: 'test-state',
    nonce: 'test-nonce',
    hostId: 'uuid-host-123'
  });

  const url = new URL(urlString);
  assert.equal(url.origin, 'https://auth.openai.com');
  assert.equal(url.pathname, '/api/accounts/authorize');
  assert.equal(url.searchParams.get('client_id'), DYNAMIC_CLIENT_ID);
  assert.equal(url.searchParams.get('scope'), DEFAULT_SCOPES);
  assert.equal(url.searchParams.get('resource'), DEFAULT_RESOURCE);
  assert.equal(url.searchParams.get('code_challenge'), 'test-challenge');
  assert.equal(url.searchParams.get('state'), 'test-state');
  assert.equal(url.searchParams.get('nonce'), 'test-nonce');
  assert.equal(url.searchParams.get('ext_agent_host_id'), 'uuid-host-123');
  assert.equal(url.searchParams.get('agent_name_hint'), 'PromptCatcher');
});

test('validateIdToken passes valid token and rejects mismatched nonce or expired token', () => {
  const now = Math.floor(Date.now() / 1000);
  const validToken = createMockJwt({
    iss: 'https://auth.openai.com',
    sub: 'user_12345',
    email: 'user@example.com',
    name: 'Alice',
    nonce: 'expected-nonce',
    exp: now + 3600
  });

  const validResult = validateIdToken(validToken, 'expected-nonce');
  assert.equal(validResult.valid, true);
  assert.equal(validResult.claims.email, 'user@example.com');

  const mismatchedNonceResult = validateIdToken(validToken, 'different-nonce');
  assert.equal(mismatchedNonceResult.valid, false);
  assert.match(mismatchedNonceResult.error, /nonce mismatch/i);

  const expiredToken = createMockJwt({
    iss: 'https://auth.openai.com',
    sub: 'user_12345',
    nonce: 'expected-nonce',
    exp: now - 100
  });
  const expiredResult = validateIdToken(expiredToken, 'expected-nonce');
  assert.equal(expiredResult.valid, false);
  assert.match(expiredResult.error, /expired/i);
});

test('loopback listener captures code on matching state', async () => {
  const state = createState();
  const listener = await startLoopbackListener({
    expectedState: state,
    timeoutMs: 5000
  });

  const callbackUrl = new URL(listener.redirectUri);
  callbackUrl.searchParams.set('state', state);
  callbackUrl.searchParams.set('code', 'secret-auth-code-123');

  const req = http.get(callbackUrl.toString());
  const response = await new Promise((resolve) => req.on('response', resolve));
  assert.equal(response.statusCode, 200);

  const result = await listener.completionPromise;
  assert.equal(result.code, 'secret-auth-code-123');
  assert.equal(result.redirectUri, listener.redirectUri);
});

test('loopback listener rejects on mismatched state', async () => {
  const state = createState();
  const listener = await startLoopbackListener({
    expectedState: state,
    timeoutMs: 5000
  });

  const rejectionPromise = assert.rejects(
    listener.completionPromise,
    (err) => err.code === 'STATE_MISMATCH'
  );

  const callbackUrl = new URL(listener.redirectUri);
  callbackUrl.searchParams.set('state', 'wrong-state');
  callbackUrl.searchParams.set('code', 'secret-auth-code');

  const req = http.get(callbackUrl.toString());
  const response = await new Promise((resolve) => req.on('response', resolve));
  assert.equal(response.statusCode, 400);

  await rejectionPromise;
});

test('loopback listener rejects on remote OAuth error', async () => {
  const state = createState();
  const listener = await startLoopbackListener({
    expectedState: state,
    timeoutMs: 5000
  });

  const rejectionPromise = assert.rejects(
    listener.completionPromise,
    (err) => err.code === 'REMOTE_AUTH_ERROR' && err.message.includes('User rejected authorization')
  );

  const callbackUrl = new URL(listener.redirectUri);
  callbackUrl.searchParams.set('state', state);
  callbackUrl.searchParams.set('error', 'access_denied');
  callbackUrl.searchParams.set('error_description', 'User rejected authorization');

  const req = http.get(callbackUrl.toString());
  const response = await new Promise((resolve) => req.on('response', resolve));
  assert.equal(response.statusCode, 400);

  await rejectionPromise;
});

test('token store preserves and retrieves host ID persistently', () => {
  const db = createDbMock();
  const hostId = getOrCreateHostId(db);
  assert.ok(hostId && hostId.length > 10);

  const secondCall = getOrCreateHostId(db);
  assert.equal(secondCall, hostId);
  assert.equal(db.getSetting(CHATGPT_SETTINGS_KEYS.HOST_ID), hostId);
});

test('token store manages profile, session, models, and selected model', () => {
  const db = createDbMock();

  saveProfile(db, { email: 'test@example.com', name: 'Tester', issuedClientId: 'client-99' });
  const profile = getProfile(db);
  assert.equal(profile.email, 'test@example.com');
  assert.equal(profile.issuedClientId, 'client-99');

  saveSession(db, { scopes: [PLAN_USE_SCOPE], hasPlanUse: true, expiresAt: 123456789 });
  const session = getSession(db);
  assert.equal(session.hasPlanUse, true);
  assert.deepEqual(session.scopes, [PLAN_USE_SCOPE]);

  saveModelCache(db, [{ slug: 'gpt-4o', display_name: 'GPT-4o' }]);
  const cache = getModelCache(db);
  assert.equal(cache.models.length, 1);
  assert.equal(cache.models[0].slug, 'gpt-4o');

  saveSelectedModel(db, 'gpt-4o');
  assert.equal(getSelectedModel(db), 'gpt-4o');

  clearProfile(db);
  clearSession(db);
  assert.equal(getProfile(db), null);
  assert.equal(getSession(db), null);
});

test('ChatGptSessionManager reporting status does not leak sensitive credentials', () => {
  const db = createDbMock();
  saveProfile(db, { email: 'alice@domain.com', name: 'Alice', issuedClientId: 'client-1' });
  saveSession(db, { scopes: [PLAN_USE_SCOPE], hasPlanUse: true, expiresAt: 9999999999 });
  saveSelectedModel(db, 'gpt-4o');

  const manager = new ChatGptSessionManager(db);
  const status = manager.getStatus();

  assert.equal(status.email, 'alice@domain.com');
  assert.equal(status.name, 'Alice');
  assert.equal(status.hasPlanUse, true);
  assert.equal(status.selectedModel, 'gpt-4o');
  assert.equal(status.accessToken, undefined);
  assert.equal(status.refreshToken, undefined);
});


test('createNonce and parseJwtPayload helper verification', () => {
  const nonce = createNonce();
  assert.ok(nonce.length >= 16);
  const jwt = createMockJwt({ nonce, test: true });
  const payload = parseJwtPayload(jwt);
  assert.equal(payload.nonce, nonce);
  assert.equal(payload.test, true);
});
