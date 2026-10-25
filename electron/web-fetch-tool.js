const { tool } = require('ai');
const { z } = require('zod');
const { createWebPageExtractor } = require('./web-page-extractor');
const { YoutubeTranscriptHelper } = require('./youtube-transcript-helper');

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
 * @param {{extractor?: {extractPage: Function}, interactiveCaptureManager?: object, onEscalationStart?: Function, maxUses?: number, getOpenRouterKey?: Function, model?: string, aiProviderClient?: object, cache?: object, cacheOptions?: object}} deps
 * @returns {{fetch_web_page: object}}
 */
function createWebFetchTools(deps = {}) {
  const extractor = deps.extractor || createWebPageExtractor();
  const interactiveCaptureManager = deps.interactiveCaptureManager || null;
  const onEscalationStart = deps.onEscalationStart || null;
  const maxUses = Number(deps.maxUses) > 0 ? Number(deps.maxUses) : DEFAULT_MAX_FETCH_USES;
  const cache = deps.cache !== undefined ? deps.cache : null;
  let useCount = 0;

  return {
    fetch_web_page: tool({
      description: 'Open one specific http or https webpage or media file (HTML page, PDF document, or image file), render or inspect it, and return readable Markdown from the final resource. Use this when you need the contents of a specific URL. If the page needs sign-in, consent, captcha, or extra interaction, the host app can open an embedded browser so the user can authenticate or complete the required steps, then the tool will continue and capture the page after access is granted. This tool is limited to public web URLs and blocks localhost, private-network hosts, and non-web schemes.',
      inputSchema: z.object({
        url: z.string().url().describe('The http or https webpage or media URL to inspect. Pages or files on allowed public hosts may still require login, and the user can complete that flow in the embedded browser if needed.')
      }),
      execute: async ({ url }) => {
        if (useCount >= maxUses) {
          return buildToolErrorResult(url, `Web fetch limit reached for this request (${maxUses} pages).`, 'navigation_error');
        }

        if (cache) {
          const cachedData = cache.get(url);
          if (cachedData) {
            useCount += 1;
            return {
              ok: true,
              fromCache: true,
              ...cachedData
            };
          }
        }

        useCount += 1;

        try {
          const result = await extractor.extractPage(url, {
            getOpenRouterKey: deps.getOpenRouterKey,
            getChatGptAccessToken: deps.getChatGptAccessToken,
            model: deps.model,
            aiProviderClient: deps.aiProviderClient
          });
          
          if (result.status === 'success') {
            const successResult = {
              ok: true,
              ...result
            };
            if (cache) {
              cache.set(url, successResult);
            }
            return successResult;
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

              if (interactiveResult.status === 'success') {
                const successInteractive = {
                  ok: true,
                  ...interactiveResult
                };
                if (cache) {
                  cache.set(url, successInteractive);
                }
                return successInteractive;
              }

              return {
                ok: interactiveResult.status === 'success',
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
    }),
    fetch_youtube_transcript: tool({
      description: 'Fetch the transcript of a specific YouTube video (short or normal video) given its URL or 11-character video ID. Returns a structured JSON containing the formatted transcript with timestamps. Use this when the user references a YouTube video or asks for its transcript, summary, or details.',
      inputSchema: z.object({
        urlOrId: z.string().describe('The YouTube video URL or 11-character video ID to fetch the transcript for.')
      }),
      execute: async ({ urlOrId }) => {
        if (useCount >= maxUses) {
          return {
            ok: false,
            status: 'failed',
            error: `Web fetch limit reached for this request (${maxUses} pages).`
          };
        }
        try {
          const videoId = YoutubeTranscriptHelper.retrieveVideoId(urlOrId);
          const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
          if (cache) {
            const cachedData = cache.get(canonicalUrl);
            if (cachedData) {
              useCount += 1;
              return {
                ok: true,
                fromCache: true,
                ...cachedData
              };
            }
          }
          useCount += 1;
          const segments = await YoutubeTranscriptHelper.fetchTranscript(videoId);
          const markdown = YoutubeTranscriptHelper.formatAsMarkdown(videoId, segments);
          const successResult = {
            ok: true,
            status: 'success',
            videoId,
            markdown
          };
          if (cache) {
            cache.set(canonicalUrl, successResult);
          }
          return successResult;
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          return {
            ok: false,
            status: 'failed',
            error: msg
          };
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

