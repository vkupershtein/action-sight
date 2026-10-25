const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses';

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
          const mime = part.mimeType || 'application/octet-stream';
          if (mime.startsWith('image/')) {
            parts.push({
              type: 'input_image',
              image_url: toDataUri(part.data, mime)
            });
          } else {
            parts.push({
              type: 'input_file',
              filename: part.filename || 'attachment',
              file_data: typeof part.data === 'string' ? part.data : Buffer.from(part.data).toString('base64'),
              mime_type: mime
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
            output: typeof part.result === 'string' ? part.result : JSON.stringify(part.result)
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
      type: 'web_search_preview'
    });
  }

  if (Array.isArray(tools)) {
    for (const t of tools) {
      if (t.type === 'function') {
        result.push({
          type: 'function',
          name: t.name,
          description: t.description || '',
          parameters: t.parameters || {}
        });
      }
    }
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
  const lines = buffer.split(/\r?\n/);
  let currentEvent = 'message';
  let currentData = '';
  let rest = '';

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    if (i === lines.length - 1 && !buffer.endsWith('\n')) {
      rest = line;
      break;
    }

    if (line.startsWith('event:')) {
      currentEvent = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      currentData = line.slice(5).trim();
    } else if (line.trim().length === 0) {
      if (currentData) {
        try {
          const parsed = JSON.parse(currentData);
          const type = parsed.type || currentEvent;
          events.push({ type, data: parsed });
        } catch {
          // Ignore unparseable SSE lines
        }
      }
      currentEvent = 'message';
      currentData = '';
    }
  }

  return { events, rest };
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

    const body = {
      model: this.modelId,
      store: false,
      stream: true,
      input
    };

    if (tools) {
      body.tools = tools;
    }

    if (options.maxOutputTokens) {
      body.max_output_tokens = options.maxOutputTokens;
    }

    if (typeof options.temperature === 'number') {
      body.temperature = options.temperature;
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
    const reasoningId = 'reasoning-output-1';
    let reasoningStarted = false;
    const activeToolInputs = new Set();
    const completedToolCalls = [];

    const stream = new ReadableStream({
      async start(controller) {
        controller.enqueue({ type: 'stream-start', warnings: [] });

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
              } else if (type === 'response.reasoning_text.delta' || type === 'response.reasoning.delta') {
                const delta = data.delta || '';
                if (!reasoningStarted) {
                  reasoningStarted = true;
                  controller.enqueue({ type: 'reasoning-start', id: reasoningId });
                }
                controller.enqueue({ type: 'reasoning-delta', id: reasoningId, delta });
              } else if (type === 'response.function_call_arguments.delta') {
                const callId = data.call_id || data.item_id || 'call-1';
                const toolName = data.name || 'tool';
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
                const item = data.item || data;
                if (item.type === 'function_call') {
                  const callId = item.call_id || item.id || 'call-1';
                  if (activeToolInputs.has(callId)) {
                    controller.enqueue({ type: 'tool-input-end', id: callId });
                    activeToolInputs.delete(callId);
                  }
                  let parsedInput = {};
                  try {
                    parsedInput = typeof item.arguments === 'string' ? JSON.parse(item.arguments) : item.arguments;
                  } catch {
                    parsedInput = { raw: item.arguments };
                  }
                  const callPayload = {
                    type: 'tool-call',
                    toolCallId: callId,
                    toolName: item.name,
                    input: parsedInput
                  };
                  completedToolCalls.push(callPayload);
                  controller.enqueue(callPayload);
                }
              } else if (type === 'response.completed') {
                if (reasoningStarted) {
                  controller.enqueue({ type: 'reasoning-end', id: reasoningId });
                  reasoningStarted = false;
                }
                if (textStarted) {
                  controller.enqueue({ type: 'text-end', id: textId });
                  textStarted = false;
                }

                const usage = data.response?.usage || {};
                const finishReason = completedToolCalls.length > 0 ? 'tool-calls' : 'stop';

                controller.enqueue({
                  type: 'finish',
                  finishReason,
                  usage: {
                    inputTokens: { total: usage.input_tokens || 0 },
                    outputTokens: { total: usage.output_tokens || 0 },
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

          if (reasoningStarted) {
            controller.enqueue({ type: 'reasoning-end', id: reasoningId });
          }
          if (textStarted) {
            controller.enqueue({ type: 'text-end', id: textId });
          }

          controller.enqueue({
            type: 'finish',
            finishReason: completedToolCalls.length > 0 ? 'tool-calls' : 'stop',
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
    const toolCalls = [];
    let finishReason = 'stop';
    let usage = { inputTokens: { total: 0 }, outputTokens: { total: 0 }, totalTokens: 0 };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      if (value.type === 'text-delta') {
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
