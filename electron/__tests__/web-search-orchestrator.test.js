const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createWebSearchOrchestrator,
  resolveEvaluationModel,
  shouldRunSearchRequest,
  extractGeneratedQueryFromResult
} = require('../web-search-orchestrator');

test('resolveEvaluationModel uses configured same_model strategy', () => {
  const db = {
    getSetting: () => 'same_model'
  };
  const model = resolveEvaluationModel({ db, selectedModel: 'openai/gpt-5.1' });
  assert.equal(model, 'openai/gpt-5.1');
});

test('resolveEvaluationModel defaults to same selected model when no strategy is configured', () => {
  const db = {
    getSetting: () => ''
  };
  const model = resolveEvaluationModel({ db, selectedModel: 'openai/gpt-5.1' });
  assert.equal(model, 'openai/gpt-5.1');
});

test('resolveEvaluationModel supports explicit provider_auto strategy', () => {
  const db = {
    getSetting: () => 'provider_auto'
  };
  const model = resolveEvaluationModel({ db, selectedModel: 'openai/gpt-5.1' });
  assert.equal(model, 'openrouter/auto');
});

test('shouldRunSearchRequest returns true when tool call is present', () => {
  const result = {
    toolCalls: [{ toolName: 'prepare_web_search_context' }]
  };
  assert.equal(shouldRunSearchRequest(result), true);
});

test('extractGeneratedQueryFromResult reads tool result query', () => {
  const result = {
    toolResults: [{
      toolName: 'prepare_web_search_context',
      output: { query: 'openrouter web plugin docs' }
    }]
  };
  const expected = 'openrouter web plugin docs\n\n' +
    'Incorporate the following web search results into your response.' +
    'IMPORTANT: Cite them using markdown links named using the domain of the source.' +
    'Example: [nytimes.com](https://nytimes.com/some-page).';
  assert.equal(extractGeneratedQueryFromResult(result), expected);
});

test('buildToolCallConfig returns single tool with auto choice', () => {
  const orchestrator = createWebSearchOrchestrator({
    db: { getSetting: () => '' },
    generateChatCompletion: async () => ({})
  });
  const config = orchestrator.buildToolCallConfig({
    messages: [{ role: 'user', content: 'Need latest pricing info' }]
  });
  assert.equal(config.toolChoice, 'auto');
  assert.ok(config.tools.prepare_web_search_context);
});

test('buildToolCallConfig tool execute returns objective as query', async () => {
  const orchestrator = createWebSearchOrchestrator({
    db: { getSetting: () => '' },
    generateChatCompletion: async () => ({
      text: 'OpenRouter web plugin replacement AI SDK',
      model: 'openai/gpt-5.1'
    })
  });
  const config = orchestrator.buildToolCallConfig({
    messages: [
      { role: 'user', content: 'Did OpenRouter deprecate the web plugin?' },
      { role: 'assistant', content: 'Do you mean for AI SDK integration?' },
      { role: 'user', content: 'Yes, what is the replacement?' }
    ],
    apiKey: 'test-key',
    queryGenerationModel: 'openai/gpt-5.1',
    signal: undefined
  });

  const toolResult = await config.tools.prepare_web_search_context.execute({
    objective: 'Find the replacement'
  });

  assert.equal(toolResult.query, 'Find the replacement');
  assert.ok(typeof toolResult.toolId === 'string' && toolResult.toolId.length > 0);
});
