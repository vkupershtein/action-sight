const test = require('node:test');
const assert = require('node:assert/strict');
const { createWebFetchTools } = require('../web-fetch-tool');

test('webFetchTool: hidden success never opens interactive browser', async () => {
  let interactiveCaptured = false;
  const mockExtractor = {
    extractPage: async (url) => {
      return {
        status: 'success',
        blockedReason: null,
        url,
        finalUrl: url,
        title: 'Title',
        description: 'Desc',
        markdown: 'A good page with lots of interesting text about things.'.repeat(10),
        truncated: false,
        contentScore: 90,
        error: null
      };
    }
  };

  const mockInteractiveManager = {
    capture: async () => {
      interactiveCaptured = true;
      return {};
    }
  };

  const tools = createWebFetchTools({
    extractor: mockExtractor,
    interactiveCaptureManager: mockInteractiveManager,
    maxUses: 1
  });

  const result = await tools.fetch_web_page.execute({ url: 'https://example.com/success' });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'success');
  assert.equal(interactiveCaptured, false);
});

test('webFetchTool: hidden interactive_required auto-opens browser and resolves successfully', async () => {
  let interactiveCaptured = false;
  const mockExtractor = {
    extractPage: async (url) => {
      return {
        status: 'interactive_required',
        blockedReason: 'captcha',
        url,
        finalUrl: url,
        title: 'Security',
        description: '',
        markdown: 'Verify you are human',
        truncated: false,
        contentScore: 10,
        error: null
      };
    }
  };

  const mockInteractiveManager = {
    capture: async (url) => {
      interactiveCaptured = true;
      return {
        status: 'success',
        blockedReason: null,
        url,
        finalUrl: url,
        title: 'Resolved Page',
        description: '',
        markdown: 'Here is the real webpage content after captcha bypass.'.repeat(10),
        truncated: false,
        contentScore: 85,
        error: null
      };
    }
  };

  let escalationReason = null;
  const tools = createWebFetchTools({
    extractor: mockExtractor,
    interactiveCaptureManager: mockInteractiveManager,
    onEscalationStart: (reason) => {
      escalationReason = reason;
    },
    maxUses: 1
  });

  const result = await tools.fetch_web_page.execute({ url: 'https://example.com/captcha' });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'success');
  assert.equal(interactiveCaptured, true);
  assert.equal(escalationReason, 'captcha');
});

test('webFetchTool: cancelled interactive flow returns structured tool error', async () => {
  const mockExtractor = {
    extractPage: async (url) => {
      return {
        status: 'interactive_required',
        blockedReason: 'captcha',
        url,
        finalUrl: url,
        title: 'Security',
        description: '',
        markdown: 'Verify you are human',
        truncated: false,
        contentScore: 10,
        error: null
      };
    }
  };

  const mockInteractiveManager = {
    capture: async (url) => {
      throw {
        status: 'failed',
        blockedReason: 'cancelled',
        url,
        finalUrl: null,
        title: '',
        description: '',
        markdown: '',
        truncated: false,
        contentScore: 0,
        error: 'User closed the window.'
      };
    }
  };

  const tools = createWebFetchTools({
    extractor: mockExtractor,
    interactiveCaptureManager: mockInteractiveManager,
    maxUses: 1
  });

  const result = await tools.fetch_web_page.execute({ url: 'https://example.com/captcha-cancel' });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'failed');
  assert.equal(result.blockedReason, 'cancelled');
  assert.equal(result.error, 'User closed the window.');
});

test('webFetchTool: subsequent request for same URL hits disk cache', async () => {
  let extractCount = 0;
  const mockExtractor = {
    extractPage: async (url) => {
      extractCount += 1;
      return {
        status: 'success',
        blockedReason: null,
        url,
        finalUrl: url,
        title: 'Title',
        description: 'Desc',
        markdown: 'Sample page markdown.',
        truncated: false,
        contentScore: 90,
        error: null
      };
    }
  };

  const fs = require('fs');
  const path = require('path');
  const os = require('os');
  const { WebFetchCache } = require('../web-fetch-cache');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-cache-tool-test-'));

  try {
    const cache = new WebFetchCache({ cacheDir: tempDir, maxCacheSize: 5 });
    const tools = createWebFetchTools({
      extractor: mockExtractor,
      cache,
      maxUses: 5
    });

    const targetUrl = 'https://example.com/cached-page';

    // First call: cache miss, extracts page
    const res1 = await tools.fetch_web_page.execute({ url: targetUrl });
    assert.equal(res1.ok, true);
    assert.equal(res1.fromCache, undefined);
    assert.equal(extractCount, 1);

    // Second call: cache hit, reads from disk without re-extracting
    const res2 = await tools.fetch_web_page.execute({ url: targetUrl });
    assert.equal(res2.ok, true);
    assert.equal(res2.fromCache, true);
    assert.equal(res2.markdown, 'Sample page markdown.');
    assert.equal(extractCount, 1);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

