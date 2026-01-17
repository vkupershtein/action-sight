// Chatbot config loader (renderer)

let activeConfig = null;
let lastConfigInfo = null;

function normalizeConfig(config) {
  if (!config || typeof config !== 'object') {
    return { version: 0, chatbots: {} };
  }
  if (!config.chatbots || typeof config.chatbots !== 'object') {
    return { ...config, chatbots: {} };
  }
  return config;
}

function setConfig(config, info = null) {
  activeConfig = normalizeConfig(config);
  lastConfigInfo = info;
}

export async function initChatbotConfig() {
  const config = await window.electronAPI.getChatbotConfig();
  setConfig(config, { source: 'init' });

  if (window.electronAPI.onChatbotConfigUpdated) {
    window.electronAPI.onChatbotConfigUpdated((payload) => {
      if (!payload?.config) return;
      setConfig(payload.config, payload.info || null);
      console.log('[ChatbotConfig] Updated config source:', payload?.info?.source || 'unknown');
    });
  }

  return activeConfig;
}

export function getChatbotConfig() {
  return activeConfig || { version: 0, chatbots: {} };
}

export function getChatbotConfigInfo() {
  return lastConfigInfo;
}
