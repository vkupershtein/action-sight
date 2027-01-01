import assert from 'node:assert/strict';
import test from 'node:test';
import { ToolApprovalGate } from '../tool-runtime';
import {
  AiExecutionEngine,
  appendUnlinkedSources,
  buildPromptFallbackTitle,
  createAiExecutionEngine,
  sanitizeGeneratedTitle,
  shouldRetrySameCandidate,
  type AiExecutionEngineDeps,
  type SearchOrchestratorAdapter
} from '../ai-execution';
import {
  createChatGptProviderAdapter,
  createDirectByokProviderAdapter,
  createOpenAiCompatibleProviderAdapter,
  createOpenRouterProviderAdapter,
  type ProviderAdapter,
  type ProviderGenerateParams,
  type ProviderStreamParams,
  type ProviderStreamResult
} from '../ai-provider-adapters';

/**
 * Create a minimal AiExecutionEngine with injectable OpenRouter and ChatGPT handlers for testing.
 * @param overrides Optional adapter and routing overrides.
 * @returns Configured AiExecutionEngine.
 */
function createTestEngine(overrides: {
  openRouterApiKey?: string | null;
  openRouterTitleModel?: string | null;
  chatGptToken?: () => Promise<string | null>;
  onOpenRouterStream?: (params: ProviderStreamParams) => Promise<ProviderStreamResult>;
  onChatGptStream?: (params: ProviderStreamParams) => Promise<ProviderStreamResult>;
  onOpenRouterGenerate?: (params: ProviderGenerateParams) => Promise<{ text?: string }>;
  onChatGptGenerate?: (params: ProviderGenerateParams) => Promise<{ text?: string }>;
  providerOverrides?: Record<string, string>;
  globalDefaults?: Record<string, string>;
  webSearchOrchestrator?: SearchOrchestratorAdapter | null;
  createWebFetchTools?: AiExecutionEngineDeps['createWebFetchTools'];
} = {}): AiExecutionEngine {
  const providers: ProviderAdapter[] = [
    createOpenRouterProviderAdapter({
      getApiKey: () => overrides.openRouterApiKey ?? 'or-test-key',
      getTitleModel: () => overrides.openRouterTitleModel ?? null,
      streamChatCompletion:
        overrides.onOpenRouterStream ?? (async () => ({ text: 'openrouter ok', model: 'openrouter/auto' })),
      generateChatCompletion:
        overrides.onOpenRouterGenerate ?? (async () => ({ text: 'OpenRouter Title' }))
    }),
    createChatGptProviderAdapter({
      getAccessToken: overrides.chatGptToken ?? (async () => 'cg-test-token'),
      streamChatCompletion:
        overrides.onChatGptStream ?? (async () => ({ text: 'chatgpt ok', model: 'chatgpt:gpt-5' })),
      generateChatCompletion:
        overrides.onChatGptGenerate ?? (async () => ({ text: 'ChatGPT Title' }))
    })
  ];

  return createAiExecutionEngine({
    providers,
    routing: {
      normalizeLegacyModelId: (modelId) => modelId,
      normalizeProvider: (raw) => (raw ? raw.trim().toLowerCase() : null),
      getProviderOverrides: () => overrides.providerOverrides ?? {},
      getGlobalDefaultModel: (providerKey) => overrides.globalDefaults?.[providerKey] ?? null
    },
    webSearchOrchestrator: overrides.webSearchOrchestrator ?? null,
    createWebFetchTools: overrides.createWebFetchTools ?? null,
    delay: async () => undefined
  });
}

test('resolveRoute routes ChatGPT directly and isolates it from OpenRouter fallback', () => {
  const engine = createTestEngine({
    providerOverrides: { free: 'custom/free' },
    globalDefaults: { openai: 'openai/gpt-5' }
  });

  const route = engine.resolveRoute('chatgpt:gpt-5');
  assert.equal(route.providerId, 'chatgpt');
  assert.equal(route.model, 'chatgpt:gpt-5');
  assert.deepEqual(route.localFallbackCandidates, ['chatgpt:gpt-5']);
  assert.equal(route.fallbackModels, null);
});

test('resolveRoute applies user override, global default, and router fallback for OpenRouter', () => {
  const withOverride = createTestEngine({
    providerOverrides: { free: 'google/gemini-free', anthropic: 'anthropic/claude-custom' }
  });
  assert.equal(withOverride.resolveRoute('openrouter/free').model, 'google/gemini-free');
  assert.equal(withOverride.resolveRoute('provider:anthropic').model, 'anthropic/claude-custom');

  const withGlobalDefault = createTestEngine({
    globalDefaults: { free: 'meta/llama-free', anthropic: 'anthropic/claude-3.7' }
  });
  const freeRoute = withGlobalDefault.resolveRoute('openrouter/free');
  assert.equal(freeRoute.model, 'meta/llama-free');
  assert.deepEqual(freeRoute.localFallbackCandidates, ['openrouter/free']);

  const providerRoute = withGlobalDefault.resolveRoute('provider:anthropic');
  assert.equal(providerRoute.model, 'anthropic/claude-3.7');
  assert.deepEqual(providerRoute.allowedModels, ['anthropic/*']);
  assert.equal(providerRoute.costQualityTradeoff, 9);

  const fallbackOnly = createTestEngine();
  assert.equal(fallbackOnly.resolveRoute('openrouter/free').model, 'openrouter/free');
  assert.equal(fallbackOnly.resolveRoute('provider:anthropic').model, 'openrouter/auto');
});

test('execute enforces provider-specific missing credential messages and never fails over ChatGPT', async () => {
  const missingChatGpt = createTestEngine({
    chatGptToken: async () => null
  });
  const cgOutcome = await missingChatGpt.execute({
    model: 'chatgpt:gpt-5',
    promptText: 'Hello'
  });
  assert.equal(cgOutcome.status, 'error');
  assert.equal(cgOutcome.error, 'ChatGPT account is not connected.');

  const attemptedModels: string[] = [];
  const isolatedChatGpt = createTestEngine({
    onChatGptStream: async (params) => {
      attemptedModels.push(params.model);
      throw new Error('ChatGPT upstream error');
    }
  });
  const failOutcome = await isolatedChatGpt.execute({
    model: 'chatgpt:gpt-5',
    modelCandidates: ['chatgpt:gpt-5', 'openrouter/auto'],
    promptText: 'Hello'
  });
  assert.equal(failOutcome.status, 'error');
  assert.deepEqual(attemptedModels, ['chatgpt:gpt-5']);
});

test('execute runs OpenRouter two-pass search planning and clears provisional text before pass 2', async () => {
  const calls: ProviderStreamParams[] = [];
  const deltas: string[] = [];
  const statuses: string[] = [];

  const searchOrchestrator: SearchOrchestratorAdapter = {
    resolveEvaluationModel: ({ selectedModel }) => selectedModel,
    buildToolCallConfig: () => ({
      tools: { prepare_web_search_context: { description: 'plan' } },
      toolChoice: 'auto'
    }),
    shouldRunSearchRequest: (result) => Boolean(result.toolCalls && result.toolCalls.length > 0),
    extractGeneratedQueryFromResult: () => 'latest electron release',
    buildSearchAugmentedMessages: (messages) => [...messages, { role: 'system', content: 'search augmented' }]
  };

  const engine = createTestEngine({
    webSearchOrchestrator: searchOrchestrator,
    onOpenRouterStream: async (params) => {
      calls.push(params);
      if (calls.length === 1) {
        params.onEvent({ type: 'tool-call', toolName: 'prepare_web_search_context' });
        params.onDelta({ fullText: 'Let me check...' });
        return {
          text: 'Let me check...',
          toolCalls: [{ toolName: 'prepare_web_search_context' }],
          responseMessages: [{ role: 'assistant', content: 'plan' }]
        };
      }
      params.onDelta({ fullText: 'Final searched answer', model: 'openai/gpt-4o' });
      return { text: 'Final searched answer', model: 'openai/gpt-4o' };
    }
  });

  const outcome = await engine.execute(
    {
      model: 'openai/gpt-4o',
      messages: [{ role: 'user', content: 'What is the latest Electron release?' }],
      enableWebSearch: true,
      reasoningEffort: 'medium'
    },
    {
      onDelta: ({ fullText }) => deltas.push(fullText),
      onStatus: (status) => statuses.push(status)
    }
  );

  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.text, 'Final searched answer');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].enableWebSearch, false);
  assert.equal(calls[1].enableWebSearch, true);
  assert.deepEqual(calls[1].webPluginOptions, { search_prompt: 'latest electron release' });
  assert.equal(calls[0].reasoningEffort, 'medium');
  assert.ok(deltas.includes(''));
  assert.ok(statuses.includes('Preparing web search...'));
  assert.ok(statuses.includes('Running web search...'));
});

test('execute pins request-owned credential for web fetch tools even if account switches mid-stream', async () => {
  let activeToken = 'request-owner-token';
  let capturedToolContext: { providerId: string; credential: string } | null = null;

  const engine = createTestEngine({
    chatGptToken: async () => activeToken,
    createWebFetchTools: ({ providerId, credential }) => {
      capturedToolContext = { providerId, credential };
      return { fetch_web_page: {}, fetch_youtube_transcript: {} };
    },
    onChatGptStream: async (params) => {
      activeToken = 'switched-account-token';
      assert.equal(params.enableWebSearch, true);
      assert.deepEqual(params.activeTools, ['fetch_web_page', 'fetch_youtube_transcript']);
      return { text: 'done', model: 'chatgpt:gpt-5' };
    }
  });

  const outcome = await engine.execute({
    model: 'chatgpt:gpt-5',
    promptText: 'Summarize this page',
    enableWebSearch: true,
    enableWebFetch: true
  });

  assert.equal(outcome.status, 'completed');
  assert.deepEqual(capturedToolContext, {
    providerId: 'chatgpt',
    credential: 'request-owner-token'
  });
});

test('execute retries transient failure on same candidate and falls back to next candidate on hard error', async () => {
  const attempts: string[] = [];
  let resetCount = 0;

  const engine = createTestEngine({
    onOpenRouterStream: async (params) => {
      attempts.push(params.model);
      if (attempts.length === 1) {
        const retryableError = Object.assign(new Error('Stream ended before a terminal response event'), {
          code: 502,
          retryable: true
        });
        throw retryableError;
      }
      if (attempts.length === 2) {
        throw new Error('Hard failure on primary');
      }
      return { text: 'Fallback succeeded', model: params.model };
    }
  });

  const outcome = await engine.execute(
    {
      model: 'primary/model',
      modelCandidates: ['primary/model', 'fallback/model'],
      promptText: 'Hello'
    },
    {
      onResetOutput: () => {
        resetCount += 1;
      }
    }
  );

  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.text, 'Fallback succeeded');
  assert.deepEqual(attempts, ['primary/model', 'primary/model', 'fallback/model']);
  assert.equal(resetCount, 2);
});

test('execute appends unlinked citation sources and native search completion preserves newer status', async () => {
  const statuses: string[] = [];

  const engine = createTestEngine({
    onChatGptStream: async (params) => {
      params.onEvent({ type: 'web-search', active: true });
      params.onEvent({ type: 'tool-call', toolName: 'fetch_web_page' });
      params.onEvent({ type: 'web-search', active: false });
      params.onEvent({
        type: 'source',
        source: { url: 'https://example.com/already', title: 'Already Linked' }
      });
      params.onEvent({
        type: 'source',
        source: { url: 'https://example.com/new', title: 'New Source' }
      });
      return { text: 'Answer referencing https://example.com/already', model: 'chatgpt:gpt-5' };
    }
  });

  const outcome = await engine.execute(
    {
      model: 'chatgpt:gpt-5',
      promptText: 'Research topic',
      enableWebSearch: true
    },
    {
      onStatus: (status) => statuses.push(status)
    }
  );

  assert.equal(outcome.status, 'completed');
  assert.deepEqual(statuses, ['Running web search...', 'Fetching webpage...']);
  assert.ok(outcome.text?.includes('[New Source](https://example.com/new)'));
  assert.equal(outcome.text?.includes('Already Linked'), false);
});

test('abortActive scopes cancellation to the requested provider', async () => {
  let resolveStream: (() => void) | null = null;
  let abortedSignal = false;

  const engine = createTestEngine({
    onChatGptStream: async (params) => new Promise<ProviderStreamResult>((resolve, reject) => {
      params.signal.addEventListener('abort', () => {
        abortedSignal = true;
        reject(new Error('AbortError'));
      });
      resolveStream = () => resolve({ text: 'never' });
    })
  });

  const executionPromise = engine.execute({
    model: 'chatgpt:gpt-5',
    promptText: 'Long request'
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(engine.getActiveProviderId(), 'chatgpt');
  assert.equal(engine.abortActive({ provider: 'openrouter' }), false);
  assert.equal(abortedSignal, false);

  assert.equal(engine.abortActive({ provider: 'chatgpt', reason: 'cancelled' }), true);
  const outcome = await executionPromise;
  assert.equal(outcome.status, 'cancelled');
  assert.equal(abortedSignal, true);
  assert.equal(engine.getActiveProviderId(), null);
  assert.ok(resolveStream !== null);
});

test('generateChatTitle respects provider title rules and sanitizes titles', async () => {
  assert.equal(sanitizeGeneratedTitle('  "Title: How to Fix Bugs"  '), 'How to Fix Bugs');
  assert.equal(sanitizeGeneratedTitle('**Exploring Quantum Computing**'), 'Exploring Quantum Computing');
  assert.equal(buildPromptFallbackTitle('How do I configure electron preload scripts properly?'), 'How do I configure electron');
  assert.equal(shouldRetrySameCandidate({ metadata: { error_type: 'provider_unavailable' } }, 0, 1), true);
  assert.equal(shouldRetrySameCandidate({ retryable: true }, 1, 1), false);
  assert.equal(appendUnlinkedSources('No links', []).appended, false);

  const openRouterNoTitleModel = createTestEngine({ openRouterTitleModel: null });
  assert.equal(
    await openRouterNoTitleModel.generateChatTitle({ promptText: 'Hello', activeModel: 'openrouter/auto' }),
    null
  );

  const openRouterWithTitleModel = createTestEngine({
    openRouterTitleModel: 'google/gemini-2.5-flash-lite',
    onOpenRouterGenerate: async () => ({ text: 'Title: Quantum Physics Intro' })
  });
  assert.equal(
    await openRouterWithTitleModel.generateChatTitle({ promptText: 'What is quantum entanglement?', activeModel: 'openrouter/auto' }),
    'Quantum Physics Intro'
  );

  const openRouterFailing = createTestEngine({
    openRouterTitleModel: 'google/gemini-2.5-flash-lite',
    onOpenRouterGenerate: async () => {
      throw new Error('rate limit');
    }
  });
  assert.equal(
    await openRouterFailing.generateChatTitle({ promptText: 'Prompt causing error', activeModel: 'openrouter/auto' }),
    null
  );

  const chatGptFailing = createTestEngine({
    onChatGptGenerate: async () => {
      throw new Error('rate limit');
    }
  });
  assert.equal(
    await chatGptFailing.generateChatTitle({
      promptText: 'How do I configure electron preload scripts properly?',
      activeModel: 'chatgpt:gpt-5'
    }),
    'How do I configure electron'
  );
});

test('Direct BYOK adapters route openai:, anthropic:, google: with strict billing isolation and title model resolution', async () => {
  let openRouterCalled = false;
  const seenGenerateModels: string[] = [];

  const providers: ProviderAdapter[] = [
    createOpenRouterProviderAdapter({
      getApiKey: () => 'or-key',
      getTitleModel: () => null,
      streamChatCompletion: async () => {
        openRouterCalled = true;
        return { text: 'or', model: 'openrouter/auto' };
      },
      generateChatCompletion: async () => ({ text: 'OR' })
    }),
    createDirectByokProviderAdapter({
      providerId: 'openai',
      getApiKey: () => null,
      getTitleModel: () => 'gpt-5.6-terra',
      streamChatCompletion: async () => ({ text: 'openai ok', model: 'openai:gpt-4o' }),
      generateChatCompletion: async (params) => {
        seenGenerateModels.push(params.model);
        return { text: 'OpenAI Title' };
      }
    }),
    createDirectByokProviderAdapter({
      providerId: 'anthropic',
      getApiKey: () => 'sk-ant-test',
      getTitleModel: () => 'claude-haiku-4-5',
      streamChatCompletion: async () => ({ text: 'anthropic ok', model: 'anthropic:claude-sonnet-5' }),
      generateChatCompletion: async (params) => {
        seenGenerateModels.push(params.model);
        return { text: 'Anthropic Title' };
      }
    }),
    createDirectByokProviderAdapter({
      providerId: 'google',
      getApiKey: () => 'AIza-test',
      getTitleModel: () => null,
      streamChatCompletion: async () => ({ text: 'google ok', model: 'google:gemini-2.5-pro' }),
      generateChatCompletion: async () => {
        throw new Error('quota exceeded');
      }
    })
  ];

  const engine = createAiExecutionEngine({
    providers,
    routing: {
      normalizeLegacyModelId: (m) => m,
      normalizeProvider: (r) => r,
      getProviderOverrides: () => ({}),
      getGlobalDefaultModel: () => null
    },
    delay: async () => undefined
  });

  const route = engine.resolveRoute('anthropic:claude-sonnet-5');
  assert.equal(route.providerId, 'anthropic');
  assert.equal(route.fallbackModels, null);

  const missingKeyOutcome = await engine.execute({
    promptText: 'Hello',
    model: 'openai:gpt-4o'
  });
  assert.equal(missingKeyOutcome.status, 'error');
  assert.match(missingKeyOutcome.error || '', /OpenAI API key is missing/i);
  assert.equal(openRouterCalled, false);

  const title = await engine.generateChatTitle({
    promptText: 'Explain microservices architecture',
    activeModel: 'anthropic:claude-sonnet-5'
  });
  assert.equal(title, 'Anthropic Title');
  assert.deepEqual(seenGenerateModels, ['anthropic:claude-haiku-4-5']);

  const fallbackTitle = await engine.generateChatTitle({
    promptText: 'How to bake sourdough bread at home',
    activeModel: 'google:gemini-2.5-pro'
  });
  assert.equal(fallbackTitle, 'How to bake sourdough bread');
});

test('AiExecutionEngine routes pluggable web_search tool, overrides native search, and handles disabled mode', async () => {
  const seenCalls: Array<{
    model: string;
    enableWebSearch: boolean;
    toolNames: string[];
  }> = [];
  const statuses: string[] = [];

  const providers: ProviderAdapter[] = [
    createOpenRouterProviderAdapter({
      getApiKey: () => 'or-key',
      getTitleModel: () => 'openai/gpt-4o-mini',
      streamChatCompletion: async (params) => {
        seenCalls.push({
          model: params.model,
          enableWebSearch: params.enableWebSearch,
          toolNames: Object.keys(params.tools ?? {})
        });
        params.onEvent({ type: 'tool-call', toolName: 'web_search' });
        params.onEvent({ type: 'tool-result', toolName: 'web_search' });
        return { text: 'Answer from Tavily', model: params.model };
      },
      generateChatCompletion: async () => ({ text: 'Title' })
    }),
    createOpenAiCompatibleProviderAdapter({
      resolveCredentialForModel: async () => ({ credential: null, requiresCredential: false }),
      hasNativeWebSearchForModel: (modelId) => modelId.includes('alibaba'),
      streamChatCompletion: async (params) => {
        seenCalls.push({
          model: params.model,
          enableWebSearch: params.enableWebSearch,
          toolNames: Object.keys(params.tools ?? {})
        });
        return { text: 'Local answer', model: params.model };
      },
      generateChatCompletion: async () => ({ text: 'Local Title' })
    })
  ];

  let mode: 'native' | 'tool' | 'disabled' = 'tool';
  const engine = createAiExecutionEngine({
    providers,
    routing: {
      normalizeLegacyModelId: (m) => m,
      normalizeProvider: (r) => r,
      getProviderOverrides: () => ({}),
      getGlobalDefaultModel: () => null
    },
    createWebFetchTools: () => ({
      fetch_web_page: {},
      fetch_youtube_transcript: {}
    }),
    resolveWebSearchForRequest: ({ hasNativeWebSearch }) => {
      if (mode === 'disabled') {
        return { strategy: 'disabled' };
      }
      if (mode === 'native' && hasNativeWebSearch) {
        return { strategy: 'native' };
      }
      return {
        strategy: 'tool',
        providerLabel: hasNativeWebSearch ? 'Tavily' : 'DuckDuckGo',
        tools: { web_search: {} }
      };
    },
    delay: async () => undefined
  });

  const overrideOutcome = await engine.execute(
    {
      promptText: 'Latest release?',
      model: 'anthropic/claude-sonnet',
      enableWebSearch: true,
      enableWebFetch: true
    },
    {
      onStatus: (status) => statuses.push(status)
    }
  );
  assert.equal(overrideOutcome.status, 'completed');
  assert.equal(seenCalls[0].enableWebSearch, false);
  assert.deepEqual(seenCalls[0].toolNames.sort(), ['fetch_web_page', 'fetch_youtube_transcript', 'web_search']);
  assert.ok(statuses.includes('Searching web via Tavily...'));
  assert.ok(statuses.includes('Web search complete. Preparing answer...'));

  mode = 'native';
  await engine.execute({
    promptText: 'Local search?',
    model: 'openai-compat:ollama:llama3.2',
    enableWebSearch: true,
    enableWebFetch: true
  });
  assert.equal(seenCalls[1].enableWebSearch, false);
  assert.deepEqual(seenCalls[1].toolNames.sort(), ['fetch_web_page', 'fetch_youtube_transcript', 'web_search']);

  await engine.execute({
    promptText: 'Alibaba search?',
    model: 'openai-compat:alibaba:qwen-plus',
    enableWebSearch: true,
    enableWebFetch: true
  });
  assert.equal(seenCalls[2].enableWebSearch, true);
  assert.deepEqual(seenCalls[2].toolNames.sort(), ['fetch_web_page', 'fetch_youtube_transcript']);

  mode = 'disabled';
  await engine.execute({
    promptText: 'Fetch only?',
    model: 'openai-compat:ollama:llama3.2',
    enableWebSearch: true,
    enableWebFetch: true
  });
  assert.equal(seenCalls[3].enableWebSearch, false);
  assert.deepEqual(seenCalls[3].toolNames.sort(), ['fetch_web_page', 'fetch_youtube_transcript']);
});

test('AiExecutionEngine hydrates per-message attachments using provider supportsNativePdf capability', async () => {
  const seenHydrations: Array<{ model: string; supportsNativePdf: boolean; attachments: unknown; content: unknown }> = [];

  const engine = createAiExecutionEngine({
    providers: [
      createOpenRouterProviderAdapter({
        getApiKey: () => 'or-test-key',
        getTitleModel: () => null,
        streamChatCompletion: async (params) => {
          seenHydrations.push({
            model: params.model,
            supportsNativePdf: true,
            attachments: params.attachments,
            content: params.messages[0]?.content
          });
          return { text: 'Native PDF response', model: params.model };
        },
        generateChatCompletion: async () => ({ text: 'Title' })
      }),
      createOpenAiCompatibleProviderAdapter({
        resolveCredentialForModel: async () => ({ credential: null, requiresCredential: false }),
        streamChatCompletion: async (params) => {
          seenHydrations.push({
            model: params.model,
            supportsNativePdf: false,
            attachments: params.attachments,
            content: params.messages[0]?.content
          });
          return { text: 'Extracted text response', model: params.model };
        },
        generateChatCompletion: async () => ({ text: 'Title' })
      })
    ],
    routing: {
      normalizeLegacyModelId: (modelId) => modelId,
      normalizeProvider: (raw) => (raw ? raw.trim().toLowerCase() : null),
      getProviderOverrides: () => ({}),
      getGlobalDefaultModel: () => null
    },
    attachmentManager: {
      hydrateMessagesForProvider: (messages, options) =>
        messages.map((msg) => ({
          role: msg.role,
          content: options.supportsNativePdf ? 'native-hydrated' : 'text-hydrated'
        }))
    }
  });

  await engine.execute({
    model: 'openai/gpt-5',
    messages: [{ role: 'user', content: 'Hi', attachments: [{ id: 'a1', kind: 'pdf', name: 'doc.pdf' }] }]
  });
  await engine.execute({
    model: 'openai-compat:ollama:llama3.2',
    messages: [{ role: 'user', content: 'Hi', attachments: [{ id: 'a1', kind: 'pdf', name: 'doc.pdf' }] }]
  });

  assert.equal(seenHydrations.length, 2);
  assert.equal(seenHydrations[0].attachments, undefined);
  assert.equal(seenHydrations[0].content, 'native-hydrated');
  assert.equal(seenHydrations[1].attachments, undefined);
  assert.equal(seenHydrations[1].content, 'text-hydrated');
});

test('execute forwards enablePromptCaching to provider.streamCompletion', async () => {
  const seenFlags: Array<boolean | undefined> = [];
  const engine = createTestEngine({
    onOpenRouterStream: async (params) => {
      seenFlags.push(params.enablePromptCaching);
      return { text: 'ok', model: params.model };
    }
  });

  await engine.execute({
    model: 'anthropic/claude-sonnet-4.5',
    messages: [{ role: 'user', content: 'Hi' }],
    enablePromptCaching: true
  });
  await engine.execute({
    model: 'anthropic/claude-sonnet-4.5',
    messages: [{ role: 'user', content: 'Hi' }],
    enablePromptCaching: false
  });
  await engine.execute({
    model: 'anthropic/claude-sonnet-4.5',
    messages: [{ role: 'user', content: 'Hi' }]
  });

  assert.deepEqual(seenFlags, [true, false, false]);
});

test('execute sums multi-pass usage, discards failed retries, and falls back to estimateCost when cost is absent', async () => {
  let passIndex = 0;
  let retryAttempt = 0;
  const completedUsages: unknown[] = [];

  const engine = createAiExecutionEngine({
    providers: [
      createOpenRouterProviderAdapter({
        getApiKey: () => 'or-key',
        getTitleModel: () => null,
        streamChatCompletion: async (params) => {
          passIndex += 1;
          if (passIndex === 1) {
            return {
              text: '',
              model: params.model,
              toolCalls: [{ toolName: 'prepare_web_search_context', input: { query: 'test' } }],
              usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, costUsd: 0.0005, costSource: 'reported' }
            };
          }
          return {
            text: 'Final answer',
            model: params.model,
            usage: { inputTokens: 400, outputTokens: 80, totalTokens: 480, costUsd: 0.0015, costSource: 'reported' }
          };
        },
        generateChatCompletion: async () => ({ text: '' })
      }),
      createDirectByokProviderAdapter({
        providerId: 'openai',
        getApiKey: () => 'sk-test',
        getTitleModel: () => null,
        streamChatCompletion: async (params) => {
          retryAttempt += 1;
          if (retryAttempt === 1) {
            throw Object.assign(new Error('temporary overload'), { retryable: true });
          }
          return {
            text: 'Recovered',
            model: params.model,
            usage: { inputTokens: 1000, outputTokens: 200, totalTokens: 1200 }
          };
        },
        generateChatCompletion: async () => ({ text: '' })
      })
    ],
    routing: {
      normalizeLegacyModelId: (m) => m,
      normalizeProvider: (r) => r,
      getProviderOverrides: () => ({}),
      getGlobalDefaultModel: () => null
    },
    webSearchOrchestrator: {
      resolveEvaluationModel: ({ selectedModel }) => selectedModel,
      buildToolCallConfig: () => ({ tools: { prepare_web_search_context: {} } }),
      shouldRunSearchRequest: (result) => Array.isArray(result.toolCalls) && result.toolCalls.length > 0,
      extractGeneratedQueryFromResult: () => 'test query',
      buildSearchAugmentedMessages: (messages) => messages
    },
    estimateCost: ({ providerId, usage }) => (providerId === 'openai' ? usage.totalTokens * 0.00001 : null),
    delay: async () => undefined
  });

  const orOutcome = await engine.execute(
    { model: 'openai/gpt-4o', promptText: 'Search this', enableWebSearch: true },
    { onComplete: ({ usage }) => completedUsages.push(usage) }
  );
  assert.equal(orOutcome.status, 'completed');
  assert.deepEqual(orOutcome.usage, {
    inputTokens: 500,
    outputTokens: 100,
    totalTokens: 600,
    costUsd: 0.002,
    costSource: 'reported'
  });

  const retryOutcome = await engine.execute(
    { model: 'openai:gpt-4o', promptText: 'Hello' },
    { onComplete: ({ usage }) => completedUsages.push(usage) }
  );
  assert.equal(retryOutcome.status, 'completed');
  assert.deepEqual(retryOutcome.usage, {
    inputTokens: 1000,
    outputTokens: 200,
    totalTokens: 1200,
    costUsd: 0.012,
    costSource: 'estimated'
  });
  assert.equal(completedUsages.length, 2);
});

test('AiExecutionEngine attaches partial-read attachment tools and falls back cleanly when model rejects tools', async () => {
  const seenToolSets: string[][] = [];
  let attempt = 0;

  const engine = createAiExecutionEngine({
    providers: [
      createOpenAiCompatibleProviderAdapter({
        resolveCredentialForModel: async () => ({ credential: null, requiresCredential: false }),
        hasNativeWebSearchForModel: () => false,
        streamChatCompletion: async (params) => {
          attempt += 1;
          seenToolSets.push(Object.keys(params.tools ?? {}));
          if (attempt === 1) {
            const err = new Error('This model does not support tools');
            throw err;
          }
          return { text: 'Answered without tools', model: params.model };
        },
        generateChatCompletion: async () => ({ text: 'Title' })
      })
    ],
    routing: {
      normalizeLegacyModelId: (m) => m,
      normalizeProvider: (r) => r,
      getProviderOverrides: () => ({}),
      getGlobalDefaultModel: () => null
    },
    attachmentManager: {
      hydrateMessagesForProvider: (messages) => messages.map((m) => ({
        role: m.role,
        content: typeof m.content === 'string' ? m.content : ''
      })),
      createToolsForMessages: () => ({
        read_attachment: {},
        search_attachment: {}
      })
    },
    delay: async () => undefined
  });

  const outcome = await engine.execute({
    model: 'openai-compat:ollama:llama3.2',
    messages: [{ role: 'user', content: 'Check row 50', attachments: [{ id: 'doc-1' }] }]
  });

  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.text, 'Answered without tools');
  assert.deepEqual(seenToolSets, [['read_attachment', 'search_attachment'], []]);
});

test('AiExecutionEngine routes extraTools through ToolApprovalGate, emits lifecycle events, and appends step-limit notice', async () => {
  const gate = new ToolApprovalGate();
  const events: Array<{ type: string; requestId?: string }> = [];
  let approvalResolved = false;

  const engine = createAiExecutionEngine({
    toolApprovalGate: gate,
    providers: [
      createDirectByokProviderAdapter({
        providerId: 'openai',
        getApiKey: () => 'sk-test',
        getTitleModel: () => null,
        streamChatCompletion: async (params) => {
          const tools = params.tools as Record<string, {
            execute: (input: unknown, options: { toolCallId: string; messages: []; abortSignal: AbortSignal }) => Promise<unknown>;
          }>;
          const execPromise = tools.write_file.execute(
            { path: 'notes.md', content: 'hello' },
            { toolCallId: 'call-write-1', messages: [], abortSignal: params.signal }
          );
          await new Promise((resolve) => setTimeout(resolve, 10));
          const output = await execPromise;
          assert.deepEqual(output, { saved: true });
          return {
            text: '',
            model: params.model,
            steps: Array.from({ length: 10 }, () => ({ finishReason: 'tool-calls' }))
          };
        },
        generateChatCompletion: async () => ({ text: '' })
      })
    ],
    routing: {
      normalizeLegacyModelId: (m) => m,
      normalizeProvider: (r) => r,
      getProviderOverrides: () => ({}),
      getGlobalDefaultModel: () => null
    },
    delay: async () => undefined
  });

  const outcome = await engine.execute(
    {
      model: 'openai:gpt-4o',
      promptText: 'Write notes.md',
      conversationId: 'conv-engine-tools',
      turnIndex: 1,
      maxToolSteps: 10,
      extraTools: [
        {
          name: 'write_file',
          source: 'builtin',
          riskTier: 'write',
          scopeKey: 'folder:/docs',
          definition: {
            execute: async () => ({ saved: true })
          }
        }
      ]
    },
    {
      onToolEvent: (event) => {
        if (event.type === 'tool-approval-required' && !approvalResolved) {
          approvalResolved = true;
          events.push({ type: event.type, requestId: event.request.requestId });
          gate.resolveDecision({ requestId: event.request.requestId, action: 'allow-once' });
          return;
        }
        events.push({ type: event.type });
      }
    }
  );

  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.stepLimitReached, true);
  assert.match(outcome.text || '', /maximum tool step limit/i);
  assert.equal(approvalResolved, true);
  assert.equal(outcome.toolActivity?.length, 1);
  assert.equal(outcome.toolActivity?.[0]?.toolName, 'write_file');
  assert.equal(outcome.toolActivity?.[0]?.status, 'completed');
});
