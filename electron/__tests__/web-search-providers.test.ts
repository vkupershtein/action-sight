import assert from 'node:assert/strict';
import test from 'node:test';
import type { SecretStorageAdapter, SettingsStoreAdapter } from '../openrouter-manager';
import {
  createBraveSearchProvider,
  createDuckDuckGoSearchProvider,
  createExaSearchProvider,
  createSearxngSearchProvider,
  createTavilySearchProvider,
  createWebSearchProviderManager,
  decodeHtmlEntities,
  extractDuckDuckGoTargetUrl,
  parseDuckDuckGoHtml,
  truncateSnippet
} from '../web-search-providers';

/**
 * Create an in-memory SettingsStoreAdapter for unit tests.
 * @returns In-memory settings store.
 */
function createMemorySettingsStore(): SettingsStoreAdapter {
  const data = new Map<string, string>();
  return {
    getSetting(key: string): string | null {
      return data.get(key) ?? null;
    },
    setSetting(key: string, value: string): void {
      data.set(key, value);
    }
  };
}

/**
 * Create a fake SecretStorageAdapter that base64-encodes strings with a prefix.
 * @param available Whether encryption is available.
 * @returns Fake SecretStorageAdapter.
 */
function createFakeSecretStorage(available = true): SecretStorageAdapter {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plainText: string) => Buffer.from(`enc:${plainText}`, 'utf8'),
    decryptString: (encrypted: Buffer) => {
      const str = encrypted.toString('utf8');
      if (!str.startsWith('enc:')) {
        throw new Error('Corrupt ciphertext');
      }
      return str.slice(4);
    }
  };
}

test('decodeHtmlEntities and extractDuckDuckGoTargetUrl normalize redirect links', () => {
  assert.equal(decodeHtmlEntities('Tom &amp; Jerry &#39;2026&#x27;'), "Tom & Jerry '2026'");
  assert.equal(
    extractDuckDuckGoTargetUrl('//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdocs%3Fa%3D1&rut=abc'),
    'https://example.com/docs?a=1'
  );
  assert.equal(extractDuckDuckGoTargetUrl('javascript:alert(1)'), null);
});

test('parseDuckDuckGoHtml extracts normalized results and caps snippets and count', () => {
  const longSnippet = 'A'.repeat(450);
  const html = `
    <div class="result">
      <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fone">First &amp; Best</a>
      <a class="result__snippet">${longSnippet}</a>
    </div>
    <div class="result">
      <a class="result__a" href="https://example.org/two">Second Result</a>
      <div class="result__snippet">Short   spaced\n  snippet.</div>
    </div>
    <div class="result">
      <a class="result__a" href="https://example.net/three">Third Result</a>
      <div class="result__snippet">Should be excluded by maxResults=2</div>
    </div>
  `;

  const results = parseDuckDuckGoHtml(html, 2);
  assert.equal(results.length, 2);
  assert.equal(results[0].title, 'First & Best');
  assert.equal(results[0].url, 'https://example.com/one');
  assert.equal(results[0].snippet.length, 400);
  assert.ok(results[0].snippet.endsWith('...'));
  assert.equal(results[1].title, 'Second Result');
  assert.equal(results[1].snippet, 'Short spaced snippet.');
});

test('DuckDuckGo adapter handles rate limits and bot challenges cleanly', async () => {
  const rateLimited = createDuckDuckGoSearchProvider((async () => new Response('rate limit', { status: 202 })) as typeof fetch);
  await assert.rejects(() => rateLimited.search('test'), /rate-limited/i);

  const challenged = createDuckDuckGoSearchProvider((async () => new Response('<div class="anomaly-modal">Verify</div>', { status: 200 })) as typeof fetch);
  await assert.rejects(() => challenged.search('test'), /anti-bot challenge/i);
});

test('Tavily, Brave, Exa, and SearXNG adapters normalize request and response payloads', async () => {
  const tavilyFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    assert.equal(String(url), 'https://api.tavily.com/search');
    const body = JSON.parse(String(init?.body)) as { api_key: string; query: string; max_results: number };
    assert.equal(body.api_key, 'tvly-key');
    assert.equal(body.query, 'ai news');
    assert.equal(body.max_results, 3);
    return new Response(JSON.stringify({
      results: [{ title: 'Tavily Hit', url: 'https://tavily.com/a', content: 'Summary', published_date: '2026-12-20' }]
    }), { status: 200 });
  }) as typeof fetch;

  const tavilyResults = await createTavilySearchProvider('tvly-key', tavilyFetch).search('ai news', { maxResults: 3 });
  assert.deepEqual(tavilyResults, [{
    title: 'Tavily Hit',
    url: 'https://tavily.com/a',
    snippet: 'Summary',
    publishedDate: '2026-12-20'
  }]);

  const braveFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const parsed = new URL(String(url));
    assert.equal(parsed.origin + parsed.pathname, 'https://api.search.brave.com/res/v1/web/search');
    assert.equal(parsed.searchParams.get('q'), 'rust');
    assert.equal(parsed.searchParams.get('count'), '8');
    assert.equal((init?.headers as Record<string, string>)['X-Subscription-Token'], 'brave-key');
    return new Response(JSON.stringify({
      web: {
        results: [{ title: 'Rust Lang', url: 'https://rust-lang.org', description: 'Systems language', page_age: '2026-01-01' }]
      }
    }), { status: 200 });
  }) as typeof fetch;

  const braveResults = await createBraveSearchProvider('brave-key', braveFetch).search('rust', { maxResults: 99 });
  assert.deepEqual(braveResults, [{
    title: 'Rust Lang',
    url: 'https://rust-lang.org/',
    snippet: 'Systems language',
    publishedDate: '2026-01-01'
  }]);

  const exaFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    assert.equal(String(url), 'https://api.exa.ai/search');
    assert.equal((init?.headers as Record<string, string>)['x-api-key'], 'exa-key');
    return new Response(JSON.stringify({
      results: [{ title: 'Exa Doc', url: 'https://exa.ai/doc', text: 'Excerpt text', publishedDate: '2026-11-11' }]
    }), { status: 200 });
  }) as typeof fetch;

  const exaResults = await createExaSearchProvider('exa-key', exaFetch).search('exa');
  assert.deepEqual(exaResults, [{
    title: 'Exa Doc',
    url: 'https://exa.ai/doc',
    snippet: 'Excerpt text',
    publishedDate: '2026-11-11'
  }]);

  const searxngFetch = (async (url: string | URL | Request) => {
    const parsed = new URL(String(url));
    assert.equal(parsed.toString(), 'http://localhost:8080/search?q=ollama&format=json');
    return new Response(JSON.stringify({
      results: [{ title: 'Ollama Local', url: 'https://ollama.com', content: 'Run local LLMs' }]
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }) as typeof fetch;

  const searxngResults = await createSearxngSearchProvider('http://localhost:8080/', searxngFetch).search('ollama');
  assert.deepEqual(searxngResults, [{
    title: 'Ollama Local',
    url: 'https://ollama.com/',
    snippet: 'Run local LLMs'
  }]);

  const searxngForbidden = createSearxngSearchProvider(
    'http://192.168.1.50:8080',
    (async () => new Response('Forbidden', { status: 403 })) as typeof fetch
  );
  await assert.rejects(() => searxngForbidden.search('ollama'), /format=json/i);
});

test('WebSearchProviderManager encrypts keys, preserves config on disable, and resolves priority', async () => {
  const settingsStore = createMemorySettingsStore();
  const secretStorage = createFakeSecretStorage(true);
  const manager = createWebSearchProviderManager({
    settingsStore,
    secretStorage,
    fetchFn: (async () => new Response(JSON.stringify({
      results: [{ title: 'Tavily Result', url: 'https://example.com/t', content: 'Hello' }]
    }), { status: 200 })) as typeof fetch,
    maxSearchUses: 2
  });

  assert.equal(manager.getStatus().activeMode, 'default');
  assert.equal(manager.resolveExecutionStrategy(true).strategy, 'native');
  const localFallback = manager.resolveExecutionStrategy(false);
  assert.equal(localFallback.strategy, 'tool');
  if (localFallback.strategy === 'tool') {
    assert.equal(localFallback.providerId, 'duckduckgo');
  }

  manager.saveProviderConfig('tavily', { apiKey: 'tvly-secret' });
  manager.setActiveMode('tavily');
  const customOverride = manager.resolveExecutionStrategy(true);
  assert.equal(customOverride.strategy, 'tool');
  if (customOverride.strategy === 'tool') {
    assert.equal(customOverride.providerId, 'tavily');
  }

  manager.setActiveMode('default');
  assert.equal(manager.getStatus().providers.tavily.hasKey, true);
  assert.equal(manager.resolveExecutionStrategy(true).strategy, 'native');

  manager.setActiveMode('disabled');
  assert.equal(manager.resolveExecutionStrategy(false).strategy, 'disabled');

  manager.setActiveMode('tavily');
  const resolution = manager.resolveToolsForRequest({ hasNativeWebSearch: true });
  assert.equal(resolution.strategy, 'tool');
  const webSearchTool = resolution.tools?.web_search as {
    execute: (input: { query: string; maxResults?: number }) => Promise<{ ok: boolean; results: unknown[]; error?: string }>;
  };
  assert.ok(webSearchTool);

  const firstCall = await webSearchTool.execute({ query: 'one' });
  assert.equal(firstCall.ok, true);
  assert.equal(firstCall.results.length, 1);

  const secondCall = await webSearchTool.execute({ query: 'two' });
  assert.equal(secondCall.ok, true);

  const thirdCall = await webSearchTool.execute({ query: 'three' });
  assert.equal(thirdCall.ok, false);
  assert.match(thirdCall.error || '', /Maximum web search limit/i);

  manager.clearProviderConfig('tavily');
  assert.equal(manager.getStatus().providers.tavily.hasKey, false);
  assert.equal(manager.getStatus().activeMode, 'default');
  assert.equal(truncateSnippet('   hello   world   ', 10), 'hello w...');
});
