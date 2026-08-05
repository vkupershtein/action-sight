const { tool } = require('ai');
const { z } = require('zod');
const { createWebPageExtractor } = require('./web-page-extractor');

const DEFAULT_MAX_FETCH_USES = 3;

/**
 * Build one structured tool error result payload.
 * @param {string} url
 * @param {string} message
 * @param {string} [blockedReason]
 * @returns {object}
 */
function buildToolErrorResult(url, message, blockedReason = 'navigation_error') {
  return {
    ok: false,
    status: 'failed',
    blockedReason,
    url: String(url || ''),
    finalUrl: null,
    title: '',
    description: '',
    markdown: '',
    truncated: false,
    contentScore: 0,
    error: String(message || 'Failed to fetch page.')
  };
}

/**
 * Create one request-scoped AI SDK web fetch tool set.
 * @param {{extractor?: {extractPage: Function}, interactiveCaptureManager?: object, onEscalationStart?: Function, maxUses?: number}} deps
 * @returns {{fetch_web_page: object}}
 */
function createWebFetchTools(deps = {}) {
  const extractor = deps.extractor || createWebPageExtractor();
  const interactiveCaptureManager = deps.interactiveCaptureManager || null;
  const onEscalationStart = deps.onEscalationStart || null;
  const maxUses = Number(deps.maxUses) > 0 ? Number(deps.maxUses) : DEFAULT_MAX_FETCH_USES;
  let useCount = 0;

  return {
    fetch_web_page: tool({
      description: 'Fetch a webpage by URL, render it, and return readable Markdown content. If the page is guarded by authentication or captcha return status interactive_required. Use this when a specific page URL must be inspected directly.',
      inputSchema: z.object({
        url: z.string().url().describe('The public http or https URL of the page to fetch')
      }),
      execute: async ({ url }) => {
        if (useCount >= maxUses) {
          return buildToolErrorResult(url, `Web fetch limit reached for this request (${maxUses} pages).`, 'navigation_error');
        }

        useCount += 1;

        try {
          const result = await extractor.extractPage(url);
          
          if (result.status === 'success') {
            return {
              ok: true,
              ...result
            };
          }

          if (result.status === 'interactive_required') {
            if (interactiveCaptureManager) {
              if (onEscalationStart) {
                onEscalationStart(result.blockedReason);
              }
              const interactiveResult = await interactiveCaptureManager.capture(
                url,
                (blockedReason) => {
                  if (onEscalationStart) {
                    onEscalationStart(blockedReason);
                  }
                }
              );
              return {
                ok: true,
                ...interactiveResult
              };
            } else {
              return {
                ok: false,
                ...result
              };
            }
          }

          return {
            ok: false,
            ...result
          };
        } catch (error) {
          if (error && typeof error === 'object' && error.status === 'failed') {
            return {
              ok: false,
              ...error
            };
          }
          const msg = error instanceof Error ? error.message : String(error);
          return buildToolErrorResult(url, msg, 'navigation_error');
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
