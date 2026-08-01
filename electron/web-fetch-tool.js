const { tool } = require('ai');
const { z } = require('zod');
const { createWebPageExtractor } = require('./web-page-extractor');

const DEFAULT_MAX_FETCH_USES = 3;

/**
 * Build one structured tool error result payload.
 * @param {string} url
 * @param {string} message
 * @returns {{ok: boolean, url: string, finalUrl: null, title: string, description: string, markdown: string, truncated: boolean, error: string}}
 */
function buildToolErrorResult(url, message) {
  return {
    ok: false,
    url: String(url || ''),
    finalUrl: null,
    title: '',
    description: '',
    markdown: '',
    truncated: false,
    error: String(message || 'Failed to fetch page.')
  };
}

/**
 * Create one request-scoped AI SDK web fetch tool set.
 * @param {{extractor?: {extractPage: Function}, maxUses?: number}} deps
 * @returns {{fetch_web_page: object}}
 */
function createWebFetchTools(deps = {}) {
  const extractor = deps.extractor || createWebPageExtractor();
  const maxUses = Number(deps.maxUses) > 0 ? Number(deps.maxUses) : DEFAULT_MAX_FETCH_USES;
  let useCount = 0;

  return {
    fetch_web_page: tool({
      description: 'Fetch a public webpage by URL, render it, and return readable Markdown content. Use this when a specific page URL must be inspected directly.',
      inputSchema: z.object({
        url: z.string().url().describe('The public http or https URL of the page to fetch')
      }),
      execute: async ({ url }) => {
        if (useCount >= maxUses) {
          return buildToolErrorResult(url, `Web fetch limit reached for this request (${maxUses} pages).`);
        }

        useCount += 1;

        try {
          const result = await extractor.extractPage(url);
          return {
            ok: true,
            url: result.url,
            finalUrl: result.finalUrl || null,
            title: result.title || '',
            description: result.description || '',
            markdown: result.markdown || '',
            truncated: Boolean(result.truncated),
            error: null
          };
        } catch (error) {
          if (error instanceof Error) {
            return buildToolErrorResult(url, error.message || 'Failed to fetch page.');
          }
          throw error;
        }
      }
    })
  };
}

module.exports = {
  DEFAULT_MAX_FETCH_USES,
  createWebFetchTools,
  buildToolErrorResult
};
