const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness } = require('./helpers/chatgpt-auth-harness');

/** Complete a protocol-level browser sign-in against isolated OpenAI endpoints. */
async function signIn(harness, options = {}) {
  return harness.manager.startAuthorization({ openBrowser: harness.openBrowser, timeoutMs: 3000, ...options });
}

/** Create a controllable asynchronous boundary for lifecycle race tests. */
function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

/** Exercise registration through the actual loopback callback and token exchange. */
test('first sign-in exchanges with callback client ID and stores a verified session', async () => {
  const harness = createHarness();
  const status = await harness.manager.startAuthorization({ openBrowser: harness.openBrowser, timeoutMs: 3000 });
  const exchange = harness.requests.find((request) => request.form.get('grant_type') === 'authorization_code');
  assert.equal(exchange.form.get('client_id'), 'oaiapp_test');
  assert.equal(exchange.form.get('redirect_uri'), harness.url.searchParams.get('redirect_uri'));
  assert.equal(status.connected, true);
  assert.equal(status.email, 'test@example.com');
  assert.equal(status.hasPlanUse, true);
  assert.equal(harness.pages[0].status, 200);
  assert.match(harness.pages[0].text, /Connected to ChatGPT/);
  assert.equal(harness.manager.getStatus().authInProgress, false);
});

/** Invalid identity must never become a saved or browser-confirmed connection. */
test('sign-in rejects an ID token for a different client', async () => {
  const harness = createHarness({ claims: { aud: 'another-client' } });
  await assert.rejects(harness.manager.startAuthorization({ openBrowser: harness.openBrowser, timeoutMs: 3000 }));
  assert.equal(harness.manager.getStatus().connected, false);
  assert.equal(harness.pages[0].status, 400);
  assert.doesNotMatch(harness.pages[0].text, /Connected to ChatGPT/);
});

/** Returning sign-in must reuse registration and retain account-specific identity hints. */
test('reconnect reuses issued client ID, omits agent hint and accepts an omitted callback ID', async () => {
  const options = {};
  const harness = createHarness(options);
  await signIn(harness);
  options.omitClientId = true;
  await signIn(harness);
  assert.equal(harness.url.searchParams.get('client_id'), 'oaiapp_test');
  assert.equal(harness.url.searchParams.has('agent_name_hint'), false);
  assert.equal(harness.url.searchParams.get('login_hint'), 'test@example.com');
  assert.ok(harness.url.searchParams.get('id_token_hint'));
  const status = harness.manager.getStatus();
  assert.equal(status.accounts.length, 1);
  assert.doesNotMatch(JSON.stringify(status), /test-access-token|test-refresh-token|eyJ/);
});

/** A first registration cannot exchange without an issued client ID. */
test('registration without issued callback ID fails before token exchange', async () => {
  const harness = createHarness({ omitClientId: true });
  await assert.rejects(signIn(harness), { code: 'MISSING_CLIENT_ID' });
  assert.equal(harness.requests.length, 0);
  assert.equal(harness.pages[0].status, 400);
});

/** A rejected single-use code must not lose the registration created by browser consent. */
test('failed initial token exchange retains its issued registration for a fresh authorization', async () => {
  const options = { fetchFn: async (_url, _init, { form, json }) => form.get('grant_type') === 'authorization_code' ? json({ error: 'invalid_grant' }, 400) : null };
  const harness = createHarness(options);
  await assert.rejects(signIn(harness));
  assert.equal(harness.manager.getStatus().connected, false);
  assert.equal(harness.manager.getStatus().pendingAccountId, 'oaiapp_test');
  options.fetchFn = null;
  options.omitClientId = true;
  await signIn(harness);
  assert.equal(harness.url.searchParams.get('client_id'), 'oaiapp_test');
  assert.equal(harness.manager.getStatus().connected, true);
});

/** A returning callback cannot replace the selected registration with another client. */
test('mismatched callback preserves the active account and does not exchange its code', async () => {
  const options = {};
  const harness = createHarness(options);
  await signIn(harness);
  const before = harness.settings.get('chatgpt_accounts_encrypted');
  const count = harness.requests.length;
  options.callbackClientId = 'oaiapp_other';
  await assert.rejects(signIn(harness), { code: 'CLIENT_ID_MISMATCH' });
  assert.equal(harness.settings.get('chatgpt_accounts_encrypted'), before);
  assert.equal(harness.requests.length, count);
  assert.equal(harness.manager.getStatus().connected, true);
});

/** Exercise required identity claims through the actual callback and session manager. */
test('invalid identity claims fail closed without saving credentials', async (context) => {
  const now = Math.floor(Date.now() / 1000);
  for (const [name, claims] of Object.entries({
    issuer: { iss: 'https://auth.openai.com.attacker.test' }, audience: { aud: 'other' },
    nonce: { nonce: 'other' }, expiration: { exp: now - 1 }, missingExpiration: { exp: null },
    subject: { sub: '' }, future: { nbf: now + 3600 }
  })) {
    await context.test(name, async () => {
      const harness = createHarness({ claims });
      await assert.rejects(signIn(harness), { code: 'INVALID_ID_TOKEN' });
      assert.equal(harness.manager.getStatus().connected, false);
      assert.equal(harness.manager.store.load().accounts[0].credentials, null);
      assert.equal(harness.pages[0].status, 400);
    });
  }
});

/** Never accept unsigned or tampered ID tokens even when their claims look valid. */
test('unsigned and tampered ID tokens are rejected', async () => {
  const { signToken } = require('./helpers/chatgpt-auth-harness');
  const claims = { iss: 'https://auth.openai.com', aud: 'oaiapp_test', sub: 'user_test', exp: Math.floor(Date.now() / 1000) + 3600 };
  for (const idToken of [
    `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.`,
    `${signToken(claims).split('.').slice(0, 2).join('.')}.invalid-signature`
  ]) {
    const harness = createHarness({ tokenPayload: { id_token: idToken } });
    await assert.rejects(signIn(harness), { code: 'INVALID_ID_TOKEN' });
    assert.equal(harness.manager.getStatus().connected, false);
  }
});

/** Grant status comes from scopes and does not imply permission to invoke inference. */
test('identity-only sign-in requires deliberate plan consent before inference', async () => {
  const harness = createHarness({ tokenPayload: { scope: 'openid email profile offline_access' } });
  const status = await signIn(harness);
  assert.equal(status.connected, true);
  assert.equal(status.hasPlanUse, false);
  await assert.rejects(harness.manager.getValidAccessToken(), { code: 'PLAN_USE_NOT_ENABLED' });
  await signIn(harness);
  assert.equal(harness.url.searchParams.get('prompt'), 'consent');
});

/** Failures after a callback must leave an earlier validated session untouched. */
test('invalid returning identity and unavailable encryption preserve existing credentials', async () => {
  const options = {};
  const harness = createHarness(options);
  await signIn(harness);
  const before = harness.settings.get('chatgpt_accounts_encrypted');
  options.claims = { sub: 'different-user' };
  await assert.rejects(signIn(harness), { code: 'IDENTITY_MISMATCH' });
  assert.equal(harness.settings.get('chatgpt_accounts_encrypted'), before);
  harness.setEncryptionAvailable(false);
  await assert.rejects(signIn(harness), { code: 'ENCRYPTION_UNAVAILABLE' });
  assert.equal(harness.settings.get('chatgpt_accounts_encrypted'), before);
});

/** Account registrations and model preferences must remain distinct even for matching emails. */
test('adding and selecting saved accounts keeps credentials, model preferences and identity separate', async () => {
  const options = {};
  const harness = createHarness(options);
  await signIn(harness);
  harness.manager.setSelectedModel('first-model');
  options.clientId = 'oaiapp_second';
  options.claims = { sub: 'second-user' };
  await signIn(harness, { newAccount: true });
  assert.equal(harness.url.searchParams.get('client_id'), 'dynamic_agent_client');
  assert.equal(harness.url.searchParams.has('id_token_hint'), false);
  assert.equal(harness.manager.getStatus().accounts.length, 2);
  assert.equal(harness.manager.getSelectedModel(), null);
  options.clientId = 'oaiapp_test';
  options.claims = {};
  await signIn(harness, { accountId: 'oaiapp_test' });
  assert.equal(harness.manager.getSelectedModel(), 'first-model');
  assert.equal(harness.manager.getStatus().accounts.length, 2);
});

/** Concurrent requests must share one refresh exchange and atomically save rotation. */
test('refresh is serialized and persists replacement tokens and expiry', async () => {
  const options = {};
  const harness = createHarness(options);
  await signIn(harness);
  options.tokenPayload = { access_token: 'rotated-access', refresh_token: 'rotated-refresh' };
  const tokens = await Promise.all(Array.from({ length: 4 }, () => harness.manager.refreshSessionIfNeeded({ force: true })));
  assert.deepEqual(tokens, Array(4).fill('rotated-access'));
  assert.equal(harness.requests.filter((request) => request.form.get('grant_type') === 'refresh_token').length, 1);
  const active = harness.manager.store.active();
  assert.equal(active.credentials.refreshToken, 'rotated-refresh');
  assert.equal(active.session.expiresIn, 3600);
});

/** Temporary provider errors must not disconnect a valid renewable session. */
test('refresh preserves credentials on temporary errors and clears tokens only on terminal grant failure', async () => {
  const options = {};
  const harness = createHarness(options);
  await signIn(harness);
  const before = harness.settings.get('chatgpt_accounts_encrypted');
  options.fetchFn = async (_url, _init, { form, json }) => form.get('grant_type') === 'refresh_token' ? json({ error: 'temporarily_unavailable' }, 503) : null;
  await assert.rejects(harness.manager.refreshSessionIfNeeded({ force: true }));
  assert.equal(harness.settings.get('chatgpt_accounts_encrypted'), before);
  options.fetchFn = async (_url, _init, { form, json }) => form.get('grant_type') === 'refresh_token' ? json({ error: 'refresh_token_reused' }, 400) : null;
  await assert.rejects(harness.manager.refreshSessionIfNeeded({ force: true }));
  assert.equal(harness.manager.getStatus().connected, false);
  assert.equal(harness.manager.getStatus().accounts.length, 1);
  assert.equal(harness.manager.store.active().credentials, null);
});

/** Sign-out must revoke the refresh token via discovery and retain registration for reconnect. */
test('disconnect revokes through discovery and reconnect reuses registration without token hints', async () => {
  const harness = createHarness();
  await signIn(harness);
  const status = await harness.manager.disconnect();
  const revocation = harness.requests.find((request) => request.url === 'https://auth.openai.com/oauth/revoke');
  assert.equal(revocation.form.get('token_type_hint'), 'refresh_token');
  assert.equal(revocation.form.get('client_id'), 'oaiapp_test');
  assert.equal(revocation.form.get('token'), 'test-refresh-token');
  assert.equal(status.connected, false);
  assert.equal(status.revocationConfirmed, true);
  assert.equal(status.accounts.length, 1);
  await signIn(harness);
  assert.equal(harness.url.searchParams.get('client_id'), 'oaiapp_test');
  assert.equal(harness.url.searchParams.has('id_token_hint'), false);
});

/** Surface revocation uncertainty while still clearing local credentials. */
test('disconnect reports unconfirmed remote revocation after bounded retries', async () => {
  const options = {};
  const harness = createHarness(options);
  await signIn(harness);
  options.fetchFn = async (url, _init, { json }) => url.endsWith('/oauth/revoke') ? json({ error: 'temporarily_unavailable' }, 503) : null;
  const status = await harness.manager.disconnect();
  assert.equal(status.connected, false);
  assert.equal(status.revocationConfirmed, false);
  assert.match(status.error, /Remote revocation was not confirmed/);
  assert.equal(harness.manager.store.active().credentials, null);
  assert.equal(harness.requests.filter((request) => request.url.endsWith('/oauth/revoke')).length, 2);
});

/** Browser failures must clean up listeners, report safe errors and permit a new attempt. */
test('browser-launch failure and provider denial are visible without exposing URLs or remote HTML', async () => {
  const options = { openBrowser: async () => { throw new Error('sensitive-url-id-token'); } };
  const harness = createHarness(options);
  await assert.rejects(signIn(harness), { code: 'BROWSER_OPEN_FAILED' });
  assert.equal(harness.manager.getStatus().authInProgress, false);
  assert.doesNotMatch(harness.manager.getStatus().error, /sensitive/);
  delete options.openBrowser;
  options.callbackError = 'access_denied';
  await assert.rejects(signIn(harness), { code: 'REMOTE_AUTH_ERROR' });
  assert.doesNotMatch(harness.pages[0].text, /<script>|unsafe/);
  assert.equal(harness.requests.length, 0);
});

/** Cancellation must prevent writes even if the network finishes after cancellation. */
test('cancel after callback prevents late token responses from reconnecting the app', async () => {
  const started = deferred();
  const release = deferred();
  const harness = createHarness({ fetchFn: async (_url, _init, { form }) => {
    if (form.get('grant_type') === 'authorization_code') { started.resolve(); await release.promise; }
  } });
  const auth = signIn(harness);
  const rejected = assert.rejects(auth, { code: 'AUTH_CANCELLED' });
  await started.promise;
  harness.manager.cancelAuthorization();
  release.resolve();
  await rejected;
  assert.equal(harness.manager.getStatus().connected, false);
  assert.equal(harness.manager.getStatus().authInProgress, false);
  assert.equal(harness.manager.store.load().accounts[0].credentials, null);
  assert.equal(harness.pages[0].status, 400);
});

/** Timeouts during token exchange must abort identity work and never report success. */
test('timeout after receiving callback prevents late session commits', async () => {
  const started = deferred();
  const release = deferred();
  const harness = createHarness({ fetchFn: async (_url, _init, { form }) => {
    if (form.get('grant_type') === 'authorization_code') { started.resolve(); await release.promise; }
  } });
  const auth = signIn(harness, { timeoutMs: 60 });
  const rejected = assert.rejects(auth, { code: 'AUTH_CANCELLED' });
  await started.promise;
  await new Promise((resolve) => setTimeout(resolve, 90));
  release.resolve();
  await rejected;
  assert.equal(harness.manager.getStatus().connected, false);
  assert.equal(harness.pages[0].status, 400);
});

/** Sign-out must wait for an outstanding rotation and revoke its replacement token. */
test('disconnect racing refresh revokes the latest refresh token and cannot resurrect the session', async () => {
  const started = deferred();
  const release = deferred();
  const options = {};
  const harness = createHarness(options);
  await signIn(harness);
  options.tokenPayload = { access_token: 'rotated-access', refresh_token: 'rotated-refresh' };
  options.fetchFn = async (_url, _init, { form }) => {
    if (form.get('grant_type') === 'refresh_token') { started.resolve(); await release.promise; }
  };
  const refresh = harness.manager.refreshSessionIfNeeded({ force: true });
  const rejected = assert.rejects(refresh, { code: 'SESSION_CHANGED' });
  await started.promise;
  const disconnect = harness.manager.disconnect();
  release.resolve();
  await rejected;
  await disconnect;
  const revoke = harness.requests.find((request) => request.form.get('token_type_hint') === 'refresh_token');
  assert.equal(revoke.form.get('token'), 'rotated-refresh');
  assert.equal(harness.manager.store.active().credentials, null);
  assert.equal(harness.manager.getStatus().connected, false);
});

/** A new process must load the protected registration and reuse its valid access token. */
test('validated sessions survive restart and raw credentials stay out of settings and status', async () => {
  const harness = createHarness();
  await signIn(harness);
  const { ChatGptSessionManager } = harness.load('chatgpt-session-manager.js');
  const restarted = new ChatGptSessionManager(harness.db);
  assert.equal(await restarted.getValidAccessToken(), 'test-access-token');
  assert.equal(restarted.getStatus().email, 'test@example.com');
  assert.doesNotMatch(JSON.stringify([...harness.settings]), /test-access-token|test-refresh-token/);
  assert.doesNotMatch(JSON.stringify(restarted.getStatus()), /test-access-token|test-refresh-token/);
});

/** Renderer discovery must consume the actual normalized catalog shape returned by main. */
test('successful sign-in exposes discovered slug models in the renderer selector', async (context) => {
  const path = require('node:path');
  const { pathToFileURL } = require('node:url');
  const original = globalThis.window;
  context.after(() => { if (original) globalThis.window = original; else delete globalThis.window; });
  globalThis.window = { electronAPI: {
    getChatGptStatus: async () => ({ connected: true, hasPlanUse: true, activeAccountId: 'oaiapp_test' }),
    getChatGptModels: async () => [{ slug: 'plan-model', displayName: 'Plan Model' }]
  } };
  const { loadDiscoveredChatGptModels } = await import(pathToFileURL(path.join(__dirname, '../../src/renderer/modules/models.js')).href);
  assert.deepEqual(await loadDiscoveredChatGptModels(), [{ id: 'chatgpt:plan-model', label: 'Plan Model' }]);
});

/** Unreadable encrypted account state must still allow fresh sign-in and disconnect. */
test('unreadable encrypted account store recovers on fresh sign-in and disconnect', async () => {
  const harness = createHarness();
  harness.db.setSetting('chatgpt_accounts_encrypted', Buffer.from('corrupted-or-old-key-bytes').toString('base64'));
  assert.match(harness.manager.getStatus().error, /could not be decrypted/i);

  const status = await signIn(harness);
  assert.equal(status.connected, true);
  assert.equal(status.email, 'test@example.com');

  harness.db.setSetting('chatgpt_accounts_encrypted', Buffer.from('corrupted-again').toString('base64'));
  const disconnected = await harness.manager.disconnect();
  assert.equal(disconnected.connected, false);
  assert.equal(disconnected.error, null);
});
