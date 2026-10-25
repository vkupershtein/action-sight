const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' };

/** Sign an ID token using a test-only key and caller-specified claims. */
function signToken(claims, key = privateKey) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'test-key' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const input = `${header}.${body}`;
  return `${input}.${crypto.sign('RSA-SHA256', Buffer.from(input), key).toString('base64url')}`;
}

/** Load actual auth modules with isolated OS encryption and network boundaries. */
function createHarness(options = {}) {
  const settings = new Map();
  const requests = [];
  const pages = [];
  const modules = new Map();
  let currentUrl;
  let encryptionAvailable = true;
  const safeStorage = {
    /** Report the test-controlled OS encryption state. */
    isEncryptionAvailable() { return encryptionAvailable; },
    /** Encode credentials with an obvious test envelope. */
    encryptString(value) { return Buffer.from(`encrypted:${value}`); },
    /** Decode only this fixture's credential envelope. */
    decryptString(value) {
      const text = value.toString();
      if (!text.startsWith('encrypted:')) throw new Error('Invalid test ciphertext');
      return text.slice(10);
    }
  };
  const db = {
    /** Read a device-local setting. */
    getSetting(key) { return settings.get(key) || null; },
    /** Write a device-local setting. */
    setSetting(key, value) { settings.set(key, value); }
  };
  /** Return a JSON HTTP response without external requests. */
  function json(payload, status = 200) {
    return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
  }
  /** Emulate only the documented OpenAI auth endpoints. */
  async function fetchFn(url, init = {}) {
    const target = String(url);
    const form = new URLSearchParams(init.body);
    requests.push({ url: target, form, init });
    if (options.fetchFn) {
      const result = await options.fetchFn(target, init, { form, json, currentUrl });
      if (result) return result;
    }
    if (target.endsWith('/.well-known/openid-configuration')) {
      return json({ issuer: 'https://auth.openai.com', jwks_uri: 'https://auth.openai.com/.well-known/jwks.json', revocation_endpoint: 'https://auth.openai.com/oauth/revoke' });
    }
    if (target.endsWith('/.well-known/jwks.json')) return json({ keys: [jwk] });
    if (target.endsWith('/oauth/revoke')) return new Response(null, { status: 200 });
    if (target.endsWith('/oauth/token')) {
      if (form.get('client_id') !== (options.clientId || 'oaiapp_test')) {
        return json({ error: 'invalid_client' }, 400);
      }
      const now = Math.floor(Date.now() / 1000);
      const claims = {
        iss: 'https://auth.openai.com', aud: options.clientId || 'oaiapp_test', sub: 'user_test',
        email: 'test@example.com', name: 'Tester', exp: now + 3600, iat: now,
        nonce: currentUrl.searchParams.get('nonce'), ...options.claims
      };
      const payload = {
        access_token: 'test-access-token', refresh_token: 'test-refresh-token',
        id_token: signToken(claims), token_type: 'Bearer', expires_in: 3600,
        scope: 'openid email profile offline_access resource.invoke chatgpt.tokens.use.direct',
        ...options.tokenPayload
      };
      return json(payload);
    }
    throw new Error(`Unexpected auth endpoint: ${new URL(target).pathname}`);
  }
  /** Resolve production modules while keeping test mocks out of global require state. */
  function load(filename) {
    const absolute = path.resolve(__dirname, '../..', filename);
    if (modules.has(absolute)) return modules.get(absolute).exports;
    const module = { exports: {} };
    modules.set(absolute, module);
    /** Resolve a dependency relative to the loaded production module. */
    function localRequire(name) {
      if (name === 'electron') return { safeStorage, shell: { openExternal: openBrowser } };
      if (name === 'electron-log') return { warn() {}, error() {}, info() {} };
      if (name.startsWith('./chatgpt-')) return load(`${name.slice(2)}.js`);
      return require(name);
    }
    const context = vm.createContext({
      require: localRequire, module, exports: module.exports, Buffer, URL, URLSearchParams,
      AbortController, setTimeout, clearTimeout, fetch: fetchFn, console, process
    });
    vm.runInContext(fs.readFileSync(absolute, 'utf8'), context, { filename: absolute });
    return module.exports;
  }
  /** Simulate the browser callback, recording the final browser success or failure page. */
  async function openBrowser(value) {
    currentUrl = new URL(value);
    if (options.openBrowser) return options.openBrowser(currentUrl);
    const callback = new URL(currentUrl.searchParams.get('redirect_uri'));
    callback.searchParams.set('state', currentUrl.searchParams.get('state'));
    callback.searchParams.set('code', 'test-auth-code');
    if (!options.omitClientId) callback.searchParams.set('client_id', options.callbackClientId || options.clientId || 'oaiapp_test');
    if (options.callbackError) {
      callback.searchParams.set('error', options.callbackError);
      callback.searchParams.set('error_description', '<script>unsafe</script>');
    }
    const response = await fetch(callback);
    pages.push({ status: response.status, text: await response.text() });
  }
  const { ChatGptSessionManager } = load('chatgpt-session-manager.js');
  const manager = new ChatGptSessionManager(db, { fetchFn });
  return {
    manager, db, settings, requests, pages, load, openBrowser,
    /** Return the current sign-in URL for protocol assertions. */
    get url() { return currentUrl; },
    /** Change OS encryption availability during an attempt. */
    setEncryptionAvailable(value) { encryptionAvailable = value; }
  };
}

module.exports = { createHarness, signToken, jwk };
