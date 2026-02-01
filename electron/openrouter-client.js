const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';

function buildHeaders(apiKey) {
  return {
    'Authorization': `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    'X-Title': 'PromptCatcher',
    'HTTP-Referer': 'https://promptcatcher.local'
  };
}

function buildPayload({ model, promptText, temperature, maxTokens, allowedModels }) {
  const payload = {
    model,
    stream: true,
    messages: [{ role: 'user', content: promptText }]
  };

  if (typeof temperature === 'number' && Number.isFinite(temperature)) {
    payload.temperature = temperature;
  }

  if (typeof maxTokens === 'number' && Number.isFinite(maxTokens)) {
    payload.max_tokens = maxTokens;
  }

  if (model === 'openrouter/auto' && Array.isArray(allowedModels) && allowedModels.length > 0) {
    payload.plugins = [
      {
        id: 'auto-router',
        allowed_models: allowedModels
      }
    ];
  }

  return payload;
}

async function streamChatCompletion({ apiKey, model, promptText, temperature, maxTokens, allowedModels, signal, onDelta }) {
  if (!apiKey) {
    throw new Error('Missing OpenRouter API key');
  }

  if (!model) {
    throw new Error('Missing model selection');
  }

  const response = await fetch(OPENROUTER_API_URL, {
    method: 'POST',
    headers: buildHeaders(apiKey),
    body: JSON.stringify(buildPayload({ model, promptText, temperature, maxTokens, allowedModels })),
    signal
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    const message = text ? `OpenRouter error ${response.status}: ${text}` : `OpenRouter error ${response.status}`;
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
