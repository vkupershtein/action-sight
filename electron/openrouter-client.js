const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';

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
 * Extract a readable error message from an OpenRouter error payload.
 * @param {Object|null} payload - Parsed response payload.
 * @returns {string}
 */
function extractOpenRouterErrorDetail(payload) {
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
 * @param {number} status - HTTP status code.
 * @param {string} text - Raw response body.
 * @returns {string}
 */
function buildOpenRouterHttpErrorMessage(status, text) {
  const payload = parseJsonSafely(text);
  const detail = extractOpenRouterErrorDetail(payload);
  if (detail) {
    return `OpenRouter error ${status}: ${detail}`;
  }

  const fallback = typeof text === 'string' ? text.trim() : '';
  if (fallback) {
    return `OpenRouter error ${status}: ${fallback}`;
  }

  return `OpenRouter error ${status}`;
}

function buildHeaders(apiKey) {
  return {
    'Authorization': `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    'X-Title': 'PromptCatcher',
    'HTTP-Referer': 'https://promptcatcher.local'
  };
}

function normalizeMessages(messages) {
  if (!Array.isArray(messages)) return [];

  return messages
    .filter((message) => message && typeof message === 'object')
    .map((message) => ({
      role: typeof message.role === 'string' ? message.role : '',
      content: normalizeMessageContent(message.content)
    }))
    .filter((message) => ['system', 'user', 'assistant'].includes(message.role) && hasMessageContent(message.content));
}

function normalizeMessageContent(content) {
  if (typeof content === 'string') {
    return content;
  }

  if (!Array.isArray(content)) {
    return '';
  }

  const normalized = content
    .map((part) => normalizeContentPart(part))
    .filter(Boolean);

  return normalized;
}

function normalizeContentPart(part) {
  if (!part || typeof part !== 'object') return null;

  if (part.type === 'text' && typeof part.text === 'string' && part.text.trim().length > 0) {
    return { type: 'text', text: part.text };
  }

  if (part.type === 'image_url' && part.image_url?.url) {
    return {
      type: 'image_url',
      image_url: { url: String(part.image_url.url) }
    };
  }

  if (part.type === 'file' && part.file?.file_data) {
    return {
      type: 'file',
      file: {
        file_data: String(part.file.file_data),
        ...(part.file.filename ? { filename: String(part.file.filename) } : {})
      }
    };
  }

  return null;
}

function hasMessageContent(content) {
  if (typeof content === 'string') return content.trim().length > 0;
  return Array.isArray(content) && content.length > 0;
}

function normalizeAttachments(attachments) {
  if (!Array.isArray(attachments)) return [];

  return attachments
    .map((part) => normalizeContentPart(part))
    .filter(Boolean)
    .filter((part) => part.type === 'image_url' || part.type === 'file');
}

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

function buildPayload({ model, promptText, messages, attachments, enableWebSearch, temperature, maxTokens }) {
  const normalizedMessages = normalizeMessages(messages);
  const messagesWithAttachments = appendAttachmentsToMessages(
    normalizedMessages.length > 0
      ? normalizedMessages
      : [{ role: 'user', content: promptText }],
    promptText,
    attachments
  );

  const payload = {
    model,
    stream: true,
    messages: messagesWithAttachments
  };

  if (enableWebSearch) {
    payload.plugins = [{ id: 'web' }];
  }

  if (typeof temperature === 'number' && Number.isFinite(temperature)) {
    payload.temperature = temperature;
  }

  if (typeof maxTokens === 'number' && Number.isFinite(maxTokens)) {
    payload.max_tokens = maxTokens;
  }

  return payload;
}

async function streamChatCompletion({ apiKey, model, promptText, messages, attachments, enableWebSearch, temperature, maxTokens, signal, onDelta }) {
  if (!apiKey) {
    throw new Error('Missing OpenRouter API key');
  }

  if (!model) {
    throw new Error('Missing model selection');
  }

  const response = await fetch(OPENROUTER_API_URL, {
    method: 'POST',
    headers: buildHeaders(apiKey),
    body: JSON.stringify(buildPayload({ model, promptText, messages, attachments, enableWebSearch, temperature, maxTokens })),
    signal
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    const message = buildOpenRouterHttpErrorMessage(response.status, text);
    throw new Error(message);
  }

  if (!response.body) {
    throw new Error('OpenRouter response has no body');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullText = '';
  let resolvedModel = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || !line.startsWith('data:')) continue;

      const data = line.slice(5).trim();
      if (data === '[DONE]') {
        return fullText;
      }

      try {
        const payload = JSON.parse(data);
        if (!resolvedModel && payload?.model) {
          resolvedModel = payload.model;
        }
        const delta = payload?.choices?.[0]?.delta?.content
          ?? payload?.choices?.[0]?.message?.content
          ?? '';

        if (delta) {
          fullText += delta;
          if (onDelta) onDelta({ fullText, delta, model: resolvedModel });
        }
      } catch (err) {
        // Ignore malformed SSE chunks to keep streaming alive.
      }
    }
  }

  return { text: fullText, model: resolvedModel };
}

module.exports = {
  streamChatCompletion
};
