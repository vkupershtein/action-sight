const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createWebPageExtractor,
  extractReadableDocument,
  isUrlAllowedForWebFetch,
  classifyPage,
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

test('classifyPage classifies documents correctly', () => {
  // 1. Success case
  const docSuccess = {
    title: 'A Great Page About Coding',
    description: 'We discuss programming languages and frameworks.',
    markdown: 'This is a long and detailed body content. '.repeat(20)
  };
  const resSuccess = classifyPage(docSuccess, 'https://example.com', 'https://example.com');
  assert.equal(resSuccess.status, 'success');
  assert.equal(resSuccess.blockedReason, null);
  assert.ok(resSuccess.contentScore > 50);

  // 2. Captcha case
  const docCaptcha = {
    title: 'Security Check',
    description: 'Verify you are human',
    markdown: 'Please solve the captcha below to proceed.'
  };
  const resCaptcha = classifyPage(docCaptcha, 'https://example.com', 'https://example.com');
  assert.equal(resCaptcha.status, 'interactive_required');
  assert.equal(resCaptcha.blockedReason, 'captcha');

  // 3. Login case
  const docLogin = {
    title: 'Sign In to Your Account',
    description: 'Enter your credentials.',
    markdown: 'Log in using your username and password.'
  };
  const resLogin = classifyPage(docLogin, 'https://example.com', 'https://example.com');
  assert.equal(resLogin.status, 'interactive_required');
  assert.equal(resLogin.blockedReason, 'login');

  // 4. Consent case
  const docConsent = {
    title: 'Welcome to Our Website',
    description: 'We value your privacy.',
    markdown: 'We use cookies. Accept cookies to continue.'
  };
  const resConsent = classifyPage(docConsent, 'https://example.com', 'https://example.com');
  assert.equal(resConsent.status, 'interactive_required');
  assert.equal(resConsent.blockedReason, 'consent');

  // 5. Low content case
  const docLow = {
    title: 'Minimal Page',
    description: 'Not much here.',
    markdown: 'Short text.'
  };
  const resLow = classifyPage(docLow, 'https://example.com', 'https://example.com');
  assert.equal(resLow.status, 'interactive_required');
  assert.equal(resLow.blockedReason, 'low_content');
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

test('createWebPageExtractor extracts page successfully and classifies it as success', async () => {
  let destroyed = false;
  const browserWindowStub = class BrowserWindowStub {
    constructor() {
      browserWindowStub.lastInstance = this;
      this.webContents = {
        setWindowOpenHandler() {},
        executeJavaScript: async () => ({
          html: '<html><body><article><h1>Rendered Title</h1><p>' + 'long body content '.repeat(50) + '</p></article></body></html>',
          url: 'https://example.com/rendered',
          title: 'Rendered Page',
          description: 'Rendered description'
        }),
        on() {}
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
  assert.equal(result.status, 'success');
  assert.equal(result.blockedReason, null);
  assert.equal(result.finalUrl, 'https://example.com/rendered');
  assert.equal(browserWindowStub.lastInstance.webContents.__promptCatcherAllowInternalNavigation, true);
  assert.match(result.markdown, /# Rendered Title/);
});

test('createWebPageExtractor returns failed on invalid URL', async () => {
  const extractor = createWebPageExtractor({
    settleDelayMs: 0
  });

  const result = await extractor.extractPage('http://localhost/not-allowed');
  assert.equal(result.status, 'failed');
  assert.equal(result.blockedReason, 'navigation_error');
  assert.match(result.error, /localhost/i);
});

test('createWebPageExtractor returns failed when page load times out', async () => {
  let destroyed = false;
  const browserWindowStub = class BrowserWindowStub {
    constructor() {
      this.webContents = {
        setWindowOpenHandler() {},
        executeJavaScript: async () => ({}),
        on() {}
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

  const result = await extractor.extractPage('https://example.com/hangs');
  assert.equal(result.status, 'failed');
  assert.equal(result.blockedReason, 'timeout');
  assert.equal(destroyed, true);
});

test('createWebPageExtractor re-blocks redirected URLs that violate safety rules', async () => {
  let destroyed = false;
  let redirectCallback = null;

  const browserWindowStub = class BrowserWindowStub {
    constructor() {
      this.webContents = {
        setWindowOpenHandler() {},
        executeJavaScript: async () => ({}),
        on(event, callback) {
          if (event === 'will-redirect') {
            redirectCallback = callback;
          }
        }
      };
    }

    async loadURL() {
      // Simulate redirect to blocked URL
      if (redirectCallback) {
        const preventDefault = () => {};
        redirectCallback({ preventDefault }, 'http://localhost/hack');
      }
      return Promise.resolve();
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
    timeoutMs: 50,
    settleDelayMs: 0
  });

  const result = await extractor.extractPage('https://example.com/redirect-to-localhost');
  assert.equal(result.status, 'failed');
  assert.equal(result.blockedReason, 'navigation_error');
  assert.equal(destroyed, true);
});

test('classifyPage relaxes checks when options.isInteractive is true', () => {
  const docConsent = {
    title: 'Welcome to Our Website',
    description: 'We value your privacy.',
    markdown: 'We use cookies. Accept cookies and cookie policy to continue. ' + 'Generic filler content to reach minimum length requirement for classification check. '.repeat(5)
  };
  const resConsentBefore = classifyPage(docConsent, 'https://example.com', 'https://example.com');
  assert.equal(resConsentBefore.status, 'interactive_required');

  const resConsentAfter = classifyPage(docConsent, 'https://example.com', 'https://example.com', { isInteractive: true });
  assert.equal(resConsentAfter.status, 'success');

  const docLow = {
    title: 'Minimal Page',
    description: 'Not much here.',
    markdown: 'Short text. '.repeat(20)
  };
  const resLowBefore = classifyPage(docLow, 'https://example.com', 'https://example.com');
  assert.equal(resLowBefore.status, 'interactive_required');

  const resLowAfter = classifyPage(docLow, 'https://example.com', 'https://example.com', { isInteractive: true });
  assert.equal(resLowAfter.status, 'interactive_required');
});
