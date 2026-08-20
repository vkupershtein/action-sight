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
    const sanitized = this.sanitizeCatalog(catalog);
    return sanitized.templates.length > 0;
  }

  /**
   * Normalize one catalog payload to a safe shape.
   * @param {object} catalog
   * @returns {{version: number, updatedAt: string, categories: string[], templates: object[]}}
   */
  sanitizeCatalog(catalog) {
    const rawTemplates = Array.isArray(catalog?.templates) ? catalog.templates : [];
    const templates = rawTemplates
      .map((item, index) => this.normalizeCatalogTemplate(item, index))
      .filter((item) => item !== null);
    const categories = [...new Set(
      (Array.isArray(catalog?.categories) ? catalog.categories : [])
        .filter((value) => typeof value === 'string' && value.trim().length > 0)
        .map((value) => value.trim())
        .concat(templates.map((item) => item.category).filter(Boolean))
    )];

    return {
      version: Number.isFinite(Number(catalog?.version)) ? Number(catalog.version) : 1,
      updatedAt: typeof catalog?.updatedAt === 'string' ? catalog.updatedAt : new Date().toISOString(),
      categories,
      templates
    };
  }

  /**
   * Normalize one template entry from catalog payload.
   * @param {object} template
   * @param {number} index
   * @returns {object|null}
   */
  normalizeCatalogTemplate(template, index) {
    if (!template || typeof template !== 'object' || Array.isArray(template)) return null;

    const id = typeof template.id === 'string' ? template.id.trim() : '';
    const name = typeof template.name === 'string' ? template.name.trim() : '';
    const prompt = typeof template.prompt === 'string' ? template.prompt.trim() : '';
    if (!id || !name || !prompt) {
      console.warn('[PromptTemplateCatalog] Skipping invalid template entry at index', index);
      return null;
    }

    const category = typeof template.category === 'string' ? template.category.trim() : '';
    const description = typeof template.description === 'string' ? template.description.trim() : '';
    return {
      id,
      name,
      category,
      description,
      prompt,
      allowPreSendInput: Boolean(template.allowPreSendInput ?? template.allow_pre_send_input),
      allowScreenshotInput: Boolean(template.allowScreenshotInput ?? template.allow_screenshot_input),
      enableWebSearch: Boolean(template.enableWebSearch ?? template.enable_web_search ?? template.enableWebFetch ?? template.enable_web_fetch),
      enableWebFetch: Boolean(template.enableWebSearch ?? template.enable_web_search ?? template.enableWebFetch ?? template.enable_web_fetch),
      seedOnFirstLaunch: Boolean(template.seedOnFirstLaunch),
      reasoningEffort: typeof template.reasoningEffort === 'string' && template.reasoningEffort.trim()
        ? template.reasoningEffort.trim()
        : (typeof template.reasoning_effort === 'string' && template.reasoning_effort.trim() ? template.reasoning_effort.trim() : null),
      templateHotkey: typeof template.templateHotkey === 'string'
        ? template.templateHotkey.trim()
        : (typeof template.template_hotkey === 'string' ? template.template_hotkey.trim() : '')
    };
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

    return this.sanitizeCatalog({
      ...base,
      ...override,
      templates,
      categories
    });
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
    this.defaultCatalog = this.sanitizeCatalog(loaded);
  }

  loadCachedCatalog() {
    const filePath = this.getCachePath();
    const loaded = this.loadJsonFile(filePath);
    if (!loaded || !this.validateCatalog(loaded)) {
      this.cachedCatalog = null;
      return;
    }
    this.cachedCatalog = this.sanitizeCatalog(loaded);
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

      const sanitized = this.sanitizeCatalog(payload);
      this.cachedCatalog = sanitized;
      fs.writeFileSync(this.getCachePath(), JSON.stringify(sanitized, null, 2), 'utf-8');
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
