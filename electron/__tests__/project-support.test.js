const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { loadSupportConfig, resolveSupportConfig } = require('../support-config');

const supportUrl = 'https://buymeacoffee.com/actionsight';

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
function loadMain({ config = { supportUrl }, browserError, databaseStub } = {}) {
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
      loadSupportConfig: () => config
    },
    ...(databaseStub ? { './database': databaseStub } : {}),
    './external-link-handler': {
      openUrlInDefaultBrowser: async (url) => {
        if (browserError) throw browserError;
        opened.push(url);
        return Boolean(url);
      }
    },
    './ai-provider-client': { transcribeAudio: async (...args) => { requests.push(args); return 'Transcribed'; } }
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

test('support URL is trimmed, validated, and falls back to empty without throwing', () => {
  const warnings = [];
  const logger = { warn: (message) => warnings.push(message) };
  assert.deepEqual(resolveSupportConfig({ BUYMEACOFFEE_URL: ` ${supportUrl} ` }, {}, logger), { supportUrl });
  assert.deepEqual(resolveSupportConfig({}, { supportUrl }, logger), { supportUrl });
  for (const value of ['', '  ']) {
    assert.deepEqual(resolveSupportConfig({ BUYMEACOFFEE_URL: value }, { supportUrl }, logger), { supportUrl: '' });
  }
  assert.deepEqual(resolveSupportConfig({}, {}, logger), { supportUrl: '' });
  assert.equal(warnings.length, 0);
  for (const value of ['not a url', 'javascript:alert(1)', 'file:///tmp/app', 'http://buymeacoffee.com/actionsight', 'https://user:secret@buymeacoffee.com/actionsight']) {
    assert.deepEqual(resolveSupportConfig({ BUYMEACOFFEE_URL: value }, {}, logger), { supportUrl: '' });
  }
  assert.equal(warnings.length, 5);
  assert.ok(warnings.every((message) => /BUYMEACOFFEE_URL must be a valid HTTPS URL/.test(message)));
});

test('installed apps read the resource directory and explicit environment takes precedence', (context) => {
  const resourcesPath = useDirectory(context);
  const warnings = [];
  const logger = { warn: (message) => warnings.push(message) };
  fs.writeFileSync(path.join(resourcesPath, 'support-config.json'), JSON.stringify({ supportUrl }));
  const options = { env: {}, isPackaged: true, resourcesPath, cwd: 'unused', logger };
  assert.deepEqual(loadSupportConfig(options), { supportUrl });
  const overrideUrl = 'https://buymeacoffee.com/override';
  assert.deepEqual(loadSupportConfig({ ...options, env: { BUYMEACOFFEE_URL: overrideUrl } }), { supportUrl: overrideUrl });
  assert.deepEqual(loadSupportConfig({ ...options, env: { BUYMEACOFFEE_URL: '' } }), { supportUrl: '' });
  fs.writeFileSync(path.join(resourcesPath, 'support-config.json'), '{invalid');
  assert.deepEqual(loadSupportConfig(options), { supportUrl: '' });
  assert.ok(warnings.some((message) => /Cannot read support-config\.json/.test(message)));
  assert.deepEqual(loadSupportConfig({ ...options, env: { BUYMEACOFFEE_URL: overrideUrl } }), { supportUrl: overrideUrl });
});

test('development loads the generated resource and starts cleanly when unconfigured', (context) => {
  const cwd = useDirectory(context);
  assert.deepEqual(loadSupportConfig({ env: {}, cwd }), { supportUrl: '' });
  fs.mkdirSync(path.join(cwd, 'build'));
  fs.writeFileSync(path.join(cwd, 'build/support-config.json'), JSON.stringify({ supportUrl }));
  assert.deepEqual(loadSupportConfig({ env: {}, cwd }), { supportUrl });
});

test('build embeds only the support URL and clears stale configuration when missing', (context) => {
  const cwd = useDirectory(context);
  const scriptPath = path.join(__dirname, '../../scripts/embed-support-config.js');
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  delete env.BUYMEACOFFEE_URL;
  fs.writeFileSync(path.join(cwd, '.env'), `BUYMEACOFFEE_URL="${supportUrl}"\nPOLAR_ORGANIZATION_ID=obsolete`);
  const built = spawnSync(process.execPath, [scriptPath], { cwd, env, encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr);
  const resource = JSON.parse(fs.readFileSync(path.join(cwd, 'build/support-config.json'), 'utf8'));
  assert.equal(resource.supportUrl, supportUrl);
  assert.equal(resource.organizationId, undefined);
  fs.unlinkSync(path.join(cwd, '.env'));
  const missing = spawnSync(process.execPath, [scriptPath], { cwd, env, encoding: 'utf8' });
  assert.equal(missing.status, 0, missing.stderr);
  assert.match(missing.stdout, /wrote empty project support resource/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(cwd, 'build/support-config.json'), 'utf8')).supportUrl, '');
});

test('main startup continues when support URL is missing without license handlers', () => {
  let databaseReached = false;
  const main = loadMain({
    config: { supportUrl: '' },
    databaseStub: function MockDatabase() {
      databaseReached = true;
      throw new Error('STOP_AFTER_SUPPORT_CONFIG');
    }
  });
  assert.throws(() => main.ready[0](), /STOP_AFTER_SUPPORT_CONFIG/);
  assert.equal(databaseReached, true);
  assert.deepEqual(main.exits, []);
  assert.equal(vm.runInContext('supportConfig?.supportUrl', main.context), '');
  assert.equal(main.handlers.has('get-licensing-status'), false);
  assert.equal(main.handlers.has('activate-license-key'), false);
  assert.equal(main.handlers.has('deactivate-license-key'), false);
});

test('support link opens configured URL, returns unavailable when missing, and reports browser failures', async () => {
  const main = loadMain();
  vm.runInContext(`supportConfig = ${JSON.stringify({ supportUrl })}`, main.context);
  assert.equal(await main.handlers.get('get-support-url')(), supportUrl);
  assert.equal((await main.handlers.get('open-project-support')()).success, true);
  assert.deepEqual(main.opened, [supportUrl]);

  const unconfigured = loadMain();
  vm.runInContext('supportConfig = { supportUrl: "" }', unconfigured.context);
  assert.equal(await unconfigured.handlers.get('get-support-url')(), '');
  const missingResult = await unconfigured.handlers.get('open-project-support')();
  assert.equal(missingResult.success, false);
  assert.equal(missingResult.error, 'Project support link is currently unavailable.');

  const failed = loadMain({ browserError: new Error('Browser unavailable') });
  vm.runInContext(`supportConfig = ${JSON.stringify({ supportUrl })}`, failed.context);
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
    openRouterManager = {
      resolveApiKeyWithSource: () => ({ apiKey: 'test-key', source: 'user' }),
      getGlobalTaskModel: () => null
    };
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

test('renderer support helper reports failed support link attempts without a success reminder', async () => {
  const moduleUrl = pathToFileURL(path.join(__dirname, '../../src/renderer/modules/project-support.js'));
  const { openProjectSupport } = await import(moduleUrl.href);
  const messages = [];
  const notify = (...args) => messages.push(args);
  await openProjectSupport({ openProjectSupport: async () => ({ success: true }) }, notify);
  assert.equal(messages.length, 0);
  await openProjectSupport({ openProjectSupport: async () => ({ success: false, error: 'Browser unavailable' }) }, notify);
  assert.deepEqual(messages, [['Browser unavailable', 'error']]);
});
