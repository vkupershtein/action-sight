const { tool } = require('ai');
const { z } = require('zod');

const WEB_SEARCH_EVAL_SETTING_KEY = 'openrouter_web_search_eval_strategy';
const WEB_SEARCH_EVAL_DEFAULT = 'same_model';

/**
 * Build a web-search orchestration service.
 * @param {{db: object, generateChatCompletion: Function}} deps
 * @returns {{
 *   buildToolCallConfig: Function,
 *   shouldRunSearchRequest: Function,
 *   extractGeneratedQueryFromResult: Function,
 *   buildSearchAugmentedMessages: Function
 * }}
 */
function createWebSearchOrchestrator(deps = {}) {
  const db = deps?.db || null;

  /**
   * Build AI SDK tool-calling configuration for first-pass request.
   * @param {object} params
   * @returns {{tools: object, toolChoice: string, contextMessages: Array<object>}}
   */
  function buildToolCallConfig() {
    const toolId = `search-${Date.now()}-${Math.random().toString(16).slice(2)}`;

    const tools = {
      prepare_web_search_context: tool({
        description: 'Search the web for current information, facts, news, or URLs. Call this tool whenever live web search results are needed; the host will execute a live web search for the given objective and return results in the next pass.',
        inputSchema: z.object({
          objective: z.string().min(1).max(240).describe('What fact or update must be verified on the web')
        }),
        execute: async ({ objective }) => {         
          const toolOutput = {
            toolId,
            query: objective
          };
          return toolOutput;
        }
      })
    };

    return {
      tools,
      toolChoice: 'auto'
    };
  }

  return {
    buildToolCallConfig,
    shouldRunSearchRequest,
    extractGeneratedQueryFromResult,
    buildSearchAugmentedMessages,
    resolveEvaluationModel: ({ selectedModel }) => resolveEvaluationModel({ db, selectedModel })
  };
}

/**
 * Resolve evaluation model strategy from settings.
 * @param {{db: object, selectedModel: string}} params
 * @returns {string}
 */
function resolveEvaluationModel({ db, selectedModel }) {
  const configured = typeof db?.getSetting === 'function'
    ? String(db.getSetting(WEB_SEARCH_EVAL_SETTING_KEY) || '').trim().toLowerCase()
    : '';
  const strategy = configured || WEB_SEARCH_EVAL_DEFAULT;
  if (strategy === 'same_model' && typeof selectedModel === 'string' && selectedModel.trim().length > 0) {
    return selectedModel.trim();
  }
  return 'openrouter/auto';
}

/**
 * Determine whether first-pass result called the search tool.
 * @param {object} result
 * @returns {boolean}
 */
function shouldRunSearchRequest(result) {
  if (!result || typeof result !== 'object') return false;
  const directToolCalls = Array.isArray(result.toolCalls) ? result.toolCalls : [];
  if (directToolCalls.some((call) => call?.toolName === 'prepare_web_search_context')) return true;

  const steps = Array.isArray(result.steps) ? result.steps : [];
  for (const step of steps) {
    const stepCalls = Array.isArray(step?.toolCalls) ? step.toolCalls : [];
    if (stepCalls.some((call) => call?.toolName === 'prepare_web_search_context')) return true;
  }
  return false;
}

/**
 * Extract generated query from first-pass tool-call result.
 * @param {object} result
 * @returns {string}
 */
function extractGeneratedQueryFromResult(result) {
  const standardPrompt = "Incorporate the following web search results into your response." +
"IMPORTANT: Cite them using markdown links named using the domain of the source." +
"Example: [nytimes.com](https://nytimes.com/some-page).";
  const directResults = Array.isArray(result?.toolResults) ? result.toolResults : [];
  const fromDirect = extractQueryFromToolResults(directResults) + `\n\n${standardPrompt}`;
  if (fromDirect) return fromDirect;
  return standardPrompt;
}

/**
 * Extract query text from tool-results array.
 * @param {Array<object>} results
 * @returns {string}
 */
function extractQueryFromToolResults(results) {
  for (const item of Array.isArray(results) ? results : []) {
    if (item?.toolName !== 'prepare_web_search_context') continue;
    const query = String(item?.output?.query || '').trim();
    if (query) return query;
  }
  return '';
}

/**
 * Append generated search query hint to request messages.
 * @param {Array<object>} messages
 * @param {string} generatedQuery
 * @returns {Array<object>}
 */
function buildSearchAugmentedMessages(messages, generatedQuery) {
  const base = Array.isArray(messages) ? messages.map((message) => ({ ...message })) : [];
  const query = String(generatedQuery || '').trim();
  if (!query) return base;
  const contextLine = `Web search query context: ${query}`;
  const firstSystemIndex = base.findIndex((message) => (
    message?.role === 'system' && typeof message?.content === 'string'
  ));

  if (firstSystemIndex >= 0) {
    const existingContent = base[firstSystemIndex].content.trim();
    base[firstSystemIndex] = {
      ...base[firstSystemIndex],
      content: existingContent.length > 0
        ? `${existingContent}\n\n${contextLine}`
        : contextLine
    };
    return base;
  }

  base.unshift({
    role: 'system',
    content: contextLine
  });
  return base;
}

module.exports = {
  createWebSearchOrchestrator,
  buildSearchAugmentedMessages,
  resolveEvaluationModel,
  shouldRunSearchRequest,
  extractGeneratedQueryFromResult,
  WEB_SEARCH_EVAL_SETTING_KEY
};
