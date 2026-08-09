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
      description: 'Open one specific http or https webpage, render it in a browser, and return readable Markdown from the final page. Use this when you need the contents of a specific URL. If the page needs sign-in, consent, captcha, or extra interaction, the host app can open an embedded browser so the user can authenticate or complete the required steps, then the tool will continue and capture the page after access is granted. This tool is limited to normal web pages and blocks localhost, private-network hosts, and non-web schemes.',
      inputSchema: z.object({
        url: z.string().url().describe('The http or https webpage URL to inspect. Pages on allowed public hosts may still require login, and the user can complete that flow in the embedded browser if needed.')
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
