const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createWebPageExtractor,
  extractReadableDocument,
  isUrlAllowedForWebFetch,
  TRUNCATION_MARKER
} = require('../web-page-extractor');

test('isUrlAllowedForWebFetch blocks localhost and private network URLs', () => {
  assert.equal(isUrlAllowedForWebFetch('http://localhost/test').ok, false);
  assert.equal(isUrlAllowedForWebFetch('https://127.0.0.1/test').ok, false);
  assert.equal(isUrlAllowedForWebFetch('https://192.168.1.10/test').ok, false);
  assert.equal(isUrlAllowedForWebFetch('file:///tmp/test.html').ok, false);
  assert.equal(isUrlAllowedForWebFetch('javascript:alert(1)').ok, false);
  assert.equal(isUrlAllowedForWebFetch('https://example.com/page').ok, true);
});

test('extractReadableDocument prefers article content and converts it to markdown', () => {
  const result = extractReadableDocument({
    url: 'https://example.com/post',
    title: 'Example Post',
    description: 'A concise summary',
    html: `
      <html>
        <body>
          <nav><a href="/home">Home</a></nav>
          <article>
            <h1>Hello World</h1>
            <p>This is an <a href="/docs">important link</a> for readers.</p>
            <ul><li>First</li><li>Second</li></ul>
          </article>
          <footer>Footer text</footer>
        </body>
      </html>
    `
  });

  assert.equal(result.title, 'Example Post');
  assert.equal(result.description, 'A concise summary');
  assert.match(result.markdown, /# Hello World/);
  assert.match(result.markdown, /\[important link\]\(https:\/\/example\.com\/docs\)/);
  assert.match(result.markdown, /- First/);
  assert.equal(result.markdown.includes('Footer text'), false);
});

test('extractReadableDocument falls back to body content when no article or main exists', () => {
  const result = extractReadableDocument({
    url: 'https://example.com/fallback',
    html: `
      <html>
        <body>
          <div>Lead paragraph for fallback extraction.</div>
          <p>Secondary paragraph with enough content to keep.</p>
        </body>
      </html>
    `
  });

  assert.match(result.markdown, /Lead paragraph for fallback extraction/);
  assert.match(result.markdown, /Secondary paragraph/);
});

test('extractReadableDocument truncates oversized markdown output', () => {
  const repeated = 'content '.repeat(10000);
  const result = extractReadableDocument({
    url: 'https://example.com/long',
    html: `<html><body><article><p>${repeated}</p></article></body></html>`
  }, {
    maxMarkdownChars: 300
  });

  assert.equal(result.truncated, true);
  assert.equal(result.markdown.endsWith(TRUNCATION_MARKER), true);
  assert.ok(result.markdown.length <= 300);
});

test('createWebPageExtractor destroys the hidden window after a successful extraction', async () => {
  let destroyed = false;
  const browserWindowStub = class BrowserWindowStub {
    constructor() {
      this.webContents = {
        setWindowOpenHandler() {},
        executeJavaScript: async () => ({
          html: '<html><body><article><h1>Rendered</h1><p>Loaded content.</p></article></body></html>',
          url: 'https://example.com/rendered',
          title: 'Rendered Page',
          description: 'Rendered description'
        })
      };
    }

    async loadURL() {}

    isDestroyed() {
      return destroyed;
    }

    destroy() {
      destroyed = true;
    }
  };

  const extractor = createWebPageExtractor({
    BrowserWindow: browserWindowStub,
    settleDelayMs: 0
  });

  const result = await extractor.extractPage('https://example.com/rendered');
  assert.equal(destroyed, true);
  assert.equal(result.finalUrl, 'https://example.com/rendered');
  assert.match(result.markdown, /# Rendered/);
});

test('createWebPageExtractor destroys the hidden window when the page load times out', async () => {
  let destroyed = false;
  const browserWindowStub = class BrowserWindowStub {
    constructor() {
      this.webContents = {
        setWindowOpenHandler() {},
        executeJavaScript: async () => ({})
      };
    }

    async loadURL() {
      await new Promise(() => {});
    }

    isDestroyed() {
      return destroyed;
    }

    destroy() {
      destroyed = true;
    }
  };

  const extractor = createWebPageExtractor({
    BrowserWindow: browserWindowStub,
    timeoutMs: 20,
    settleDelayMs: 0
  });

  await assert.rejects(
    () => extractor.extractPage('https://example.com/hangs'),
    /timed out/i
  );
  assert.equal(destroyed, true);
});
