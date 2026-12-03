import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import {
  ACCOUNTS_KEY,
  CHATGPT_LEGACY_SETTINGS_KEYS,
  createChatGptAccountManager,
  type ChatGptAccountManager
} from '../chatgpt-account-manager';
import type { SecretStorageAdapter, SettingsStoreAdapter } from '../openrouter-manager';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' };

function signToken(claims: Record<string, unknown>, key = privateKey): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'test-key' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const input = `${header}.${body}`;
  return `${input}.${crypto.sign('RSA-SHA256', Buffer.from(input), key).toString('base64url')}`;
}

interface HarnessOptions {
  clientId?: string;
  callbackClientId?: string;
  omitClientId?: boolean;
  callbackError?: string;
  claims?: Record<string, unknown>;
  tokenPayload?: Record<string, unknown>;
  openBrowser?: (url: URL) => Promise<void> | void;
  fetchFn?: (
    url: string,
    init: RequestInit,
    helpers: {
      form: URLSearchParams;
      json: (payload: unknown, status?: number) => Response;
      currentUrl: URL | undefined;
    }
  ) => Promise<Response | null | undefined>;
}

function createHarness(options: HarnessOptions = {}) {
  const settings = new Map<string, string>();
  const requests: Array<{ url: string; form: URLSearchParams; init: RequestInit }> = [];
  const pages: Array<{ status: number; text: string }> = [];
  let currentUrl: URL | undefined;
  let encryptionAvailable = true;

  const secretStorage: SecretStorageAdapter = {
    isEncryptionAvailable: () => encryptionAvailable,
    encryptString: (value: string) => Buffer.from(`encrypted:${value}`),
    decryptString: (value: Buffer) => {
      const text = value.toString();
      if (!text.startsWith('encrypted:')) throw new Error('Invalid test ciphertext');
      return text.slice(10);
    }
  };

  const settingsStore: SettingsStoreAdapter = {
    getSetting: (key: string) => settings.get(key) ?? null,
    setSetting: (key: string, value: string) => {
      settings.set(key, value);
    }
  };

  function json(payload: unknown, status = 200): Response {
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const fetchFn: typeof fetch = async (input, init = {}) => {
    const target = String(input);
    const form = new URLSearchParams(typeof init.body === 'string' ? init.body : '');
    requests.push({ url: target, form, init });

    if (options.fetchFn) {
      const custom = await options.fetchFn(target, init, { form, json, currentUrl });
      if (custom) return custom;
    }

    if (target.endsWith('/.well-known/openid-configuration')) {
      return json({
        issuer: 'https://auth.openai.com',
        jwks_uri: 'https://auth.openai.com/.well-known/jwks.json',
        revocation_endpoint: 'https://auth.openai.com/oauth/revoke'
      });
    }
    if (target.endsWith('/.well-known/jwks.json')) {
      return json({ keys: [jwk] });
    }
    if (target.endsWith('/oauth/revoke')) {
      return new Response(null, { status: 200 });
    }
    if (target.endsWith('/oauth/token')) {
      if (form.get('client_id') !== (options.clientId || 'oaiapp_test')) {
        return json({ error: 'invalid_client' }, 400);
      }
      const now = Math.floor(Date.now() / 1000);
      const claims = {
        iss: 'https://auth.openai.com',
        aud: options.clientId || 'oaiapp_test',
        sub: 'user_test',
        email: 'test@example.com',
        name: 'Tester',
        exp: now + 3600,
        iat: now,
        nonce: currentUrl?.searchParams.get('nonce'),
        ...options.claims
      };
      return json({
        access_token: 'test-access-token',
        refresh_token: 'test-refresh-token',
        id_token: signToken(claims),
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'openid email profile offline_access resource.invoke chatgpt.tokens.use.direct',
        ...options.tokenPayload
      });
    }
    throw new Error(`Unexpected endpoint: ${target}`);
  };

  async function openBrowser(value: string): Promise<void> {
    currentUrl = new URL(value);
    if (options.openBrowser) {
      await options.openBrowser(currentUrl);
      return;
    }
    const callback = new URL(currentUrl.searchParams.get('redirect_uri') || '');
    callback.searchParams.set('state', currentUrl.searchParams.get('state') || '');
    callback.searchParams.set('code', 'test-auth-code');
    if (!options.omitClientId) {
      callback.searchParams.set('client_id', options.callbackClientId || options.clientId || 'oaiapp_test');
    }
    if (options.callbackError) {
      callback.searchParams.set('error', options.callbackError);
      callback.searchParams.set('error_description', '<script>unsafe</script>');
    }
    const response = await fetch(callback);
    pages.push({ status: response.status, text: await response.text() });
  }

  const manager: ChatGptAccountManager = createChatGptAccountManager({
    settingsStore,
    secretStorage,
    fetchFn,
    openExternal: openBrowser,
    logger: { info: () => {}, warn: () => {}, error: () => {} }
  });

  return {
    manager,
    settingsStore,
    secretStorage,
    fetchFn,
    settings,
    requests,
    pages,
    openBrowser,
    get url() {
      return currentUrl;
    },
    setEncryptionAvailable(value: boolean) {
      encryptionAvailable = value;
    }
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function signIn(
  harness: ReturnType<typeof createHarness>,
  overrides: { timeoutMs?: number; accountId?: string; newAccount?: boolean } = {}
) {
  return harness.manager.startAuthorization({
    openBrowser: harness.openBrowser,
    timeoutMs: 3000,
    ...overrides
  });
}

test('init creates urn:uuid host ID and migrates legacy bare UUIDv4 in place', () => {
  const harness = createHarness();
  const bareUuid = '12345678-1234-4123-8123-123456789abc';
  harness.settingsStore.setSetting(CHATGPT_LEGACY_SETTINGS_KEYS.HOST_ID, bareUuid);
  const migrated = harness.manager.init();
  assert.equal(migrated.hostId, `urn:uuid:${bareUuid}`);
  assert.equal(harness.settings.get(CHATGPT_LEGACY_SETTINGS_KEYS.HOST_ID), `urn:uuid:${bareUuid}`);

  const freshHarness = createHarness();
  const created = freshHarness.manager.init();
  assert.match(created.hostId, /^urn:uuid:[0-9a-f-]{36}$/i);
});

test('first sign-in exchanges with callback client ID and stores a verified session', async () => {
  const harness = createHarness();
  const status = await signIn(harness);
  const exchange = harness.requests.find((request) => request.form.get('grant_type') === 'authorization_code');
  assert.equal(exchange?.form.get('client_id'), 'oaiapp_test');
  assert.equal(exchange?.form.get('redirect_uri'), harness.url?.searchParams.get('redirect_uri'));
  assert.equal(status.connected, true);
  assert.equal(status.email, 'test@example.com');
  assert.equal(status.hasPlanUse, true);
  assert.equal(harness.pages[0]?.status, 200);
  assert.match(harness.pages[0]?.text || '', /Connected to ChatGPT/);
  assert.equal(harness.manager.getStatus().authInProgress, false);
});

test('sign-in rejects an ID token for a different client', async () => {
  const harness = createHarness({ claims: { aud: 'another-client' } });
  await assert.rejects(signIn(harness));
  assert.equal(harness.manager.getStatus().connected, false);
  assert.equal(harness.pages[0]?.status, 400);
  assert.doesNotMatch(harness.pages[0]?.text || '', /Connected to ChatGPT/);
});

test('reconnect reuses issued client ID, omits agent hint, and accepts an omitted callback ID', async () => {
  const options: HarnessOptions = {};
  const harness = createHarness(options);
  await signIn(harness);
  options.omitClientId = true;
  await signIn(harness);
  assert.equal(harness.url?.searchParams.get('client_id'), 'oaiapp_test');
  assert.equal(harness.url?.searchParams.has('agent_name_hint'), false);
  assert.equal(harness.url?.searchParams.get('login_hint'), 'test@example.com');
  assert.ok(harness.url?.searchParams.get('id_token_hint'));
  const status = harness.manager.getStatus();
  assert.equal(status.accounts?.length, 1);
  assert.doesNotMatch(JSON.stringify(status), /test-access-token|test-refresh-token|eyJ/);
});

test('registration without issued callback ID fails before token exchange', async () => {
  const harness = createHarness({ omitClientId: true });
  await assert.rejects(signIn(harness), { code: 'MISSING_CLIENT_ID' });
  assert.equal(harness.requests.length, 0);
  assert.equal(harness.pages[0]?.status, 400);
});

test('failed initial token exchange retains its issued registration for a fresh authorization', async () => {
  const options: HarnessOptions = {
    fetchFn: async (_url, _init, { form, json }) =>
      (form.get('grant_type') === 'authorization_code' ? json({ error: 'invalid_grant' }, 400) : null)
  };
  const harness = createHarness(options);
  await assert.rejects(signIn(harness));
  assert.equal(harness.manager.getStatus().connected, false);
  assert.equal(harness.manager.getStatus().pendingAccountId, 'oaiapp_test');
  options.fetchFn = undefined;
  options.omitClientId = true;
  await signIn(harness);
  assert.equal(harness.url?.searchParams.get('client_id'), 'oaiapp_test');
  assert.equal(harness.manager.getStatus().connected, true);
});

test('mismatched callback preserves the active account and does not exchange its code', async () => {
  const options: HarnessOptions = {};
  const harness = createHarness(options);
  await signIn(harness);
  const before = harness.settings.get(ACCOUNTS_KEY);
  const count = harness.requests.length;
  options.callbackClientId = 'oaiapp_other';
  await assert.rejects(signIn(harness), { code: 'CLIENT_ID_MISMATCH' });
  assert.equal(harness.settings.get(ACCOUNTS_KEY), before);
  assert.equal(harness.requests.length, count);
  assert.equal(harness.manager.getStatus().connected, true);
});

test('invalid identity claims fail closed without saving credentials', async (context) => {
  const now = Math.floor(Date.now() / 1000);
  for (const [name, claims] of Object.entries({
    issuer: { iss: 'https://auth.openai.com.attacker.test' },
    audience: { aud: 'other' },
    nonce: { nonce: 'other' },
    expiration: { exp: now - 1 },
    missingExpiration: { exp: null },
    subject: { sub: '' },
    future: { nbf: now + 3600 }
  })) {
    await context.test(name, async () => {
      const harness = createHarness({ claims });
      await assert.rejects(signIn(harness), { code: 'INVALID_ID_TOKEN' });
      assert.equal(harness.manager.getStatus().connected, false);
      assert.equal(harness.pages[0]?.status, 400);
    });
  }
});

test('unsigned and tampered ID tokens are rejected', async () => {
  const claims = {
    iss: 'https://auth.openai.com',
    aud: 'oaiapp_test',
    sub: 'user_test',
    exp: Math.floor(Date.now() / 1000) + 3600
  };
  for (const idToken of [
    `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.`,
    `${signToken(claims).split('.').slice(0, 2).join('.')}.invalid-signature`
  ]) {
    const harness = createHarness({ tokenPayload: { id_token: idToken } });
    await assert.rejects(signIn(harness), { code: 'INVALID_ID_TOKEN' });
    assert.equal(harness.manager.getStatus().connected, false);
  }
});

test('identity-only sign-in requires deliberate plan consent before inference', async () => {
  const harness = createHarness({ tokenPayload: { scope: 'openid email profile offline_access' } });
  const status = await signIn(harness);
  assert.equal(status.connected, true);
  assert.equal(status.hasPlanUse, false);
  await assert.rejects(harness.manager.getValidAccessToken(), { code: 'PLAN_USE_NOT_ENABLED' });
  await signIn(harness);
  assert.equal(harness.url?.searchParams.get('prompt'), 'consent');
});

test('invalid returning identity and unavailable encryption preserve existing credentials', async () => {
  const options: HarnessOptions = {};
  const harness = createHarness(options);
  await signIn(harness);
  const before = harness.settings.get(ACCOUNTS_KEY);
  options.claims = { sub: 'different-user' };
  await assert.rejects(signIn(harness), { code: 'IDENTITY_MISMATCH' });
  assert.equal(harness.settings.get(ACCOUNTS_KEY), before);
  harness.setEncryptionAvailable(false);
  await assert.rejects(signIn(harness), { code: 'ENCRYPTION_UNAVAILABLE' });
  assert.equal(harness.settings.get(ACCOUNTS_KEY), before);
});

test('adding and selecting saved accounts keeps credentials, model preferences, and identity separate', async () => {
  const options: HarnessOptions = {};
  const harness = createHarness(options);
  await signIn(harness);
  harness.manager.setSelectedModel('first-model');
  options.clientId = 'oaiapp_second';
  options.claims = { sub: 'second-user' };
  await signIn(harness, { newAccount: true });
  assert.equal(harness.url?.searchParams.get('client_id'), 'dynamic_agent_client');
  assert.equal(harness.url?.searchParams.has('id_token_hint'), false);
  assert.equal(harness.manager.getStatus().accounts?.length, 2);
  assert.equal(harness.manager.getSelectedModel(), null);
  options.clientId = 'oaiapp_test';
  options.claims = {};
  await signIn(harness, { accountId: 'oaiapp_test' });
  assert.equal(harness.manager.getSelectedModel(), 'first-model');
  assert.equal(harness.manager.getStatus().accounts?.length, 2);
});

test('refresh is serialized and persists replacement tokens and expiry', async () => {
  const options: HarnessOptions = {};
  const harness = createHarness(options);
  await signIn(harness);
  options.tokenPayload = { access_token: 'rotated-access', refresh_token: 'rotated-refresh' };
  const tokens = await Promise.all(
    Array.from({ length: 4 }, () => harness.manager.refreshSessionIfNeeded({ force: true }))
  );
  assert.deepEqual(tokens, Array(4).fill('rotated-access'));
  assert.equal(harness.requests.filter((request) => request.form.get('grant_type') === 'refresh_token').length, 1);
  assert.equal(await harness.manager.getValidAccessToken(), 'rotated-access');
});

test('refresh preserves credentials on temporary errors and clears tokens only on terminal grant failure', async () => {
  const options: HarnessOptions = {};
  const harness = createHarness(options);
  await signIn(harness);
  const before = harness.settings.get(ACCOUNTS_KEY);
  options.fetchFn = async (_url, _init, { form, json }) =>
    (form.get('grant_type') === 'refresh_token' ? json({ error: 'temporarily_unavailable' }, 503) : null);
  await assert.rejects(harness.manager.refreshSessionIfNeeded({ force: true }));
  assert.equal(harness.settings.get(ACCOUNTS_KEY), before);
  options.fetchFn = async (_url, _init, { form, json }) =>
    (form.get('grant_type') === 'refresh_token' ? json({ error: 'refresh_token_reused' }, 400) : null);
  await assert.rejects(harness.manager.refreshSessionIfNeeded({ force: true }));
  assert.equal(harness.manager.getStatus().connected, false);
  assert.equal(harness.manager.getStatus().accounts?.length, 1);
});

test('disconnect revokes through discovery and reconnect reuses registration without token hints', async () => {
  const harness = createHarness();
  await signIn(harness);
  const status = await harness.manager.disconnect();
  const revocation = harness.requests.find((request) => request.url === 'https://auth.openai.com/oauth/revoke');
  assert.equal(revocation?.form.get('token_type_hint'), 'refresh_token');
  assert.equal(revocation?.form.get('client_id'), 'oaiapp_test');
  assert.equal(revocation?.form.get('token'), 'test-refresh-token');
  assert.equal(status.connected, false);
  assert.equal(status.revocationConfirmed, true);
  assert.equal(status.accounts?.length, 1);
  await signIn(harness);
  assert.equal(harness.url?.searchParams.get('client_id'), 'oaiapp_test');
  assert.equal(harness.url?.searchParams.has('id_token_hint'), false);
});

test('disconnect reports unconfirmed remote revocation after bounded retries', async () => {
  const options: HarnessOptions = {};
  const harness = createHarness(options);
  await signIn(harness);
  options.fetchFn = async (url, _init, { json }) =>
    (url.endsWith('/oauth/revoke') ? json({ error: 'temporarily_unavailable' }, 503) : null);
  const status = await harness.manager.disconnect();
  assert.equal(status.connected, false);
  assert.equal(status.revocationConfirmed, false);
  assert.match(status.error || '', /Remote revocation was not confirmed/);
  assert.equal(harness.requests.filter((request) => request.url.endsWith('/oauth/revoke')).length, 2);
});

test('browser-launch failure and provider denial are visible without exposing URLs or remote HTML', async () => {
  const options: HarnessOptions = {
    openBrowser: async () => {
      throw new Error('sensitive-url-id-token');
    }
  };
  const harness = createHarness(options);
  await assert.rejects(signIn(harness), { code: 'BROWSER_OPEN_FAILED' });
  assert.equal(harness.manager.getStatus().authInProgress, false);
  assert.doesNotMatch(harness.manager.getStatus().error || '', /sensitive/);
  delete options.openBrowser;
  options.callbackError = 'access_denied';
  await assert.rejects(signIn(harness), { code: 'REMOTE_AUTH_ERROR' });
  assert.doesNotMatch(harness.pages[0]?.text || '', /<script>|unsafe/);
  assert.equal(harness.requests.length, 0);
});

test('cancel after callback prevents late token responses from reconnecting the app', async () => {
  const started = deferred();
  const release = deferred();
  const harness = createHarness({
    fetchFn: async (_url, _init, { form }) => {
      if (form.get('grant_type') === 'authorization_code') {
        started.resolve();
        await release.promise;
      }
      return null;
    }
  });
  const auth = signIn(harness);
  const rejected = assert.rejects(auth, { code: 'AUTH_CANCELLED' });
  await started.promise;
  harness.manager.cancelAuthorization();
  release.resolve();
  await rejected;
  assert.equal(harness.manager.getStatus().connected, false);
  assert.equal(harness.manager.getStatus().authInProgress, false);
  assert.equal(harness.pages[0]?.status, 400);
});

test('timeout after receiving callback prevents late session commits', async () => {
  const started = deferred();
  const release = deferred();
  const harness = createHarness({
    fetchFn: async (_url, _init, { form }) => {
      if (form.get('grant_type') === 'authorization_code') {
        started.resolve();
        await release.promise;
      }
      return null;
    }
  });
  const auth = signIn(harness, { timeoutMs: 60 });
  const rejected = assert.rejects(auth, { code: 'AUTH_CANCELLED' });
  await started.promise;
  await new Promise((resolve) => setTimeout(resolve, 90));
  release.resolve();
  await rejected;
  assert.equal(harness.manager.getStatus().connected, false);
  assert.equal(harness.pages[0]?.status, 400);
});

test('disconnect racing refresh revokes the latest refresh token and cannot resurrect the session', async () => {
  const started = deferred();
  const release = deferred();
  const options: HarnessOptions = {};
  const harness = createHarness(options);
  await signIn(harness);
  options.tokenPayload = { access_token: 'rotated-access', refresh_token: 'rotated-refresh' };
  options.fetchFn = async (_url, _init, { form }) => {
    if (form.get('grant_type') === 'refresh_token') {
      started.resolve();
      await release.promise;
    }
    return null;
  };
  const refresh = harness.manager.refreshSessionIfNeeded({ force: true });
  const rejected = assert.rejects(refresh, { code: 'SESSION_CHANGED' });
  await started.promise;
  const disconnect = harness.manager.disconnect();
  release.resolve();
  await rejected;
  await disconnect;
  const revoke = harness.requests.find((request) => request.form.get('token_type_hint') === 'refresh_token');
  assert.equal(revoke?.form.get('token'), 'rotated-refresh');
  assert.equal(harness.manager.getStatus().connected, false);
});

test('validated sessions survive restart and raw credentials stay out of settings and status', async () => {
  const harness = createHarness();
  await signIn(harness);
  const restarted = createChatGptAccountManager({
    settingsStore: harness.settingsStore,
    secretStorage: harness.secretStorage,
    fetchFn: harness.fetchFn,
    openExternal: harness.openBrowser
  });
  assert.equal(await restarted.getValidAccessToken(), 'test-access-token');
  assert.equal(restarted.getStatus().email, 'test@example.com');
  assert.doesNotMatch(JSON.stringify([...harness.settings]), /test-access-token|test-refresh-token/);
  assert.doesNotMatch(JSON.stringify(restarted.getStatus()), /test-access-token|test-refresh-token/);
});

test('getModels fetches, caches per account, and feeds ModelCatalogStore', async () => {
  const options: HarnessOptions = {
    fetchFn: async (url, _init, { json }) => {
      if (url === 'https://api.openai.com/v1/models') {
        return json({
          models: [{ slug: 'plan-model', display_name: 'Plan Model', visibility: 'list' }]
        });
      }
      return null;
    }
  };
  const harness = createHarness(options);
  await signIn(harness);

  const first = await harness.manager.getModels();
  assert.deepEqual(first, [{ slug: 'plan-model', displayName: 'Plan Model', supportedFeatures: [] }]);
  const second = await harness.manager.getModels();
  assert.deepEqual(second, first);
  assert.equal(
    harness.requests.filter((request) => request.url === 'https://api.openai.com/v1/models').length,
    1
  );

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createModelCatalogStore } = require(path.join(
    __dirname,
    '../../../../dist/renderer-tests/renderer/stores/model-catalog-store.js'
  )) as {
    createModelCatalogStore: (deps: {
      getChatGptStatus: () => Promise<unknown>;
      getChatGptModels: () => Promise<unknown>;
    }) => {
      getState: () => { refreshChatGptModels: () => Promise<Array<{ id: string; label: string }>> };
    };
  };
  const store = createModelCatalogStore({
    getChatGptStatus: async () => harness.manager.getStatus(),
    getChatGptModels: async () => harness.manager.getModels()
  });
  assert.deepEqual(await store.getState().refreshChatGptModels(), [
    { id: 'chatgpt:plan-model', label: 'Plan Model' }
  ]);
});

test('unreadable encrypted account store recovers on fresh sign-in and disconnect', async () => {
  const harness = createHarness();
  harness.settingsStore.setSetting(ACCOUNTS_KEY, Buffer.from('corrupted-or-old-key-bytes').toString('base64'));
  assert.match(harness.manager.getStatus().error || '', /could not be decrypted/i);

  const status = await signIn(harness);
  assert.equal(status.connected, true);
  assert.equal(status.email, 'test@example.com');

  harness.settingsStore.setSetting(ACCOUNTS_KEY, Buffer.from('corrupted-again').toString('base64'));
  const disconnected = await harness.manager.disconnect();
  assert.equal(disconnected.connected, false);
  assert.equal(disconnected.error, null);
});
