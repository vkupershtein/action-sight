const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses';
const LOCAL_TOOL_NAMESPACE = 'actionsight';
const UNSUPPORTED_GENERATION_SETTINGS = [
  'temperature', 'maxOutputTokens', 'topP', 'topK', 'presencePenalty',
  'frequencyPenalty', 'seed', 'stopSequences'
];

/** Report optional SDK controls that the ChatGPT plan route cannot honor. */
function getUnsupportedSettingWarnings(options) {
  return UNSUPPORTED_GENERATION_SETTINGS
    .filter((feature) => options[feature] != null && (!Array.isArray(options[feature]) || options[feature].length > 0))
    .map((feature) => ({
      type: 'unsupported',
      feature,
      details: `${feature} is omitted because ChatGPT plan usage does not support this control.`
    }));
}

/** Serialize the installed SDK's typed local-tool results for Responses continuation. */
function serializeToolResult(part) {
  const output = part.output;
  if (output?.type === 'execution-denied') return output.reason || 'Tool execution was denied.';
  if (output?.type === 'content' && Array.isArray(output.value)) {
    const hasImages = output.value.some((item) => item && (item.type === 'image-data' || item.type === 'image-url'));
    if (hasImages) {
      return output.value.map((item) => {
        if (!item) return null;
        if (item.type === 'text') {
          return { type: 'input_text', text: String(item.text ?? '') };
        }
        if (item.type === 'image-data' && item.data) {
          const mime = item.mediaType || 'image/jpeg';
          return { type: 'input_image', image_url: toDataUri(item.data, mime) };
        }
        if (item.type === 'image-url' && item.url) {
          return { type: 'input_image', image_url: String(item.url) };
        }
        return null;
      }).filter(Boolean);
    }
    const textOnly = output.value
      .filter((item) => item && item.type === 'text')
      .map((item) => String(item.text ?? ''))
      .join('\n');
    return textOnly;
  }
  const value = output?.value ?? part.result ?? null;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/**
 * Format a binary buffer or base64 string as a data URI.
 * @param {string|Buffer|Uint8Array} data
 * @param {string} mimeType
 * @returns {string}
 */
function toDataUri(data, mimeType) {
  if (typeof data === 'string' && data.startsWith('data:')) {
    return data;
  }
  const base64 = typeof data === 'string'
    ? data
    : Buffer.from(data).toString('base64');
  return `data:${mimeType};base64,${base64}`;
}

/**
 * Convert AI SDK prompt messages into ChatGPT Responses API input items.
 * @param {Array<Object>} promptMessages - LanguageModelV3Prompt messages.
 * @returns {Array<Object>}
 */
function translatePromptToResponsesInput(promptMessages) {
  const items = [];

  for (const message of promptMessages) {
    if (message.role === 'system') {
      items.push({
        role: 'developer',
        content: message.content
      });
      continue;
    }

    if (message.role === 'user') {
      const parts = [];
      for (const part of message.content) {
        if (part.type === 'text') {
          parts.push({
            type: 'input_text',
            text: part.text
          });
        } else if (part.type === 'file') {
          const mime = part.mediaType || part.mimeType || 'application/octet-stream';
          if (mime.startsWith('image/')) {
            parts.push({
              type: 'input_image',
              image_url: toDataUri(part.data, mime)
            });
          } else {
            parts.push({
              type: 'input_file',
              filename: part.filename || 'attachment',
              file_data: toDataUri(part.data, mime)
            });
          }
        }
      }
      items.push({
        role: 'user',
        content: parts
      });
      continue;
    }

    if (message.role === 'assistant') {
      const textParts = [];
      const toolCalls = [];
      for (const part of message.content) {
        if (part.type === 'text') {
          textParts.push({
            type: 'output_text',
            text: part.text
          });
        } else if (part.type === 'tool-call') {
          toolCalls.push({
            type: 'function_call',
            call_id: part.toolCallId,
            name: part.toolName,
            namespace: LOCAL_TOOL_NAMESPACE,
            arguments: typeof part.input === 'string' ? part.input : JSON.stringify(part.input)
          });
        }
      }
      if (textParts.length > 0) {
        items.push({
          role: 'assistant',
          content: textParts
        });
      }
      for (const call of toolCalls) {
        items.push(call);
      }
      continue;
    }

    if (message.role === 'tool') {
      for (const part of message.content) {
        if (part.type === 'tool-result') {
          items.push({
            type: 'function_call_output',
            call_id: part.toolCallId,
            output: serializeToolResult(part)
          });
        }
      }
    }
  }

  return items;
}

/**
 * Translate AI SDK tool definitions into Responses API tools format.
 * @param {Array<Object>} tools - AI SDK tools array.
 * @param {boolean} [enableNativeWebSearch] - Whether to include native web search tool.
 * @returns {Array<Object>|undefined}
 */
function translateToolsToResponsesFormat(tools, enableNativeWebSearch = false) {
  const result = [];

  if (enableNativeWebSearch) {
    result.push({
      type: 'web_search'
    });
  }

  if (Array.isArray(tools)) {
    const localTools = [];
    for (const t of tools) {
      if (t.type === 'function') {
        localTools.push({
          type: 'function',
          name: t.name,
          description: t.description || '',
          parameters: t.inputSchema || t.parameters || {},
          ...(typeof t.strict === 'boolean' ? { strict: t.strict } : {})
        });
      }
    }
    if (localTools.length) result.push({ type: 'namespace', name: LOCAL_TOOL_NAMESPACE, description: 'Local tools provided by ActionSight.', tools: localTools });
  }

  return result.length > 0 ? result : undefined;
}

/**
 * Parse an incoming SSE chunk buffer into distinct event objects.
 * @param {string} buffer - Raw chunk text.
 * @returns {{events: Array<{type: string, data: Object}>, rest: string}}
 */
function parseSseEvents(buffer) {
  const events = [];
  const delimiter = /\r?\n\r?\n/g;
  let offset = 0;
  for (let match; (match = delimiter.exec(buffer)) !== null;) {
    let currentEvent = 'message';
    const dataLines = [];
    for (const line of buffer.slice(offset, match.index).split(/\r?\n/)) {
      if (line.startsWith('event:')) currentEvent = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    offset = delimiter.lastIndex;
    if (dataLines.length) {
      try {
        const data = JSON.parse(dataLines.join('\n'));
        events.push({ type: data.type || currentEvent, data });
      } catch {
        continue;
      }
    }
  }
  return { events, rest: buffer.slice(offset) };
}

/** Translate reasoning summaries and legacy reasoning text into independent SDK stream parts. */
function createReasoningStreamHandler(controller) {
  const activeParts = new Set();
  const deltaTypes = new Set(['response.reasoning_summary_text.delta', 'response.reasoning_text.delta', 'response.reasoning.delta']);
  const doneTypes = new Set(['response.reasoning_summary_text.done', 'response.reasoning_summary_part.done', 'response.reasoning_text.done']);
  return {
    /** Route each reasoning item's summary index without mixing it into answer text. */
    handle(type, data) {
      if (!deltaTypes.has(type) && !doneTypes.has(type)) return false;
      const isSummary = type.startsWith('response.reasoning_summary_');
      const id = `${isSummary ? 'summary' : 'reasoning'}-${data.item_id || 'output'}-${isSummary ? (data.summary_index ?? 0) : (data.content_index ?? 0)}`;
      if (deltaTypes.has(type)) {
        if (!activeParts.has(id)) {
          activeParts.add(id);
          controller.enqueue({ type: 'reasoning-start', id });
        }
        controller.enqueue({ type: 'reasoning-delta', id, delta: data.delta || '' });
      } else if (activeParts.delete(id)) {
        controller.enqueue({ type: 'reasoning-end', id });
      }
      return true;
    },
    /** Close reasoning items when a response completes or the transport ends. */
    finish() {
      for (const id of activeParts) controller.enqueue({ type: 'reasoning-end', id });
      activeParts.clear();
    }
  };
}

/**
 * Implementation of LanguageModelV3 for the ChatGPT Responses API.
 */
class ChatGptLanguageModel {
  /**
   * @param {string} modelId - Model slug.
   * @param {Object} options
   * @param {Function} options.getAccessToken - Function returning fresh access token.
   * @param {boolean} [options.enableNativeWebSearch] - Expose native web search preview tool.
   * @param {Function} [options.fetchFn] - Custom fetch for testing.
   */
  constructor(modelId, { getAccessToken, enableNativeWebSearch = false, fetchFn = globalThis.fetch }) {
    this.specificationVersion = 'v3';
    this.provider = 'chatgpt';
    this.modelId = modelId;
    this.defaultObjectGenerationMode = 'tool';
    this.supportsImageUrls = true;

    this.getAccessToken = getAccessToken;
    this.enableNativeWebSearch = enableNativeWebSearch;
    this.fetchFn = fetchFn;
  }

  /**
   * Stream completion using the ChatGPT Responses API.
   * @param {Object} options - LanguageModelV3CallOptions.
   * @returns {Promise<{stream: ReadableStream, rawCall: Object}>}
   */
  async doStream(options) {
    const accessToken = await this.getAccessToken();
    const input = translatePromptToResponsesInput(options.prompt);
    const tools = translateToolsToResponsesFormat(options.tools, this.enableNativeWebSearch);
    const warnings = getUnsupportedSettingWarnings(options);

    const body = {
      model: this.modelId,
      store: false,
      stream: true,
      input,
      reasoning: { summary: 'auto' }
    };

    const configuredEffort = options.providerOptions?.chatgpt?.reasoningEffort;
    const effort = typeof configuredEffort === 'string' ? configuredEffort.trim().toLowerCase() : '';
    if (effort && effort !== 'none') body.reasoning.effort = effort;

    if (tools) {
      body.tools = tools;
    }

    const requestSignal = options.abortSignal;

    const response = await this.fetchFn(OPENAI_RESPONSES_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream'
      },
      body: JSON.stringify(body),
      signal: requestSignal
    });

    if (!response.ok) {
      const rawText = await response.text().catch(() => '');
      throw new Error(`ChatGPT Responses API error ${response.status}: ${rawText}`);
    }

    let buffer = '';
    const textId = 'text-output-1';
    let textStarted = false;
    const activeToolInputs = new Set();
    const toolItems = new Map();
    const completedToolIds = new Set();
    const completedToolCalls = [];

    const stream = new ReadableStream({
      async start(controller) {
        controller.enqueue({ type: 'stream-start', warnings });
        const reasoning = createReasoningStreamHandler(controller);

        const reader = response.body.getReader();
        const decoder = new TextDecoder();

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const { events, rest } = parseSseEvents(buffer);
            buffer = rest;

            for (const { type, data } of events) {
              if (options.includeRawChunks && (
                type === 'response.web_search_call.searching'
                || type === 'response.web_search_call.completed'
                || (type === 'response.output_item.done' && data.item?.type === 'web_search_call')
              )) {
                controller.enqueue({
                  type: 'raw',
                  rawValue: { type, item_id: data.item_id || data.item?.id }
                });
              }
              if (reasoning.handle(type, data)) continue;
              if (type === 'response.output_text.delta' || type === 'response.text.delta') {
                const delta = data.delta || '';
                if (!textStarted) {
                  textStarted = true;
                  controller.enqueue({ type: 'text-start', id: textId });
                }
                controller.enqueue({ type: 'text-delta', id: textId, delta });
              } else if (type === 'response.output_text.annotation.added' || type === 'response.annotation.added') {
                const annotation = data.annotation || data;
                if (annotation && typeof annotation.url === 'string' && annotation.url.trim().length > 0) {
                  controller.enqueue({
                    type: 'source',
                    sourceType: 'url',
                    id: annotation.url.trim(),
                    url: annotation.url.trim(),
                    title: annotation.title || annotation.text || ''
                  });
                }
              } else if (type === 'response.output_item.added' && data.item?.type === 'function_call') {
                const item = data.item;
                toolItems.set(item.id, item);
                if (!activeToolInputs.has(item.call_id)) {
                  activeToolInputs.add(item.call_id);
                  controller.enqueue({ type: 'tool-input-start', id: item.call_id, toolName: item.name });
                }
              } else if (type === 'response.function_call_arguments.delta') {
                const item = toolItems.get(data.item_id);
                const callId = item?.call_id || data.call_id || data.item_id || 'call-1';
                const toolName = item?.name || data.name || 'tool';
                if (!activeToolInputs.has(callId)) {
                  activeToolInputs.add(callId);
                  controller.enqueue({
                    type: 'tool-input-start',
                    id: callId,
                    toolName
                  });
                }
                controller.enqueue({
                  type: 'tool-input-delta',
                  id: callId,
                  delta: data.delta || ''
                });
              } else if (type === 'response.function_call_arguments.done' || type === 'response.output_item.done') {
                const trackedItem = toolItems.get(data.item_id);
                const item = data.item || (trackedItem ? { ...trackedItem, arguments: data.arguments } : data);
                if (item.type === 'function_call') {
                  const callId = item.call_id || item.id || 'call-1';
                  if (completedToolIds.has(callId)) continue;
                  if (item.namespace && item.namespace !== LOCAL_TOOL_NAMESPACE) throw new Error('Unexpected ChatGPT tool namespace.');
                  completedToolIds.add(callId);
                  if (activeToolInputs.has(callId)) {
                    controller.enqueue({ type: 'tool-input-end', id: callId });
                    activeToolInputs.delete(callId);
                  }
                  const callPayload = {
                    type: 'tool-call',
                    toolCallId: callId,
                    toolName: item.name,
                    input: typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments || {})
                  };
                  completedToolCalls.push(callPayload);
                  controller.enqueue(callPayload);
                }
              } else if (type === 'response.completed') {
                reasoning.finish();
                if (textStarted) {
                  controller.enqueue({ type: 'text-end', id: textId });
                  textStarted = false;
                }

                const usage = data.response?.usage || {};
                const finishReason = completedToolCalls.length > 0 ? 'tool-calls' : 'stop';

                controller.enqueue({
                  type: 'finish',
                  finishReason: { unified: finishReason, raw: 'completed' },
                  usage: {
                    inputTokens: {
                      total: usage.input_tokens || 0,
                      noCache: undefined,
                      cacheRead: usage.input_tokens_details?.cached_tokens ?? undefined,
                      cacheWrite: undefined
                    },
                    outputTokens: {
                      total: usage.output_tokens || 0,
                      text: undefined,
                      reasoning: usage.output_tokens_details?.reasoning_tokens ?? undefined
                    },
                    totalTokens: usage.total_tokens || 0
                  }
                });
                controller.close();
                return;
              } else if (type === 'response.failed' || type === 'error') {
                const errDetail = data.error?.message || data.response?.error?.message || 'ChatGPT stream failed';
                controller.enqueue({
                  type: 'error',
                  error: new Error(errDetail)
                });
                controller.close();
                return;
              }
            }
          }

          reasoning.finish();
          if (textStarted) {
            controller.enqueue({ type: 'text-end', id: textId });
          }

          controller.enqueue({
            type: 'finish',
            finishReason: { unified: completedToolCalls.length > 0 ? 'tool-calls' : 'stop', raw: undefined },
            usage: { inputTokens: { total: 0 }, outputTokens: { total: 0 }, totalTokens: 0 }
          });
          controller.close();
        } catch (err) {
          controller.enqueue({ type: 'error', error: err });
          controller.close();
        }
      }
    });

    return {
      stream,
      rawCall: { rawPrompt: options.prompt, rawSettings: body }
    };
  }

  /**
   * Execute non-streaming completion by collecting stream chunks.
   * @param {Object} options - LanguageModelV3CallOptions.
   * @returns {Promise<Object>}
   */
  async doGenerate(options) {
    const { stream, rawCall } = await this.doStream(options);
    const reader = stream.getReader();

    let text = '';
    let warnings = [];
    const toolCalls = [];
    let finishReason = { unified: 'stop', raw: undefined };
    let usage = { inputTokens: { total: 0 }, outputTokens: { total: 0 }, totalTokens: 0 };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      if (value.type === 'stream-start') {
        warnings = value.warnings;
      } else if (value.type === 'text-delta') {
        text += value.delta;
      } else if (value.type === 'tool-call') {
        toolCalls.push(value);
      } else if (value.type === 'finish') {
        finishReason = value.finishReason;
        usage = value.usage;
      } else if (value.type === 'error') {
        throw value.error;
      }
    }

    const content = [];
    if (text) {
      content.push({ type: 'text', text });
    }
    for (const call of toolCalls) {
      content.push(call);
    }

    return {
      content,
      finishReason,
      usage,
      warnings,
      rawCall
    };
  }
}

/**
 * Create a ChatGPT AI SDK provider factory.
 * @param {Object} options
 * @param {Function} options.getAccessToken - Function returning valid access token.
 * @param {Function} [options.fetchFn] - Custom fetch implementation for testing.
 * @returns {Function} Model factory: (slug, settings) => ChatGptLanguageModel.
 */
function createChatGptProvider({ getAccessToken, fetchFn = globalThis.fetch }) {
  return function chatGptModelFactory(slug, settings = {}) {
    return new ChatGptLanguageModel(slug, {
      getAccessToken,
      enableNativeWebSearch: Boolean(settings.enableNativeWebSearch),
      fetchFn
    });
  };
}

module.exports = {
  OPENAI_RESPONSES_URL,
  toDataUri,
  translatePromptToResponsesInput,
  translateToolsToResponsesFormat,
  parseSseEvents,
  ChatGptLanguageModel,
  createChatGptProvider
};
