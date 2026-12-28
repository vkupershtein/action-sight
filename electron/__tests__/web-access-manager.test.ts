import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  createWebAccessManager,
  resolveMaxCacheSize,
  WebFetchCache,
  type BrowserWindowLike
} from '../web-access-manager';
import {
  classifyPage,
  extractReadableDocument,
  formatTranscriptAsMarkdown,
  isNonHtmlContentType,
  isNonHtmlMediaUrl,
  isUrlAllowedForWebFetch,
  parseYouTubeTranscriptXml,
  retrieveYouTubeVideoId
} from '../web-html-extractor';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createFakeBrowserWindow(
  behavior: {
    snapshot?: Record<string, unknown>;
    snapshots?: Array<Record<string, unknown>>;
    onLoadUrl?: (url: string, win: FakeWindowController) => void;
  } = {}
) {
  let destroyed = false;
  let shown = false;
  let focused = false;
  let callIndex = 0;
  let currentUrl = 'about:blank';
  let userAgent = 'Mozilla/5.0 Electron/28.0.0 Chrome/120.0.6099.0 Safari/537.36';
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const wcListeners = new Map<string, Array<(...args: unknown[]) => void>>();

  const controller = {
    emitWindow(event: string, ...args: unknown[]) {
      for (const fn of listeners.get(event) || []) fn(...args);
    },
    emitWebContents(event: string, ...args: unknown[]) {
      for (const fn of wcListeners.get(event) || []) fn(...args);
    },
    get isShown() {
      return shown;
    },
    get isFocused() {
      return focused;
    },
    get userAgent() {
      return userAgent;
    },
    get isDestroyed() {
      return destroyed;
    }
  };

  const windowRef: BrowserWindowLike = {
    webContents: {
      session: {
        setPermissionCheckHandler: () => {},
        setDevicePermissionHandler: () => {}
      },
      getUserAgent: () => userAgent,
      setUserAgent: (ua: string) => {
        userAgent = ua;
      },
      getURL: () => currentUrl,
      setWindowOpenHandler: () => {},
      on: (event: string, listener: (...args: unknown[]) => void) => {
        const list = wcListeners.get(event) || [];
        list.push(listener);
        wcListeners.set(event, list);
      },
      executeJavaScript: async () => {
        if (behavior.snapshots) {
          const next = behavior.snapshots[Math.min(callIndex, behavior.snapshots.length - 1)];
          callIndex += 1;
          return next;
        }
        return behavior.snapshot || { html: '', url: currentUrl, title: '', description: '' };
      }
    },
    isDestroyed: () => destroyed,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      controller.emitWindow('closed');
    },
    show: () => {
      shown = true;
    },
    focus: () => {
      focused = true;
    },
    loadURL: async (url: string) => {
      currentUrl = url;
      behavior.onLoadUrl?.(url, controller);
    },
    on: (event: string, listener: (...args: unknown[]) => void) => {
      const list = listeners.get(event) || [];
      list.push(listener);
      listeners.set(event, list);
    }
  };

  return { windowRef, controller };
}

type FakeWindowController = ReturnType<typeof createFakeBrowserWindow>['controller'];

function createNoopLogger() {
  return { info: () => {}, warn: () => {}, error: () => {} };
}

test('URL safety blocks localhost, private IPv4/IPv6, and non-http schemes while allowing public URLs', () => {
  assert.equal(isUrlAllowedForWebFetch('https://example.com/docs').ok, true);
  assert.equal(isUrlAllowedForWebFetch('http://localhost:3000').ok, false);
  assert.equal(isUrlAllowedForWebFetch('http://sub.localhost/test').ok, false);
  assert.equal(isUrlAllowedForWebFetch('http://127.0.0.1').ok, false);
  assert.equal(isUrlAllowedForWebFetch('http://10.0.0.5').ok, false);
  assert.equal(isUrlAllowedForWebFetch('http://192.168.1.10').ok, false);
  assert.equal(isUrlAllowedForWebFetch('http://[::1]/').ok, false);
  assert.equal(isUrlAllowedForWebFetch('file:///etc/passwd').ok, false);
});

test('HTML extraction selects article/main content, resolves links, and classifies login/captcha/content', () => {
  const longBody = 'ActionSight documentation explains how deep modules concentrate complexity behind narrow interfaces. '.repeat(6);
  const html = `<!doctype html><html><head><title>Doc</title></head><body><nav>Menu</nav><main><p>${longBody}</p><a href="/guide">Guide</a></main></body></html>`;
  const readable = extractReadableDocument({ html, url: 'https://example.com/docs/intro', title: 'Doc' });
  assert.match(readable.markdown, /\[Guide\]\(https:\/\/example\.com\/guide\)/);
  assert.doesNotMatch(readable.markdown, /Menu/);

  const okClass = classifyPage(readable, 'https://example.com/docs/intro', 'https://example.com/docs/intro');
  assert.equal(okClass.status, 'success');

  const loginClass = classifyPage(
    { title: 'Sign in', description: '', markdown: 'Please sign in to continue.' },
    'https://example.com/app',
    'https://example.com/login'
  );
  assert.equal(loginClass.status, 'interactive_required');
  assert.equal(loginClass.blockedReason, 'login');

  assert.equal(isNonHtmlMediaUrl('https://example.com/file.pdf').isPdf, true);
  assert.equal(isNonHtmlContentType('image/webp; charset=utf-8').isImage, true);
});

test('WebFetchCache stores entries and evicts oldest files by mtime', () => {
  const dir = makeTempDir('web-cache-test-');
  try {
    assert.equal(resolveMaxCacheSize({ WEB_FETCH_CACHE_SIZE: '25' }), 25);
    const cache = new WebFetchCache({ cacheDir: dir, maxCacheSize: 2 });
    cache.set('https://example.com/1', { markdown: 'one' });
    const firstPath = cache.getFilePath('https://example.com/1');
    const oldTime = new Date(Date.now() - 10000);
    fs.utimesSync(firstPath, oldTime, oldTime);

    cache.set('https://example.com/2', { markdown: 'two' });
    cache.set('https://example.com/3', { markdown: 'three' });

    assert.equal(cache.get('https://example.com/1'), null);
    assert.equal(cache.get('https://example.com/2')?.markdown, 'two');
    assert.equal(cache.get('https://example.com/3')?.markdown, 'three');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('WebAccessManager extracts HTML via hidden BrowserWindow, masks UA, caches result, and enforces max uses', async () => {
  const cacheDir = makeTempDir('web-access-html-');
  let windowCount = 0;
  let capturedUa = '';
  const longArticle = 'Detailed public engineering article content for hidden extraction verification. '.repeat(8);

  try {
    const manager = createWebAccessManager({
      cacheDir,
      maxFetchUses: 2,
      settleDelayMs: 0,
      logger: createNoopLogger(),
      createBrowserWindow: () => {
        windowCount += 1;
        const fake = createFakeBrowserWindow({
          snapshot: {
            url: 'https://example.com/article',
            title: 'Engineering Article',
            description: 'Summary',
            html: `<html><body><article><p>${longArticle}</p></article></body></html>`
          },
          onLoadUrl: (_url, ctrl) => {
            capturedUa = ctrl.userAgent;
          }
        });
        return fake.windowRef;
      }
    });

    const tools = manager.createToolsForRequest({
      providerId: 'openrouter',
      credential: 'or-key',
      model: 'openai/gpt-5',
      onEscalationStart: () => {}
    }) as {
      fetch_web_page: { execute: (args: { url: string }) => Promise<Record<string, unknown>> };
    };

    const first = await tools.fetch_web_page.execute({ url: 'https://example.com/article' });
    assert.equal(first.ok, true);
    assert.equal(first.status, 'success');
    assert.equal(windowCount, 1);
    assert.doesNotMatch(capturedUa, /Electron\//);
    assert.match(capturedUa, /Chrome\/128\.0\.0\.0/);

    const cached = await tools.fetch_web_page.execute({ url: 'https://example.com/article' });
    assert.equal(cached.ok, true);
    assert.equal(cached.fromCache, true);
    assert.equal(windowCount, 1);

    const limited = await tools.fetch_web_page.execute({ url: 'https://example.com/other' });
    assert.equal(limited.ok, false);
    assert.match(String(limited.error), /limit reached/i);
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test('WebAccessManager escalates from hidden pass to interactive pass when login is required', async () => {
  const cacheDir = makeTempDir('web-access-escalate-');
  const escalations: Array<string | undefined> = [];
  const longBody = 'Authenticated dashboard content loaded after user completed verification flow. '.repeat(8);
  let call = 0;
  const interactiveCtrls: FakeWindowController[] = [];

  try {
    const manager = createWebAccessManager({
      cacheDir,
      settleDelayMs: 0,
      logger: createNoopLogger(),
      createBrowserWindow: () => {
        call += 1;
        if (call === 1) {
          return createFakeBrowserWindow({
            snapshot: {
              url: 'https://app.example.com/login',
              title: 'Sign in',
              html: '<html><body><p>Please sign in</p></body></html>'
            }
          }).windowRef;
        }
        const fake = createFakeBrowserWindow({
          snapshot: {
            url: 'https://app.example.com/dashboard',
            title: 'Dashboard',
            html: `<html><body><main><p>${longBody}</p></main></body></html>`,
            forceCapture: false
          },
          onLoadUrl: (_url, ctrl) => {
            setTimeout(() => ctrl.emitWebContents('did-finish-load'), 5);
          }
        });
        interactiveCtrls.push(fake.controller);
        return fake.windowRef;
      }
    });

    const tools = manager.createToolsForRequest({
      providerId: 'openrouter',
      credential: 'or-key',
      model: 'openai/gpt-5',
      onEscalationStart: (reason) => escalations.push(reason)
    }) as {
      fetch_web_page: { execute: (args: { url: string }) => Promise<Record<string, unknown>> };
    };

    const result = await tools.fetch_web_page.execute({ url: 'https://app.example.com/dashboard' });
    assert.equal(result.ok, true);
    assert.equal(result.status, 'success');
    assert.equal(escalations[0], 'login');
    assert.equal(call, 2);
    assert.equal(interactiveCtrls[0]?.isDestroyed, true);
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test('WebAccessManager closes interactive BrowserWindow after manual Capture Page click and allows subsequent captures', async () => {
  const cacheDir = makeTempDir('web-access-manual-capture-');
  const mainFake = createFakeBrowserWindow();
  const createdInteractiveCtrls: FakeWindowController[] = [];

  try {
    const manager = createWebAccessManager({
      cacheDir,
      settleDelayMs: 0,
      logger: createNoopLogger(),
      getMainWindow: () => mainFake.windowRef,
      createBrowserWindow: () => {
        const fake = createFakeBrowserWindow({
          snapshot: {
            url: 'https://app.example.com/short',
            title: 'Short Page',
            html: '<html><body><main><p>Short authenticated content.</p></main></body></html>',
            forceCapture: true
          },
          onLoadUrl: (_url, ctrl) => {
            setTimeout(() => ctrl.emitWebContents('did-finish-load'), 5);
          }
        });
        createdInteractiveCtrls.push(fake.controller);
        return fake.windowRef;
      }
    });

    const firstResult = await manager.captureInteractive('https://app.example.com/short');
    assert.equal(firstResult.status, 'success');
    assert.equal(createdInteractiveCtrls.length, 1);
    assert.equal(createdInteractiveCtrls[0].isDestroyed, true);
    assert.equal(mainFake.controller.isFocused, true);

    const secondResult = await manager.captureInteractive('https://app.example.com/short');
    assert.equal(secondResult.status, 'success');
    assert.equal(createdInteractiveCtrls.length, 2);
    assert.equal(createdInteractiveCtrls[1].isDestroyed, true);
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test('WebAccessManager extracts PDF media resources via AI vision without spawning BrowserWindow', async () => {
  const cacheDir = makeTempDir('web-access-pdf-');
  let browserSpawned = false;

  try {
    const manager = createWebAccessManager({
      cacheDir,
      logger: createNoopLogger(),
      createBrowserWindow: () => {
        browserSpawned = true;
        return createFakeBrowserWindow().windowRef;
      },
      fetchFn: async () =>
        new Response(Buffer.from('%PDF-1.4 sample'), {
          status: 200,
          headers: { 'content-type': 'application/pdf' }
        }),
      generateMediaCompletion: async (params) => {
        assert.equal(params.apiKey, 'or-key');
        assert.deepEqual(params.allowedModels, ['google/*']);
        return { text: '# Extracted PDF Heading' };
      }
    });

    const tools = manager.createToolsForRequest({
      providerId: 'openrouter',
      credential: 'or-key',
      model: 'google/gemini-2.5-flash',
      onEscalationStart: () => {}
    }) as {
      fetch_web_page: { execute: (args: { url: string }) => Promise<Record<string, unknown>> };
    };

    const result = await tools.fetch_web_page.execute({ url: 'https://example.com/spec.pdf' });
    assert.equal(browserSpawned, false);
    assert.equal(result.ok, true);
    assert.equal(result.markdown, '# Extracted PDF Heading');
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test('WebAccessManager fetches and caches YouTube transcripts and parses XML formats', async () => {
  const cacheDir = makeTempDir('web-access-yt-');
  let fetchCount = 0;

  try {
    assert.equal(retrieveYouTubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    const segments = parseYouTubeTranscriptXml('<transcript><text start="1.5" dur="2.0">Hello &amp; welcome</text></transcript>', 'en');
    assert.match(formatTranscriptAsMarkdown('dQw4w9WgXcQ', segments), /\[00:01\] Hello & welcome/);

    const manager = createWebAccessManager({
      cacheDir,
      logger: createNoopLogger(),
      createBrowserWindow: () => createFakeBrowserWindow().windowRef,
      fetchFn: async (input) => {
        fetchCount += 1;
        const url = String(input);
        if (url.includes('youtubei/v1/player')) {
          return new Response(
            JSON.stringify({
              captions: {
                playerCaptionsTracklistRenderer: {
                  captionTracks: [{ languageCode: 'en', baseUrl: 'https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ' }]
                }
              }
            }),
            { status: 200 }
          );
        }
        return new Response('<transcript><text start="0" dur="2">First line</text></transcript>', { status: 200 });
      }
    });

    const tools = manager.createToolsForRequest({
      providerId: 'openrouter',
      credential: 'or-key',
      model: 'openai/gpt-5',
      onEscalationStart: () => {}
    }) as {
      fetch_youtube_transcript: { execute: (args: { urlOrId: string }) => Promise<Record<string, unknown>> };
    };

    const first = await tools.fetch_youtube_transcript.execute({ urlOrId: 'dQw4w9WgXcQ' });
    assert.equal(first.ok, true);
    assert.match(String(first.markdown), /\[00:00\] First line/);
    assert.equal(fetchCount, 2);

    const cached = await tools.fetch_youtube_transcript.execute({ urlOrId: 'https://youtu.be/dQw4w9WgXcQ' });
    assert.equal(cached.ok, true);
    assert.equal(cached.fromCache, true);
    assert.equal(fetchCount, 2);
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test('WebAccessManager search orchestrator resolves evaluation model and augments system messages', () => {
  const manager = createWebAccessManager({
    logger: createNoopLogger(),
    createBrowserWindow: () => createFakeBrowserWindow().windowRef,
    settingsStore: {
      getSetting: () => 'same_model',
      setSetting: () => {}
    }
  });

  const orchestrator = manager.getSearchOrchestrator();
  assert.equal(orchestrator.resolveEvaluationModel({ selectedModel: 'openai/gpt-5' }), 'openai/gpt-5');

  const config = orchestrator.buildToolCallConfig();
  assert.equal(config.toolChoice, 'auto');
  assert.ok(config.tools.prepare_web_search_context);

  const result = {
    toolCalls: [{ toolName: 'prepare_web_search_context' }],
    toolResults: [{ toolName: 'prepare_web_search_context', output: { query: 'ActionSight release notes' } }]
  };
  assert.equal(orchestrator.shouldRunSearchRequest(result), true);
  const query = orchestrator.extractGeneratedQueryFromResult(result);
  assert.match(String(query), /ActionSight release notes/);

  const augmented = orchestrator.buildSearchAugmentedMessages(
    [{ role: 'system', content: 'Base prompt.' }, { role: 'user', content: 'Hi' }],
    query
  );
  assert.deepEqual(augmented[0], { role: 'system', content: 'Base prompt.' });
  assert.deepEqual(augmented[1], { role: 'user', content: 'Hi' });
  assert.equal(augmented[2].role, 'user');
  assert.match(String(augmented[2].content), /^Web search query context: ActionSight release notes/);
});
