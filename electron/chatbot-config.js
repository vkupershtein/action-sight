const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const DEFAULT_CONFIG_RELATIVE_PATH = path.join('src', 'renderer', 'config', 'chatbots.json');
const CACHE_FILE_NAME = 'chatbot-config-cache.json';
const REFRESH_INTERVAL_MS = 12 * 60 * 60 * 1000; // 12 hours
const FETCH_TIMEOUT_MS = 10000;

class ChatbotConfigManager {
  constructor({ onConfigUpdated } = {}) {
    this.defaultConfig = null;
    this.cachedConfig = null;
    this.activeConfig = null;
    this.refreshTimer = null;
    this.remoteUrl = null;
    this.onConfigUpdated = onConfigUpdated || null;
  }

  init() {
    this.remoteUrl = this.parseRemoteUrl(process.argv);
    this.loadDefaultConfig();
    this.loadCachedConfig();
    this.updateActiveConfig(this.cachedConfig ? 'cache' : 'default');

    if (this.remoteUrl) {
      console.log('[ChatbotConfig] Remote updates enabled:', this.remoteUrl);
      void this.fetchRemoteConfig();
      this.startRefreshTimer();
    } else {
      console.log('[ChatbotConfig] Remote updates disabled (no --chatbot-config-url provided)');
    }

    return this.activeConfig;
  }

  getConfig() {
    if (!this.activeConfig) {
      this.loadDefaultConfig();
      this.loadCachedConfig();
      this.activeConfig = this.mergeConfig(this.defaultConfig, this.cachedConfig);
    }
    return this.activeConfig;
  }

  parseRemoteUrl(argv) {
    const arg = argv.find((item) => item.startsWith('--chatbot-config-url='));
    if (!arg) return null;
    return arg.split('=')[1] || null;
  }

  validateConfig(config) {
    if (!config || typeof config !== 'object') return false;
    if (!config.chatbots || typeof config.chatbots !== 'object') return false;
    return true;
  }

  mergeConfig(baseConfig, overrideConfig) {
    const base = baseConfig && typeof baseConfig === 'object' ? baseConfig : {};
    const override = overrideConfig && typeof overrideConfig === 'object' ? overrideConfig : {};

    const mergedChatbots = { ...(base.chatbots || {}) };
    if (override.chatbots && typeof override.chatbots === 'object') {
      Object.entries(override.chatbots).forEach(([key, value]) => {
        const baseEntry = mergedChatbots[key] || {};
        mergedChatbots[key] = {
          ...baseEntry,
          ...value
        };
      });
    }

    return {
      ...base,
      ...override,
      chatbots: mergedChatbots
    };
  }

  loadJsonFile(filePath) {
    try {
      if (!fs.existsSync(filePath)) return null;
      const raw = fs.readFileSync(filePath, 'utf-8');
      return JSON.parse(raw);
    } catch (error) {
      console.warn('[ChatbotConfig] Failed to read JSON file:', filePath, error?.message || error);
      return null;
    }
  }

  getDefaultConfigPath() {
    return path.join(app.getAppPath(), DEFAULT_CONFIG_RELATIVE_PATH);
  }

  getCachePath() {
    return path.join(app.getPath('userData'), CACHE_FILE_NAME);
  }

  loadDefaultConfig() {
    const filePath = this.getDefaultConfigPath();
    const loaded = this.loadJsonFile(filePath);
    if (!loaded || !this.validateConfig(loaded)) {
      console.warn('[ChatbotConfig] Default config missing or invalid:', filePath);
      this.defaultConfig = { version: 0, chatbots: {} };
      return;
    }
    this.defaultConfig = loaded;
  }

  loadCachedConfig() {
    const filePath = this.getCachePath();
    const loaded = this.loadJsonFile(filePath);
    if (!loaded || !this.validateConfig(loaded)) {
      this.cachedConfig = null;
      return;
    }
    this.cachedConfig = loaded;
  }

  updateActiveConfig(source = 'default') {
    this.activeConfig = this.mergeConfig(this.defaultConfig, this.cachedConfig);
    if (this.onConfigUpdated) {
      this.onConfigUpdated(this.activeConfig, { source, remoteUrl: this.remoteUrl });
    }
  }

  async fetchRemoteConfig() {
    if (!this.remoteUrl) {
      return { success: false, error: 'remote-url-not-set' };
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const response = await fetch(this.remoteUrl, { method: 'GET', signal: controller.signal });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const payload = await response.json();
      if (!this.validateConfig(payload)) {
        throw new Error('Invalid config schema');
      }

      this.cachedConfig = payload;
      fs.writeFileSync(this.getCachePath(), JSON.stringify(payload, null, 2), 'utf-8');
      this.updateActiveConfig('remote');
      console.log('[ChatbotConfig] Remote config updated from', this.remoteUrl);
      return { success: true };
    } catch (error) {
      if (error?.name === 'AbortError') {
        console.warn('[ChatbotConfig] Remote config fetch timed out');
      } else {
        console.warn('[ChatbotConfig] Remote config fetch failed:', error?.message || error);
      }
      return { success: false, error: error?.message || String(error) };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  startRefreshTimer() {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
    }
    this.refreshTimer = setInterval(() => {
      void this.fetchRemoteConfig();
    }, REFRESH_INTERVAL_MS);
  }
}

let instance = null;

function initChatbotConfigManager(options = {}) {
  if (!instance) {
    instance = new ChatbotConfigManager(options);
  } else if (options?.onConfigUpdated) {
    instance.onConfigUpdated = options.onConfigUpdated;
  }
  return instance.init();
}

function getChatbotConfig() {
  if (!instance) {
    instance = new ChatbotConfigManager();
  }
  return instance.getConfig();
}

module.exports = {
  ChatbotConfigManager,
  initChatbotConfigManager,
  getChatbotConfig
};
