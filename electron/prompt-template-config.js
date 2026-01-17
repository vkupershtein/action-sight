const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const DEFAULT_CATALOG_RELATIVE_PATH = path.join('src', 'renderer', 'config', 'prompt-templates.json');
const CACHE_FILE_NAME = 'prompt-template-catalog-cache.json';
const REFRESH_INTERVAL_MS = 12 * 60 * 60 * 1000; // 12 hours
const FETCH_TIMEOUT_MS = 10000;

class PromptTemplateConfigManager {
  constructor({ onConfigUpdated } = {}) {
    this.defaultCatalog = null;
    this.cachedCatalog = null;
    this.activeCatalog = null;
    this.refreshTimer = null;
    this.remoteUrl = null;
    this.onConfigUpdated = onConfigUpdated || null;
  }

  init() {
    this.remoteUrl = this.parseRemoteUrl(process.argv);
    this.loadDefaultCatalog();
    this.loadCachedCatalog();
    this.updateActiveCatalog(this.cachedCatalog ? 'cache' : 'default');

    if (this.remoteUrl) {
      console.log('[PromptTemplateCatalog] Remote updates enabled:', this.remoteUrl);
      void this.fetchRemoteCatalog();
      this.startRefreshTimer();
    } else {
      console.log('[PromptTemplateCatalog] Remote updates disabled (no --prompt-template-url provided)');
    }

    return this.activeCatalog;
  }

  getCatalog() {
    if (!this.activeCatalog) {
      this.loadDefaultCatalog();
      this.loadCachedCatalog();
      this.activeCatalog = this.mergeCatalog(this.defaultCatalog, this.cachedCatalog);
    }
    return this.activeCatalog;
  }

  parseRemoteUrl(argv) {
    const arg = argv.find((item) => item.startsWith('--prompt-template-url='));
    if (!arg) return null;
    return arg.split('=')[1] || null;
  }

  validateCatalog(catalog) {
    if (!catalog || typeof catalog !== 'object') return false;
    if (!Array.isArray(catalog.templates)) return false;
    return true;
  }

  mergeCatalog(baseCatalog, overrideCatalog) {
    const base = baseCatalog && typeof baseCatalog === 'object' ? baseCatalog : {};
    const override = overrideCatalog && typeof overrideCatalog === 'object' ? overrideCatalog : {};

    const templates = Array.isArray(override.templates)
      ? override.templates
      : (Array.isArray(base.templates) ? base.templates : []);

    const categories = Array.isArray(override.categories)
      ? override.categories
      : (Array.isArray(base.categories) ? base.categories : []);

    return {
      ...base,
      ...override,
      templates,
      categories
    };
  }

  loadJsonFile(filePath) {
    try {
      if (!fs.existsSync(filePath)) return null;
      const raw = fs.readFileSync(filePath, 'utf-8');
      return JSON.parse(raw);
    } catch (error) {
      console.warn('[PromptTemplateCatalog] Failed to read JSON file:', filePath, error?.message || error);
      return null;
    }
  }

  getDefaultCatalogPath() {
    return path.join(app.getAppPath(), DEFAULT_CATALOG_RELATIVE_PATH);
  }

  getCachePath() {
    return path.join(app.getPath('userData'), CACHE_FILE_NAME);
  }

  loadDefaultCatalog() {
    const filePath = this.getDefaultCatalogPath();
    const loaded = this.loadJsonFile(filePath);
    if (!loaded || !this.validateCatalog(loaded)) {
      console.warn('[PromptTemplateCatalog] Default catalog missing or invalid:', filePath);
      this.defaultCatalog = { version: 0, templates: [], categories: [] };
      return;
    }
    this.defaultCatalog = loaded;
  }

  loadCachedCatalog() {
    const filePath = this.getCachePath();
    const loaded = this.loadJsonFile(filePath);
    if (!loaded || !this.validateCatalog(loaded)) {
      this.cachedCatalog = null;
      return;
    }
    this.cachedCatalog = loaded;
  }

  updateActiveCatalog(source = 'default') {
    this.activeCatalog = this.mergeCatalog(this.defaultCatalog, this.cachedCatalog);
    if (this.onConfigUpdated) {
      this.onConfigUpdated(this.activeCatalog, { source, remoteUrl: this.remoteUrl });
    }
  }

  async fetchRemoteCatalog() {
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
      if (!this.validateCatalog(payload)) {
        throw new Error('Invalid catalog schema');
      }

      this.cachedCatalog = payload;
      fs.writeFileSync(this.getCachePath(), JSON.stringify(payload, null, 2), 'utf-8');
      this.updateActiveCatalog('remote');
      console.log('[PromptTemplateCatalog] Remote catalog updated from', this.remoteUrl);
      return { success: true };
    } catch (error) {
      if (error?.name === 'AbortError') {
        console.warn('[PromptTemplateCatalog] Remote catalog fetch timed out');
      } else {
        console.warn('[PromptTemplateCatalog] Remote catalog fetch failed:', error?.message || error);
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
      void this.fetchRemoteCatalog();
    }, REFRESH_INTERVAL_MS);
  }
}

let instance = null;

function initPromptTemplateCatalogManager(options = {}) {
  if (!instance) {
    instance = new PromptTemplateConfigManager(options);
  } else if (options?.onConfigUpdated) {
    instance.onConfigUpdated = options.onConfigUpdated;
  }
  return instance.init();
}

function getPromptTemplateCatalog() {
  if (!instance) {
    instance = new PromptTemplateConfigManager();
  }
  return instance.getCatalog();
}

module.exports = {
  PromptTemplateConfigManager,
  initPromptTemplateCatalogManager,
  getPromptTemplateCatalog
};
