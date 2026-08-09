const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebFetchCache, resolveMaxCacheSize } = require('../web-fetch-cache');

/**
 * Creates a unique temporary directory for testing.
 * @returns {string}
 */
function createTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pc-cache-test-'));
}

test('WebFetchCache: save and retrieve cached page result', () => {
  const tempDir = createTempDir();
  try {
    const cache = new WebFetchCache({ cacheDir: tempDir, maxCacheSize: 5 });
    const testUrl = 'https://example.com/page1';
    const pageData = {
      status: 'success',
      url: testUrl,
      finalUrl: testUrl,
      title: 'Test Page 1',
      markdown: '# Hello World\n\nThis is cached content.'
    };

    assert.equal(cache.get(testUrl), null);
    const setSuccess = cache.set(testUrl, pageData);
    assert.equal(setSuccess, true);

    const cached = cache.get(testUrl);
    assert.notEqual(cached, null);
    assert.equal(cached.url, testUrl);
    assert.equal(cached.title, 'Test Page 1');
    assert.equal(cached.markdown, '# Hello World\n\nThis is cached content.');
    assert.ok(cached.cachedAt);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('WebFetchCache: LRU eviction removes oldest entries when maxCacheSize exceeded', () => {
  const tempDir = createTempDir();
  try {
    const cache = new WebFetchCache({ cacheDir: tempDir, maxCacheSize: 3 });

    // Store 3 items with small delay to ensure distinct mtimes
    const urls = [
      'https://example.com/item1',
      'https://example.com/item2',
      'https://example.com/item3'
    ];

    for (let i = 0; i < urls.length; i++) {
      cache.set(urls[i], { title: `Item ${i + 1}`, markdown: `Content ${i + 1}` });
      // Manipulate file mtime manually to guarantee deterministic ordering
      const filePath = cache.getFilePath(urls[i]);
      const time = new Date(Date.now() - (1000 * (3 - i)));
      fs.utimesSync(filePath, time, time);
    }

    // All 3 items should be present
    assert.notEqual(cache.get(urls[0]), null);
    assert.notEqual(cache.get(urls[1]), null);
    assert.notEqual(cache.get(urls[2]), null);

    // Add 4th item (exceeds maxCacheSize of 3)
    const url4 = 'https://example.com/item4';
    cache.set(url4, { title: 'Item 4', markdown: 'Content 4' });

    // Item 1 (oldest) should be evicted
    assert.equal(cache.get(urls[0]), null);
    assert.notEqual(cache.get(urls[1]), null);
    assert.notEqual(cache.get(urls[2]), null);
    assert.notEqual(cache.get(url4), null);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('WebFetchCache: get() updates access time (mtime) preventing LRU eviction', () => {
  const tempDir = createTempDir();
  try {
    const cache = new WebFetchCache({ cacheDir: tempDir, maxCacheSize: 2 });

    const url1 = 'https://example.com/alpha';
    const url2 = 'https://example.com/beta';
    const url3 = 'https://example.com/gamma';

    cache.set(url1, { title: 'Alpha', markdown: 'A' });
    const path1 = cache.getFilePath(url1);
    fs.utimesSync(path1, new Date(Date.now() - 5000), new Date(Date.now() - 5000));

    cache.set(url2, { title: 'Beta', markdown: 'B' });
    const path2 = cache.getFilePath(url2);
    fs.utimesSync(path2, new Date(Date.now() - 3000), new Date(Date.now() - 3000));

    // Access url1 to refresh its mtime to now
    cache.get(url1);

    // Now insert url3; url2 should be evicted (as its mtime is oldest)
    cache.set(url3, { title: 'Gamma', markdown: 'G' });

    assert.notEqual(cache.get(url1), null);
    assert.equal(cache.get(url2), null);
    assert.notEqual(cache.get(url3), null);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('WebFetchCache: resolves WEB_FETCH_CACHE_SIZE environment variable', () => {
  const origEnv = process.env.WEB_FETCH_CACHE_SIZE;
  try {
    process.env.WEB_FETCH_CACHE_SIZE = '15';
    assert.equal(resolveMaxCacheSize(), 15);

    delete process.env.WEB_FETCH_CACHE_SIZE;
    process.env.PROMPTCATCHER_WEB_FETCH_CACHE_SIZE = '25';
    assert.equal(resolveMaxCacheSize(), 25);

    delete process.env.PROMPTCATCHER_WEB_FETCH_CACHE_SIZE;
    assert.equal(resolveMaxCacheSize(), 50);
  } finally {
    if (origEnv !== undefined) {
      process.env.WEB_FETCH_CACHE_SIZE = origEnv;
    } else {
      delete process.env.WEB_FETCH_CACHE_SIZE;
      delete process.env.PROMPTCATCHER_WEB_FETCH_CACHE_SIZE;
    }
  }
});

test('WebFetchCache: maxCacheSize <= 0 disables caching', () => {
  const tempDir = createTempDir();
  try {
    const cache = new WebFetchCache({ cacheDir: tempDir, maxCacheSize: 0 });
    const url = 'https://example.com/disabled';

    assert.equal(cache.set(url, { markdown: 'test' }), false);
    assert.equal(cache.get(url), null);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('WebFetchCache: handles corrupted cache files gracefully', () => {
  const tempDir = createTempDir();
  try {
    const cache = new WebFetchCache({ cacheDir: tempDir, maxCacheSize: 5 });
    const url = 'https://example.com/corrupt';

    cache.ensureCacheDir();
    const filePath = cache.getFilePath(url);
    fs.writeFileSync(filePath, '{ invalid json payload ...', 'utf8');

    assert.equal(cache.get(url), null);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
