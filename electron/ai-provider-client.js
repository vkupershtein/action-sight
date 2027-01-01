const { streamText, generateText } = require('ai');
const { createOpenRouter } = require('@openrouter/ai-sdk-provider');
const { ChatGptLanguageModel } = require('./chatgpt-ai-provider');
const log = require('electron-log');
const { extractSdkTurnUsage } = require('../dist/electron/electron/ai-usage-extractor');

/**
 * Determine whether verbose AI trace logging is enabled for this process.
 * @returns {boolean}
 */
function isAiTraceLoggingEnabled() {
  return process.env.IS_DEBUG_LOG === 'true';
}

/**
 * Parse JSON text safely.
 * @param {string} text - Raw payload text.
 * @returns {Object|null}
 */
function parseJsonSafely(text) {
  if (typeof text !== 'string' || text.trim().length === 0) return null;

  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Extract readable error details from unknown payloads.
 * @param {Object|null} payload - Parsed payload candidate.
 * @returns {string}
 */
function extractErrorDetail(payload) {
  if (!payload || typeof payload !== 'object') return '';

  const candidates = [
    payload?.error?.message,
    payload?.error?.code,
    payload?.message,
    payload?.detail
  ];

  for (const candidate of candidates) {
    if (candidate == null) continue;
    const text = String(candidate).trim();
    if (text.length > 0) return text;
  }

  return '';
}

/**
 * Build a normalized OpenRouter HTTP error message.
 * @param {number|null} statusCode - HTTP status code.
 * @param {string} rawBody - Raw response body.
 * @returns {string}
 */
function buildOpenRouterHttpErrorMessage(statusCode, rawBody) {
  const payload = parseJsonSafely(rawBody);
  const detail = extractErrorDetail(payload);
  const status = Number.isFinite(Number(statusCode)) ? Number(statusCode) : null;

  if (status != null && detail) {
    return `OpenRouter error ${status}: ${detail}`;
  }

  const fallback = typeof rawBody === 'string' ? rawBody.trim() : '';
  if (status != null && fallback) {
    return `OpenRouter error ${status}: ${fallback}`;
  }

  if (status != null) {
    return `OpenRouter error ${status}`;
  }

  if (detail) {
    return detail;
  }

  return fallback || 'OpenRouter request failed';
}

/**
 * Build OpenRouter provider headers.
 * @returns {{'X-Title': string, 'HTTP-Referer': string}}
 */
function buildProviderHeaders() {
  return {
    'X-Title': 'ActionSight',
    'HTTP-Referer': 'https://actionsight.local'
  };
}

/**
 * Normalize one content part payload.
 * @param {Object} part
 * @returns {Object|null}
 */
function normalizeContentPart(part) {
  if (!part || typeof part !== 'object') return null;

  if (part.type === 'text' && typeof part.text === 'string' && part.text.trim().length > 0) {
    return { type: 'text', text: part.text };
  }

  if (part.type === 'image' && part.image) {
    return {
      type: 'image',
      image: part.image
    };
  }

  if (part.type === 'image_url' && part.image_url?.url) {
    return {
      type: 'image',
      image: String(part.image_url.url)
    };
  }

  if (part.type === 'file' && part.data && typeof part.mimeType === 'string' && part.mimeType.trim().length > 0) {
    const filename = typeof part.filename === 'string' ? part.filename.trim() : undefined;
    return {
      type: 'file',
      data: part.data,
      mimeType: part.mimeType.trim(),
      mediaType: part.mimeType.trim(),
      ...(filename ? { filename } : {})
    };
  }

  if (part.type === 'file' && part.data && typeof part.mediaType === 'string' && part.mediaType.trim().length > 0) {
    const filename = typeof part.filename === 'string' ? part.filename.trim() : undefined;
    return {
      type: 'file',
      data: part.data,
      mediaType: part.mediaType.trim(),
      mimeType: part.mediaType.trim(),
      ...(filename ? { filename } : {})
    };
  }

  if (part.type === 'file' && part.file?.file_data) {
    const dataUrl = String(part.file.file_data);
    const mimeType = extractDataUrlMimeType(dataUrl) || 'application/octet-stream';
    const filename = typeof part.file?.filename === 'string' ? part.file.filename.trim() : undefined;
    return {
      type: 'file',
      data: dataUrl,
      mimeType,
      mediaType: mimeType,
      ...(filename ? { filename } : {})
    };
  }

  if (part.type === 'reasoning' && typeof part.text === 'string') {
    return {
      type: 'reasoning',
      text: part.text
    };
  }

  if (part.type === 'tool-call' && typeof part.toolCallId === 'string' && typeof part.toolName === 'string') {
    return {
      type: 'tool-call',
      toolCallId: part.toolCallId,
      toolName: part.toolName,
      input: part.input,
      providerExecuted: Boolean(part.providerExecuted)
    };
  }

  if (part.type === 'tool-result' && typeof part.toolCallId === 'string' && typeof part.toolName === 'string') {
    return {
      type: 'tool-result',
      toolCallId: part.toolCallId,
      toolName: part.toolName,
      output: part.output
    };
  }

  if (part.type === 'tool-approval-request' && typeof part.approvalId === 'string' && typeof part.toolCallId === 'string') {
    return {
      type: 'tool-approval-request',
      approvalId: part.approvalId,
      toolCallId: part.toolCallId
    };
  }

  if (part.type === 'tool-approval-response' && typeof part.approvalId === 'string' && typeof part.approved === 'boolean') {
    return {
      type: 'tool-approval-response',
      approvalId: part.approvalId,
      approved: part.approved,
      reason: typeof part.reason === 'string' ? part.reason : undefined
    };
  }

  return null;
}

/**
 * Normalize message content into string or parts.
 * @param {unknown} content
 * @returns {string|Array<Object>}
 */
function normalizeMessageContent(content) {
  if (typeof content === 'string') {
    return content.trim();
  }

  if (!Array.isArray(content)) {
    return '';
  }

  const normalized = content
    .map((part) => normalizeContentPart(part))
    .filter(Boolean);

  return normalized;
}

/**
 * Convert normalized message content into plain text for system prompt aggregation.
 * @param {string|Array<Object>} content
 * @returns {string}
 */
function contentToPlainText(content) {
  if (typeof content === 'string') {
    return content.trim();
  }

  if (!Array.isArray(content)) {
    return '';
  }

  return content
    .filter((part) => part?.type === 'text' && typeof part?.text === 'string')
    .map((part) => part.text.trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * Determine if message content is non-empty.
 * @param {unknown} content
 * @returns {boolean}
 */
function hasMessageContent(content) {
  if (typeof content === 'string') return content.trim().length > 0;
  return Array.isArray(content) && content.length > 0;
}

/**
 * Normalize message list from renderer/workflow.
 * @param {Array<object>} messages
 * @returns {Array<{role: 'system'|'user'|'assistant'|'tool', content: string|Array<Object>}>}
 */
function normalizeMessages(messages) {
  if (!Array.isArray(messages)) return [];

  return messages
    .filter((message) => message && typeof message === 'object')
    .map((message) => ({
      role: typeof message.role === 'string' ? message.role : '',
      content: normalizeMessageContent(message.content)
    }))
    .filter((message) => ['system', 'user', 'assistant', 'tool'].includes(message.role) && hasMessageContent(message.content));
}

/**
 * Build one runtime system prompt containing current date context.
 * @returns {{role: 'system', content: string}}
 */
function buildCurrentDateSystemMessage() {
  const utcDate = new Date().toISOString().slice(0, 10);
  return {
    role: 'system',
    content: `Current date: ${utcDate}.`
  };
}

/**
 * Determine whether one system message already carries runtime date context.
 * @param {{role?: string, content?: string|Array<Object>}|null|undefined} message
 * @returns {boolean}
 */
function isCurrentDateSystemMessage(message) {
  return message?.role === 'system'
    && typeof message?.content === 'string'
    && message.content.startsWith('Current date: ');
}

/**
 * Prepend runtime date context as a system message.
 * @param {Array<{role: string, content: string|Array<Object>}>} messages
 * @returns {Array<{role: string, content: string|Array<Object>}>}
 */
function prependDateSystemMessage(messages) {
  const base = Array.isArray(messages) ? messages : [];
  return [buildCurrentDateSystemMessage(), ...base];
}

/**
 * Conditionally prepend runtime date context as a system message.
 * @param {Array<{role: string, content: string|Array<Object>}>} messages
 * @param {boolean} injectDateSystemMessage
 * @returns {Array<{role: string, content: string|Array<Object>}>}
 */
function maybePrependDateSystemMessage(messages, injectDateSystemMessage) {
  const base = Array.isArray(messages) ? messages : [];
  if (!injectDateSystemMessage) return base;
  const hasDateSystem = base.some((message) => isCurrentDateSystemMessage(message));
  if (hasDateSystem) return base;
  return prependDateSystemMessage(base);
}

/**
 * Normalize explicit attachment parts.
 * @param {unknown} attachments
 * @returns {Array<Object>}
 */
function normalizeAttachments(attachments) {
  if (!Array.isArray(attachments)) return [];

  return attachments
    .map((part) => normalizeContentPart(part))
    .filter(Boolean)
    .filter((part) => part.type === 'image' || part.type === 'file');
}

/**
 * Extract MIME type from a data URL.
 * @param {string} dataUrl
 * @returns {string}
 */
function extractDataUrlMimeType(dataUrl) {
  if (typeof dataUrl !== 'string') return '';
  const trimmed = dataUrl.trim();
  if (!trimmed.startsWith('data:')) return '';
  const semicolonIndex = trimmed.indexOf(';');
  if (semicolonIndex <= 'data:'.length) return '';
  return trimmed.slice('data:'.length, semicolonIndex).trim().toLowerCase();
}

/**
 * Append normalized attachments to last user message.
 * @param {Array<Object>} messages
 * @param {string} promptText
 * @param {Array<Object>} attachments
 * @returns {Array<Object>}
 */
function appendAttachmentsToMessages(messages, promptText, attachments) {
  const normalizedAttachments = normalizeAttachments(attachments);
  if (!normalizedAttachments.length) return messages;

  if (messages.length === 0) {
    const parts = [];
    if (typeof promptText === 'string' && promptText.trim().length > 0) {
      parts.push({ type: 'text', text: promptText });
    }

    return [{ role: 'user', content: [...parts, ...normalizedAttachments] }];
  }

  const nextMessages = messages.map((message) => ({ ...message }));
  for (let i = nextMessages.length - 1; i >= 0; i -= 1) {
    const message = nextMessages[i];
    if (message.role !== 'user') continue;

    if (typeof message.content === 'string') {
      const parts = [];
      if (message.content.trim().length > 0) {
        parts.push({ type: 'text', text: message.content });
      }
      message.content = [...parts, ...normalizedAttachments];
    } else if (Array.isArray(message.content)) {
      message.content = [...message.content, ...normalizedAttachments];
    }
    return nextMessages;
  }

  const fallbackParts = [];
  if (typeof promptText === 'string' && promptText.trim().length > 0) {
    fallbackParts.push({ type: 'text', text: promptText });
  }
  nextMessages.push({ role: 'user', content: [...fallbackParts, ...normalizedAttachments] });
  return nextMessages;
}

/**
 * Extract one readable message from unknown error objects.
 * @param {unknown} error
 * @returns {string}
 */
function normalizeErrorMessage(error) {
  if (!error) return 'OpenRouter request failed';
  if (error?.name === 'AbortError') return 'OpenRouter request was cancelled';

  const errorDataDetail = extractErrorDetail(error?.data);
  if (errorDataDetail) {
    return errorDataDetail;
  }

  if (error?.message) {
    return error.message;
  }

  return 'OpenRouter request failed';
}

/**
 * Extract provider metadata from one unknown error payload.
 * @param {unknown} error
 * @returns {Record<string, unknown>|null}
 */
function extractProviderErrorMetadata(error) {
  const candidates = [
    error?.metadata,
    error?.data?.metadata,
    error?.error?.metadata
  ];

  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
      continue;
    }
    return candidate;
  }

  return null;
}

/**
 * Extract one provider or HTTP status code from an unknown error payload.
 * @param {unknown} error
 * @returns {number|null}
 */
function extractProviderErrorCode(error) {
  const candidates = [
    error?.code,
    error?.statusCode,
    error?.status,
    error?.data?.code,
    error?.error?.code
  ];

  for (const candidate of candidates) {
    const numeric = Number(candidate);
    if (Number.isInteger(numeric) && numeric > 0) {
      return numeric;
    }
  }

  return null;
}

/**
 * Determine whether one provider failure should be retried by the caller.
 * @param {unknown} error
 * @returns {boolean}
 */
function isRetryableProviderError(error) {
  if (!error || error?.name === 'AbortError') {
    return false;
  }

  const metadata = extractProviderErrorMetadata(error);
  const errorType = typeof metadata?.error_type === 'string'
    ? metadata.error_type.trim().toLowerCase()
    : '';
  const retryableTypes = new Set([
    'provider_unavailable',
    'provider_overloaded',
    'timeout'
  ]);
  if (retryableTypes.has(errorType)) {
    return true;
  }

  const code = extractProviderErrorCode(error);
  const message = normalizeErrorMessage(error).toLowerCase();
  if (code === 502 && message.includes('stream ended before a terminal response event')) {
    return true;
  }

  return code === 503 || code === 504;
}

/**
 * Build one normalized provider error while preserving retry metadata.
 * @param {unknown} error
 * @returns {Error & {code?: number, metadata?: Record<string, unknown>, retryable?: boolean, cause?: unknown}}
 */
function normalizeProviderError(error) {
  const normalized = new Error(normalizeErrorMessage(error));
  const code = extractProviderErrorCode(error);
  const metadata = extractProviderErrorMetadata(error);

  if (typeof error?.name === 'string' && error.name.trim().length > 0) {
    normalized.name = error.name;
  }
  if (code != null) {
    normalized.code = code;
  }
  if (metadata) {
    normalized.metadata = metadata;
  }
  normalized.retryable = isRetryableProviderError(error);
  normalized.cause = error;
  return normalized;
}

/**
 * Resolve maybe-promise values safely.
 * @template T
 * @param {T|Promise<T>} value
 * @returns {Promise<T>}
 */
async function resolveMaybePromise(value) {
  return await value;
}

/**
 * Build one stable trace prefix for AI request logging.
 * @param {string} traceLabel
 * @returns {string}
 */
function buildTracePrefix(traceLabel) {
  const suffix = typeof traceLabel === 'string' && traceLabel.trim().length > 0
    ? ` ${traceLabel.trim()}`
    : '';
  return `[AI Trace]${suffix}`;
}

/**
 * Convert maybe-structured values into concise log text.
 * @param {unknown} value
 * @param {number} [maxLength]
 * @returns {string}
 */
function summarizeValueForTrace(value, maxLength = 240) {
  if (value == null) return '';

  let text = '';
  if (typeof value === 'string') {
    text = value;
  } else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }

  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(0, maxLength - 3))}...`;
}

/**
 * Emit one structured AI trace line.
 * @param {string} traceLabel
 * @param {string} message
 * @returns {void}
 */
function logTraceLine(traceLabel, message) {
  if (!isAiTraceLoggingEnabled()) {
    return;
  }
  console.log(`${buildTracePrefix(traceLabel)} ${message}`);
}

/**
 * Emit one aggregated step-chain summary for completed result steps.
 * @param {object} params
 * @param {string} params.traceLabel
 * @param {Array<object>} params.steps
 * @returns {void}
 */
function logStepChainSummary({ traceLabel, steps }) {
  const entries = Array.isArray(steps) ? steps : [];
  if (entries.length === 0) {
    logTraceLine(traceLabel, 'chain steps=0');
    return;
  }

  const chain = entries
    .map((step, index) => {
      const stepToolCalls = Array.isArray(step?.toolCalls) ? step.toolCalls : [];
      const toolNames = stepToolCalls
        .map((call) => String(call?.toolName || '').trim())
        .filter(Boolean);
      const textLength = typeof step?.text === 'string' ? step.text.length : 0;
      const finishReason = String(step?.finishReason || 'unknown');
      return `#${index + 1}[reason=${finishReason};tools=${toolNames.length > 0 ? toolNames.join(',') : 'none'};text=${textLength}]`;
    })
    .join(' -> ');

  logTraceLine(traceLabel, `chain ${chain}`);
}

/**
 * Consume one AI SDK full stream and preserve text plus stream error parts.
 * @param {Object} params
 * @param {any} params.result
 * @param {Function} params.onDelta
 * @param {Function} [params.onEvent]
 * @param {string} [params.traceLabel]
 * @returns {Promise<{fullText: string, streamError: unknown}>}
 */
async function consumeFullStream({ result, onDelta, onEvent, traceLabel = '' }) {
  let fullText = '';
  let streamError = null;
  const activeSearches = new Set();
  let lastReasoningUpdateMs = 0;
  let currentStepNumber = 0;
  let currentStepTextLength = 0;
  let currentStepToolCalls = 0;
  let currentStepToolResults = 0;
  let currentStepToolErrors = 0;

  for await (const part of result.fullStream) {
    if (!part || typeof part !== 'object') {
      continue;
    }

    if (part.type === 'raw') {
      const event = part.rawValue;
      const hadActiveSearch = activeSearches.size > 0;
      const searchId = event?.item_id;
      if (typeof searchId === 'string') {
        if (event.type === 'response.web_search_call.searching') activeSearches.add(searchId);
        else if (event.type === 'response.web_search_call.completed' || event.type === 'response.output_item.done') activeSearches.delete(searchId);
      }
      if (onEvent && hadActiveSearch !== (activeSearches.size > 0)) {
        onEvent({ type: 'web-search', active: activeSearches.size > 0 });
      }
      continue;
    }

    if (activeSearches.size > 0 && ['finish-step', 'finish', 'error'].includes(part.type)) {
      activeSearches.clear();
      if (onEvent) onEvent({ type: 'web-search', active: false });
    }

    if (part.type === 'start-step') {
      currentStepNumber += 1;
      currentStepTextLength = 0;
      currentStepToolCalls = 0;
      currentStepToolResults = 0;
      currentStepToolErrors = 0;
      if (onEvent) {
        onEvent({ type: 'step-start', stepNumber: currentStepNumber });
      }
      logTraceLine(traceLabel, `step-start #${currentStepNumber}`);
      continue;
    }

    if (part.type === 'tool-call') {
      currentStepToolCalls += 1;
      if (onEvent) {
        onEvent({
          type: 'tool-call',
          stepNumber: currentStepNumber || 1,
          toolName: String(part.toolName || 'unknown'),
          toolCallId: typeof part.toolCallId === 'string' ? part.toolCallId : undefined,
          input: part.input
        });
      }
      logTraceLine(
        traceLabel,
        `tool-call step=${currentStepNumber || 1} name=${String(part.toolName || 'unknown')} input=${summarizeValueForTrace(part.input)}`
      );
      continue;
    }

    if (part.type === 'tool-result') {
      currentStepToolResults += 1;
      if (onEvent) {
        onEvent({
          type: 'tool-result',
          stepNumber: currentStepNumber || 1,
          toolName: String(part.toolName || 'unknown'),
          toolCallId: typeof part.toolCallId === 'string' ? part.toolCallId : undefined,
          output: part.output
        });
      }
      logTraceLine(
        traceLabel,
        `tool-result step=${currentStepNumber || 1} name=${String(part.toolName || 'unknown')} output=${summarizeValueForTrace(part.output)}`
      );
      continue;
    }

    if (part.type === 'tool-error') {
      currentStepToolErrors += 1;
      if (onEvent) {
        onEvent({
          type: 'tool-error',
          stepNumber: currentStepNumber || 1,
          toolName: String(part.toolName || 'unknown'),
          toolCallId: typeof part.toolCallId === 'string' ? part.toolCallId : undefined,
          error: part.error
        });
      }
      logTraceLine(
        traceLabel,
        `tool-error step=${currentStepNumber || 1} name=${String(part.toolName || 'unknown')} error=${summarizeValueForTrace(part.error)}`
      );
      continue;
    }

    if (part.type === 'finish-step') {
      if (onEvent) {
        onEvent({
          type: 'step-finish',
          stepNumber: currentStepNumber || 1,
          finishReason: String(part.finishReason || 'unknown'),
          textLength: currentStepTextLength,
          toolCallCount: currentStepToolCalls,
          toolResultCount: currentStepToolResults,
          toolErrorCount: currentStepToolErrors
        });
      }
      logTraceLine(
        traceLabel,
        `step-finish #${currentStepNumber || 1} reason=${String(part.finishReason || 'unknown')} text=${currentStepTextLength} toolCalls=${currentStepToolCalls} toolResults=${currentStepToolResults} toolErrors=${currentStepToolErrors}`
      );
      continue;
    }

    if (part.type === 'source') {
      if (onEvent) {
        onEvent({
          type: 'source',
          source: part
        });
      }
      logTraceLine(traceLabel, `source ${summarizeValueForTrace(part.url || part)}`);
      continue;
    }

    if (part.type === 'finish') {
      if (onEvent) {
        onEvent({
          type: 'finish',
          finishReason: String(part.finishReason || 'unknown')
        });
      }
      logTraceLine(traceLabel, `finish reason=${String(part.finishReason || 'unknown')}`);
      continue;
    }

    if (part.type === 'error') {
      streamError = part.error ?? new Error('OpenRouter request failed');
      if (onEvent) {
        onEvent({
          type: 'error',
          error: streamError
        });
      }
      logTraceLine(traceLabel, `stream-error ${summarizeValueForTrace(streamError?.message || streamError)}`);
      continue;
    }

    if (part.type === 'reasoning-delta') {
      const now = Date.now();
      if (now - lastReasoningUpdateMs >= 250) {
        lastReasoningUpdateMs = now;
        if (onEvent) {
          onEvent({
            type: 'reasoning-delta',
            text: typeof part.text === 'string' ? part.text : ''
          });
        }
      }
      continue;
    }

    if (part.type === 'text-delta' && typeof part.text === 'string' && part.text.length > 0) {
      fullText += part.text;
      currentStepTextLength += part.text.length;
      if (onDelta) {
        onDelta({ fullText, delta: part.text, model: null });
      }
      continue;
    }

  }

  if (activeSearches.size > 0 && onEvent) onEvent({ type: 'web-search', active: false });

  return { fullText, streamError };
}

/**
 * Build plugin list for OpenRouter provider options.
 * @param {Object} params
 * @param {string[]|null} params.allowedModels
 * @param {boolean} params.enableWebSearch
 * @param {Object|null} params.webPluginOptions
 * @returns {Array<Object>|undefined}
 */
function buildPlugins({ allowedModels, enableWebSearch, webPluginOptions }) {
  const plugins = [];

  if (Array.isArray(allowedModels) && allowedModels.length > 0) {
    plugins.push({
      id: 'auto-router',
      allowed_models: allowedModels
    });
  }

  if (enableWebSearch) {
    plugins.push({
      id: 'web',
      engine: 'exa',
      ...(webPluginOptions && typeof webPluginOptions === 'object' ? webPluginOptions : {})
    });
  }

  return plugins.length > 0 ? plugins : undefined;
}

/**
 * Build normalized provider-options body.
 * @param {Object} params
 * @param {string[]|null} params.fallbackModels
 * @param {string[]|null} params.allowedModels
 * @param {boolean} params.enableWebSearch
/**
 * Determine whether a model is hosted or provided by Google/Gemini.
 * @param {string|null} model
 * @returns {boolean}
 */
function isGoogleOrGeminiModel(model) {
  if (typeof model !== 'string' || !model.trim()) {
    return false;
  }
  const lower = model.trim().toLowerCase();
  return lower.startsWith('google/') || lower.includes('gemini') || lower.includes('google');
}

/**
 * Determine whether an OpenRouter request targets Anthropic models (directly or via provider-restricted auto-routing).
 * @param {string|null|undefined} model
 * @param {string[]|null|undefined} allowedModels
 * @returns {boolean}
 */
function isAnthropicOpenRouterModel(model, allowedModels) {
  if (typeof model === 'string' && model.trim().toLowerCase().startsWith('anthropic/')) {
    return true;
  }
  if (!Array.isArray(allowedModels)) {
    return false;
  }
  const normalized = allowedModels
    .filter((entry) => typeof entry === 'string')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
  return normalized.length > 0 && normalized.every((entry) => entry.startsWith('anthropic/'));
}

/**
 * Build OpenRouter provider extraBody payload for request customization.
 * @param {Object} params
 * @param {string|null} [params.model]
 * @param {string[]|null} [params.fallbackModels]
 * @param {string[]|null} [params.allowedModels]
 * @param {boolean} [params.enableWebSearch]
 * @param {boolean} [params.enablePromptCaching]
 * @param {Object|null} [params.webPluginOptions]
 * @param {number|null} [params.costQualityTradeoff]
 * @param {string|null} [params.reasoningEffort]
 * @returns {Object}
 */
function buildProviderExtraBody({
  model,
  fallbackModels,
  allowedModels,
  enableWebSearch,
  enablePromptCaching = false,
  webPluginOptions = null,
  costQualityTradeoff,
  reasoningEffort
}) {
  const extraBody = {};
  if (Array.isArray(fallbackModels) && fallbackModels.length > 0) {
    extraBody.models = fallbackModels.filter((entry) => typeof entry === 'string' && entry.trim().length > 0);
  }

  const plugins = buildPlugins({ allowedModels, enableWebSearch, webPluginOptions });
  if (plugins) {
    extraBody.plugins = plugins;
  }

  if (enablePromptCaching && isAnthropicOpenRouterModel(model, allowedModels)) {
    extraBody.cache_control = { type: 'ephemeral' };
  }

  const tradeoff = Number(costQualityTradeoff);
  if (costQualityTradeoff != null && Number.isInteger(tradeoff) && tradeoff >= 0 && tradeoff <= 10) {
    extraBody.cost_quality_tradeoff = tradeoff;
  }

  if (typeof reasoningEffort === 'string' && reasoningEffort.trim().length > 0) {
    const effort = reasoningEffort.trim().toLowerCase();
    if (effort !== 'none' && effort !== '') {
      extraBody.reasoning = {
        effort: reasoningEffort.trim(),
        enabled: true
      };
    }
  }

  return extraBody;
}

/** Keep ChatGPT reasoning controls separate from OpenRouter's provider-specific options. */
function buildGenerationProviderOptions(params) {
  if (isChatGptModel(params.model)) {
    const effort = typeof params.reasoningEffort === 'string' ? params.reasoningEffort.trim().toLowerCase() : '';
    return { chatgpt: effort ? { reasoningEffort: effort } : {} };
  }
  return { openrouter: buildProviderExtraBody(params) };
}

/**
 * Build normalized request messages before provider execution.
 * @param {Object} params
 * @param {string} params.promptText
 * @param {Array<Object>} params.messages
 * @param {Array<Object>} params.attachments
 * @param {boolean} params.injectDateSystemMessage
 * @returns {Array<Object>}
 */
function buildRequestMessages({
  promptText,
  messages,
  attachments,
  injectDateSystemMessage = true
}) {
  const normalizedMessages = normalizeMessages(messages);
  const baseMessages = appendAttachmentsToMessages(
    normalizedMessages.length > 0
      ? normalizedMessages
      : [{ role: 'user', content: typeof promptText === 'string' ? promptText : '' }],
    promptText,
    attachments
  );

  const requestMessages = baseMessages.length > 0
    ? baseMessages
    : [{ role: 'user', content: typeof promptText === 'string' ? promptText : '' }];
  return maybePrependDateSystemMessage(requestMessages, injectDateSystemMessage);
}

/**
 * Build provider-ready system/messages payload from normalized request messages.
 * @param {Object} params
 * @param {string} params.promptText
 * @param {Array<Object>} params.messages
 * @param {Array<Object>} params.attachments
 * @param {boolean} params.injectDateSystemMessage
 * @returns {{system: string|undefined, messages: Array<Object>}}
 */
function buildRequestPayload({
  promptText,
  messages,
  attachments,
  injectDateSystemMessage = true
}) {
  const requestMessages = buildRequestMessages({
    promptText,
    messages,
    attachments,
    injectDateSystemMessage
  });

  const systemParts = [];
  const nonSystemMessages = [];

  for (const message of requestMessages) {
    if (message?.role === 'system') {
      const text = contentToPlainText(message.content);
      if (text) {
        systemParts.push(text);
      }
      continue;
    }

    nonSystemMessages.push(message);
  }

  return {
    system: systemParts.length > 0 ? systemParts.join('\n\n') : undefined,
    messages: nonSystemMessages
  };
}

/**
 * Build a provider-bound model handle.
 * @param {string} apiKey
 * @param {string} model
 * @returns {any}
 */
function isChatGptModel(model) {
  return typeof model === 'string' && (model.startsWith('chatgpt:') || model === 'chatgpt');
}

function resolveChatGptSlug(model) {
  if (typeof model === 'string' && model.startsWith('chatgpt:')) {
    return model.slice('chatgpt:'.length).trim();
  }
  return typeof model === 'string' ? model.trim() : '';
}

function buildOpenRouterModel(apiKey, model) {
  const openrouter = createOpenRouter({
    apiKey,
    headers: buildProviderHeaders()
  });
  return openrouter(model, { usage: { include: true } });
}

function buildChatGptModel(accessToken, model, enableWebSearch = false) {
  const slug = resolveChatGptSlug(model);
  if (!slug) {
    throw new Error('No ChatGPT model slug specified. Please select an available model from your account.');
  }
  return new ChatGptLanguageModel(slug, {
    getAccessToken: async () => accessToken,
    enableNativeWebSearch: Boolean(enableWebSearch)
  });
}

/**
 * Stream a text completion using Vercel AI SDK with OpenRouter provider.
 * @param {Object} params
 * @param {string} params.apiKey
 * @param {string} params.model
 * @param {string[]|null} params.fallbackModels
 * @param {string} params.promptText
 * @param {Array<Object>} params.messages
 * @param {Array<Object>} params.attachments
 * @param {boolean} params.enableWebSearch
 * @param {number} params.temperature
 * @param {number} params.maxTokens
 * @param {string[]|null} params.allowedModels
 * @param {Array<string>|undefined} params.activeTools
 * @param {unknown} params.stopWhen
 * @param {AbortSignal} params.signal
 * @param {Function} params.onDelta
 * @param {Function} [params.onEvent]
 * @param {boolean} params.injectDateSystemMessage
 * @param {string} [params.traceLabel]
 * @returns {Promise<{text: string, model: string|null}>}
 */
async function streamChatCompletion({
  apiKey,
  model,
  fallbackModels,
  promptText,
  messages,
  attachments,
  enableWebSearch,
  enablePromptCaching = false,
  temperature,
  maxTokens,
  allowedModels,
  webPluginOptions = null,
  tools = undefined,
  toolChoice = undefined,
  activeTools = undefined,
  stopWhen = undefined,
  signal,
  onDelta,
  onEvent,
  injectDateSystemMessage = true,
  costQualityTradeoff,
  reasoningEffort,
  traceLabel = ''
}) {
  const isChatGpt = isChatGptModel(model);
  if (!apiKey) {
    throw new Error(isChatGpt ? 'Missing ChatGPT access token' : 'Missing OpenRouter API key');
  }

  if (!model) {
    throw new Error('Missing model selection');
  }

  const requestPayload = buildRequestPayload({
    promptText,
    messages,
    attachments,
    injectDateSystemMessage
  });

  const providerOptions = buildGenerationProviderOptions({
    fallbackModels,
    allowedModels,
    enableWebSearch,
    enablePromptCaching,
    webPluginOptions,
    costQualityTradeoff,
    reasoningEffort,
    model
  });

  try {
    const exposedToolNames = Object.keys(tools || {});
    logTraceLine(
      traceLabel,
      `request-start model=${model} webSearch=${enableWebSearch ? 'on' : 'off'} tools=${exposedToolNames.length > 0 ? exposedToolNames.join(',') : 'none'} activeTools=${Array.isArray(activeTools) && activeTools.length > 0 ? activeTools.join(',') : 'none'}`
    );

    const activeModel = isChatGpt
      ? buildChatGptModel(apiKey, model, enableWebSearch)
      : buildOpenRouterModel(apiKey, model);

    const result = streamText({
      model: activeModel,
      includeRawChunks: isChatGpt,
      system: requestPayload.system,
      messages: requestPayload.messages,
      allowSystemInMessages: false,
      tools,
      toolChoice,
      activeTools,
      stopWhen,
      temperature: typeof temperature === 'number' && Number.isFinite(temperature) ? temperature : undefined,
      maxTokens: typeof maxTokens === 'number' && Number.isFinite(maxTokens) ? maxTokens : undefined,
      abortSignal: signal,
      providerOptions
    });

    const { fullText, streamError } = await consumeFullStream({
      result,
      onDelta,
      onEvent,
      traceLabel
    });

    if (streamError) {
      throw streamError;
    }

    const finalText = await result.text;
    const text = typeof finalText === 'string' ? finalText : fullText;
    const resolvedModel = typeof result?.response?.modelId === 'string' ? result.response.modelId : null;
    const rawSteps = await resolveMaybePromise(result?.steps);
    const rawToolCalls = await resolveMaybePromise(result?.toolCalls);
    const rawToolResults = await resolveMaybePromise(result?.toolResults);
    const rawResponse = await resolveMaybePromise(result?.response);
    const rawTotalUsage = await resolveMaybePromise(result?.totalUsage);
    const rawUsage = await resolveMaybePromise(result?.usage);
    const rawProviderMetadata = await resolveMaybePromise(result?.providerMetadata);
    const steps = Array.isArray(rawSteps) ? rawSteps : [];
    const toolCalls = Array.isArray(rawToolCalls) ? rawToolCalls : [];
    const toolResults = Array.isArray(rawToolResults) ? rawToolResults : [];
    const responseMessages = Array.isArray(rawResponse?.messages) ? rawResponse.messages : [];
    const usage = extractSdkTurnUsage({ totalUsage: rawTotalUsage, usage: rawUsage, steps, providerMetadata: rawProviderMetadata });
    logStepChainSummary({ traceLabel, steps });
    logTraceLine(
      traceLabel,
      `request-complete model=${resolvedModel || model} finalText=${text.length} lastStepToolCalls=${toolCalls.length} lastStepToolResults=${toolResults.length}`
    );
    return {
      text,
      model: resolvedModel,
      steps,
      toolCalls,
      toolResults,
      responseMessages,
      usage
    };
  } catch (error) {
    throw normalizeProviderError(error);
  }
}

/**
 * Run one non-streaming text completion using Vercel AI SDK with OpenRouter provider.
 * @param {Object} params
 * @param {string} params.apiKey
 * @param {string} params.model
 * @param {string[]|null} params.fallbackModels
 * @param {string} params.promptText
 * @param {Array<Object>} params.messages
 * @param {Array<Object>} params.attachments
 * @param {boolean} params.enableWebSearch
 * @param {number} params.temperature
 * @param {number} params.maxTokens
 * @param {string[]|null} params.allowedModels
 * @param {Object|null} params.webPluginOptions
 * @param {Array<string>|undefined} params.activeTools
 * @param {unknown} params.stopWhen
 * @param {AbortSignal} params.signal
 * @param {boolean} params.injectDateSystemMessage
 * @returns {Promise<{text: string, model: string|null}>}
 */
async function generateChatCompletion({
  apiKey,
  model,
  fallbackModels,
  promptText,
  messages,
  attachments,
  enableWebSearch,
  temperature,
  maxTokens,
  allowedModels,
  webPluginOptions = null,
  tools = undefined,
  toolChoice = undefined,
  activeTools = undefined,
  stopWhen = undefined,
  signal,
  injectDateSystemMessage = true,
  costQualityTradeoff,
  reasoningEffort
}) {
  const isChatGpt = isChatGptModel(model);
  if (!apiKey) {
    throw new Error(isChatGpt ? 'Missing ChatGPT access token' : 'Missing OpenRouter API key');
  }

  if (!model) {
    throw new Error('Missing model selection');
  }

  const requestPayload = buildRequestPayload({
    promptText,
    messages,
    attachments,
    injectDateSystemMessage
  });

  const providerOptions = buildGenerationProviderOptions({
    fallbackModels,
    allowedModels,
    enableWebSearch,
    webPluginOptions,
    costQualityTradeoff,
    reasoningEffort,
    model
  });

  try {
    const activeModel = isChatGpt
      ? buildChatGptModel(apiKey, model, enableWebSearch)
      : buildOpenRouterModel(apiKey, model);

    const result = await generateText({
      model: activeModel,
      system: requestPayload.system,
      messages: requestPayload.messages,
      allowSystemInMessages: false,
      tools,
      toolChoice,
      activeTools,
      stopWhen,
      temperature: typeof temperature === 'number' && Number.isFinite(temperature) ? temperature : undefined,
      maxTokens: typeof maxTokens === 'number' && Number.isFinite(maxTokens) ? maxTokens : undefined,
      abortSignal: signal,
      providerOptions
    });

    const text = typeof result?.text === 'string' ? result.text : '';
    const resolvedModel = typeof result?.response?.modelId === 'string' ? result.response.modelId : null;
    return {
      text,
      model: resolvedModel,
      toolCalls: Array.isArray(result?.toolCalls) ? result.toolCalls : [],
      toolResults: Array.isArray(result?.toolResults) ? result.toolResults : [],
      steps: Array.isArray(result?.steps) ? result.steps : [],
      responseMessages: Array.isArray(result?.response?.messages) ? result.response.messages : [],
      usage: extractSdkTurnUsage({ totalUsage: result?.totalUsage, usage: result?.usage, steps: Array.isArray(result?.steps) ? result.steps : [], providerMetadata: result?.providerMetadata })
    };
  } catch (error) {
    throw normalizeProviderError(error);
  }
}

/**
 * Transcribe an audio ArrayBuffer using OpenRouter transcription API.
 * @param {string} apiKey - The OpenRouter API key.
 * @param {ArrayBuffer} arrayBuffer - The raw audio buffer.
 * @param {string} [model='openai/whisper-1'] - The model identifier for transcription.
 * @returns {Promise<string>} The transcribed text.
 */
async function transcribeAudio(apiKey, arrayBuffer, model = 'openai/whisper-1') {
  if (!apiKey) {
    log.error('Audio transcription requested but OpenRouter API key is missing.');
    throw new Error('Missing OpenRouter API key');
  }

  const modelToUse = (typeof model === 'string' && model.trim().length > 0) ? model.trim() : 'openai/whisper-1';

  log.info(`Initiating audio transcription with model '${modelToUse}'. Buffer size: ${arrayBuffer.byteLength} bytes.`);
  const base64Audio = Buffer.from(arrayBuffer).toString('base64');
  log.info(`Audio converted to base64. Base64 length: ${base64Audio.length} characters.`);

  try {
    const response = await fetch('https://openrouter.ai/api/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://actionsight.local',
        'X-Title': 'ActionSight'
      },
      body: JSON.stringify({
        model: modelToUse,
        input_audio: {
          data: base64Audio,
          format: 'webm'
        }
      })
    });

    if (!response.ok) {
      const rawBody = await response.text();
      log.error(`OpenRouter transcription request failed. HTTP status: ${response.status}. Body: ${rawBody}`);
      throw new Error(buildOpenRouterHttpErrorMessage(response.status, rawBody));
    }

    const result = await response.json();
    if (typeof result?.text !== 'string') {
      log.error('OpenRouter transcription response did not return a valid text string:', result);
      throw new Error('Invalid transcription response format from provider');
    }

    log.info(`Audio transcription completed successfully. Result length: ${result.text.length} characters.`);
    return result.text;
  } catch (error) {
    log.error('Error during OpenRouter transcription request:', error);
    throw error;
  }
}

module.exports = {
  streamChatCompletion,
  generateChatCompletion,
  consumeFullStream,
  normalizeMessages,
  normalizeErrorMessage,
  normalizeProviderError,
  isRetryableProviderError,
  buildCurrentDateSystemMessage,
  prependDateSystemMessage,
  maybePrependDateSystemMessage,
  buildRequestMessages,
  buildRequestPayload,
  buildOpenRouterHttpErrorMessage,
  buildPlugins,
  isGoogleOrGeminiModel,
  isAnthropicOpenRouterModel,
  buildProviderExtraBody,
  transcribeAudio
};

