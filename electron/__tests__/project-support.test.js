const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { loadSupportConfig, resolveSupportConfig } = require('../support-config');

const checkoutUrl = 'https://polar.sh/checkout/project-support';

/** Create an isolated configuration directory and safely remove it after testing. */
function useDirectory(context) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-catcher-support-'));
  context.after(() => {
    assert.equal(path.dirname(directory), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith('prompt-catcher-support-'));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

/** Run actual main-process callbacks with native services and networking isolated. */
function loadMain({ config = { checkoutUrl }, configError, browserError } = {}) {
  const handlers = new Map();
  const ready = [];
  const errors = [];
  const exits = [];
  const opened = [];
  const requests = [];
  const app = {
    commandLine: { appendSwitch() {} },
    requestSingleInstanceLock: () => true,
    setAppUserModelId() {},
    on() {},
    whenReady: () => ({ then: (callback) => ready.push(callback) }),
    getPath: () => os.tmpdir(),
    exit: (code) => exits.push(code)
  };
  const logger = {
    transports: { file: {}, console: {} },
    info() {},
    warn() {},
    error: (...args) => errors.push(args.join(' '))
  };
  const overrides = {
    electron: { app, ipcMain: { handle: (channel, handler) => handlers.set(channel, handler), on() {} } },
    'electron-log': logger,
    'electron-squirrel-startup': false,
    './support-config': {
      loadSupportConfig: () => {
        if (configError) throw configError;
        return config;
      }
    },
    './external-link-handler': {
      openUrlInDefaultBrowser: async (url) => {
        if (browserError) throw browserError;
        opened.push(url);
        return Boolean(url);
      }
    },
    './ai-provider-client': { transcribeAudio: async (...args) => { requests.push(args); return 'Transcribed'; } },
    './global-settings-manager': { getGlobalTaskModel: () => null }
  };
  const context = vm.createContext({
    __dirname: path.join(__dirname, '..'),
    console: { log() {}, info() {}, warn() {}, error() {} },
    process: { argv: [], env: {}, platform: 'win32', on() {} },
    Buffer,
    URL,
    setTimeout,
    clearTimeout,
    require: (name) => {
      if (name in overrides) return overrides[name];
      if (name.startsWith('./') || name.startsWith('../dist/')) return {};
      return require(name);
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8'), context);
  return { context, handlers, ready, errors, exits, opened, requests };
}

test('support URL is required, trimmed and validated without a generic fallback', () => {
  assert.deepEqual(resolveSupportConfig({ POLAR_CHECKOUT_URL: ` ${checkoutUrl} ` }), { checkoutUrl });
  assert.deepEqual(resolveSupportConfig({}, { checkoutUrl }), { checkoutUrl });
  for (const value of ['', '  ']) {
    assert.throws(() => resolveSupportConfig({ POLAR_CHECKOUT_URL: value }, { checkoutUrl }), /POLAR_CHECKOUT_URL is required/);
  }
  assert.throws(() => resolveSupportConfig({}, {}), /POLAR_CHECKOUT_URL is required/);
  for (const value of ['not a url', 'javascript:alert(1)', 'file:///tmp/app', 'http://polar.sh', 'https://user:secret@polar.sh']) {
    assert.throws(() => resolveSupportConfig({ POLAR_CHECKOUT_URL: value }), /POLAR_CHECKOUT_URL must be a valid HTTPS URL/);
  }
});

test('installed apps read the resource directory and explicit environment takes precedence', (context) => {
  const resourcesPath = useDirectory(context);
  fs.writeFileSync(path.join(resourcesPath, 'polar-config.json'), JSON.stringify({ checkoutUrl }));
  const options = { env: {}, isPackaged: true, resourcesPath, cwd: 'unused' };
  assert.deepEqual(loadSupportConfig(options), { checkoutUrl });
  const overrideUrl = 'https://sandbox.polar.sh/checkout/project-support';
  assert.deepEqual(loadSupportConfig({ ...options, env: { POLAR_CHECKOUT_URL: overrideUrl } }), { checkoutUrl: overrideUrl });
  assert.throws(() => loadSupportConfig({ ...options, env: { POLAR_CHECKOUT_URL: '' } }), /is required/);
  fs.writeFileSync(path.join(resourcesPath, 'polar-config.json'), '{invalid');
  assert.throws(() => loadSupportConfig(options), /Cannot read polar-config.json/);
  assert.deepEqual(loadSupportConfig({ ...options, env: { POLAR_CHECKOUT_URL: overrideUrl } }), { checkoutUrl: overrideUrl });
});

test('development loads the generated resource and refuses to start without configuration', (context) => {
  const cwd = useDirectory(context);
  assert.throws(() => loadSupportConfig({ env: {}, cwd }), /is required/);
  fs.mkdirSync(path.join(cwd, 'build'));
  fs.writeFileSync(path.join(cwd, 'build/polar-config.json'), JSON.stringify({ checkoutUrl }));
  assert.deepEqual(loadSupportConfig({ env: {}, cwd }), { checkoutUrl });
});

test('build embeds only the support URL and clears stale configuration when missing', (context) => {
  const cwd = useDirectory(context);
  const scriptPath = path.join(__dirname, '../../scripts/embed-polar-config.js');
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  delete env.POLAR_CHECKOUT_URL;
  fs.writeFileSync(path.join(cwd, '.env'), `POLAR_CHECKOUT_URL="${checkoutUrl}"\nPOLAR_ORGANIZATION_ID=obsolete`);
  const built = spawnSync(process.execPath, [scriptPath], { cwd, env, encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr);
  const resource = JSON.parse(fs.readFileSync(path.join(cwd, 'build/polar-config.json'), 'utf8'));
  assert.equal(resource.checkoutUrl, checkoutUrl);
  assert.equal(resource.organizationId, undefined);
  fs.unlinkSync(path.join(cwd, '.env'));
  const missing = spawnSync(process.execPath, [scriptPath], { cwd, env, encoding: 'utf8' });
  assert.equal(missing.status, 1, missing.stderr);
  assert.match(missing.stderr, /POLAR_CHECKOUT_URL is required/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(cwd, 'build/polar-config.json'), 'utf8')).checkoutUrl, '');
});

test('main startup logs missing checkout configuration and exits before initializing services', () => {
  const main = loadMain({ configError: new Error('POLAR_CHECKOUT_URL is required; application startup aborted.') });
  main.ready[0]();
  assert.deepEqual(main.exits, [1]);
  assert.ok(main.errors.some((message) => message.includes('POLAR_CHECKOUT_URL is required; application startup aborted.')));
  assert.equal(main.handlers.has('get-licensing-status'), false);
  assert.equal(main.handlers.has('activate-license-key'), false);
  assert.equal(main.handlers.has('deactivate-license-key'), false);
});

test('support checkout opens its configured URL and reports browser failures', async () => {
  const main = loadMain();
  vm.runInContext(`supportConfig = ${JSON.stringify({ checkoutUrl })}`, main.context);
  assert.equal(await main.handlers.get('get-support-checkout-url')(), checkoutUrl);
  assert.equal((await main.handlers.get('open-project-support')()).success, true);
  assert.deepEqual(main.opened, [checkoutUrl]);
  const failed = loadMain({ browserError: new Error('Browser unavailable') });
  vm.runInContext(`supportConfig = ${JSON.stringify({ checkoutUrl })}`, failed.context);
  const result = await failed.handlers.get('open-project-support')();
  assert.equal(result.success, false);
  assert.match(result.error, /browser/);
  assert.ok(failed.errors.some((message) => message.includes('Browser unavailable')));
});

test('expired legacy trial and revoked license do not block chat, audio or hotkeys', async () => {
  const main = loadMain();
  main.context.executed = [];
  vm.runInContext(`
    db = { getSetting: (key) => ({
      trial_start_timestamp: '2000-01-01T00:00:00Z',
      polar_license_data: JSON.stringify({ status: 'revoked', expiresAt: '2000-01-01T00:00:00Z' })
    })[key] };
    resolveOpenRouterApiKeyWithSource = () => ({ apiKey: 'test-key', source: 'user' });
    aiExecutionEngine = { resolveRoute: () => ({ model: 'test/model', localFallbackCandidates: [] }) };
    captureHotkeyInvocationContext = async () => ({ capturedText: 'Selected text', sourceHwnd: null });
    tryRunPinnedDefaultTemplate = () => false;
    workflowManager = {
      startLlmRequest: async (request) => executed.push(request.model),
      setSourceWindowHandler: () => {},
      startWorkflow: (text) => executed.push(text)
    };
  `, main.context);
  assert.equal(await main.handlers.get('llm-request')(null, { model: 'test/model', messages: [] }), true);
  const audio = await main.handlers.get('transcribe-audio')(null, new ArrayBuffer(4));
  assert.equal(audio.success, true);
  assert.equal(audio.text, 'Transcribed');
  assert.equal(main.requests.length, 1);
  await vm.runInContext('handleHotkeyAsync()', main.context);
  assert.deepEqual(Array.from(main.context.executed), ['test/model', 'Selected text']);
});

test('renderer support helper reports failed checkout attempts without a success reminder', async () => {
  const moduleUrl = pathToFileURL(path.join(__dirname, '../../src/renderer/modules/project-support.js'));
  const { openProjectSupport } = await import(moduleUrl.href);
  const messages = [];
  const notify = (...args) => messages.push(args);
  await openProjectSupport({ openProjectSupport: async () => ({ success: true }) }, notify);
  assert.equal(messages.length, 0);
  await openProjectSupport({ openProjectSupport: async () => ({ success: false, error: 'Browser unavailable' }) }, notify);
  assert.deepEqual(messages, [['Browser unavailable', 'error']]);
});
