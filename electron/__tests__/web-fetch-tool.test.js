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

  const result = await tools.fetch_web_page.execute({ url: 'https://example.com/captcha' });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'failed');
  assert.equal(result.blockedReason, 'cancelled');
  assert.equal(result.error, 'User closed the window.');
});
