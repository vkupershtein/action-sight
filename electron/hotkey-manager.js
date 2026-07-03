const { globalShortcut } = require('electron');

const DEFAULT_GLOBAL_HOTKEY = process.platform === 'darwin' ? 'Control+Space' : 'CommandOrControl+Space';
const GLOBAL_OWNER = 'global';

class HotkeyManager {
  /**
   * @param {Object} options
   * @param {import('./database')} options.db - Database instance
   * @param {(hotkey: string) => void} options.onGlobalHotkeyTriggered - Handler for main shortcut
   * @param {(templateId: number, hotkey: string) => void} options.onTemplateHotkeyTriggered - Handler for template shortcuts
   */
  constructor(options) {
    this.db = options.db;
    this.onGlobalHotkeyTriggered = options.onGlobalHotkeyTriggered;
    this.onTemplateHotkeyTriggered = options.onTemplateHotkeyTriggered;
    this.isSuspended = false;
    this.globalHotkey = null;
    this.templateHotkeys = [];
    this.ownerByHotkey = new Map();
  }

  /**
   * Register all configured hotkeys from persisted state.
   * @returns {{success: boolean, error?: string}}
   */
  syncRegistrations() {
    if (this.isSuspended) {
      this.unregisterAll();
      return { success: true };
    }

    const configuredGlobalHotkey = this.getConfiguredGlobalHotkey();
    const configuredTemplateHotkeys = this.getConfiguredTemplateHotkeys();

    const registrationResult = this.registerSet({
      globalHotkey: configuredGlobalHotkey,
      templateHotkeys: configuredTemplateHotkeys
    });

    if (!registrationResult.success) {
      return registrationResult;
    }

    this.globalHotkey = configuredGlobalHotkey;
    this.templateHotkeys = configuredTemplateHotkeys;
    return { success: true };
  }

  /**
   * Temporarily unregister all shortcuts.
   * @returns {{success: boolean}}
   */
  suspendAll() {
    this.isSuspended = true;
    this.unregisterAll();
    return { success: true };
  }

  /**
   * Re-register all persisted shortcuts.
   * @returns {{success: boolean, error?: string}}
   */
  resumeAll() {
    this.isSuspended = false;
    return this.syncRegistrations();
  }

  /**
   * Update and register the main global shortcut.
   * @param {string} nextHotkey - New accelerator string
   * @returns {{success: boolean, hotkey?: string, error?: string, conflictWith?: string}}
   */
  updateGlobalHotkey(nextHotkey) {
    const normalizedHotkey = this.normalizeHotkey(nextHotkey);
    if (!normalizedHotkey) {
      return { success: false, error: 'Invalid hotkey format' };
    }

    const configuredTemplateHotkeys = this.getConfiguredTemplateHotkeys();
    const conflictingTemplate = configuredTemplateHotkeys.find((item) => item.hotkey === normalizedHotkey);
    if (conflictingTemplate) {
      return {
        success: false,
        error: `Hotkey is already assigned to template "${conflictingTemplate.name}".`,
        conflictWith: `template:${conflictingTemplate.id}`
      };
    }

    const registrationResult = this.registerSet({
      globalHotkey: normalizedHotkey,
      templateHotkeys: configuredTemplateHotkeys
    });
    if (!registrationResult.success) {
      return registrationResult;
    }

    this.db.setSetting('global_hotkey', normalizedHotkey);
    this.globalHotkey = normalizedHotkey;
    this.templateHotkeys = configuredTemplateHotkeys;
    return { success: true, hotkey: normalizedHotkey };
  }

  /**
   * Validate a template hotkey before persisting template changes.
   * @param {Object} params
   * @param {string|null|undefined} params.templateHotkey - New template accelerator
   * @param {number|null} params.templateId - Existing template id for edit mode
   * @returns {{success: boolean, hotkey?: string|null, error?: string, conflictWith?: string}}
   */
  validateTemplateHotkey(params) {
    const normalizedHotkey = this.normalizeHotkey(params?.templateHotkey);
    if (!normalizedHotkey) {
      return { success: true, hotkey: null };
    }

    const templateId = Number.isFinite(Number(params?.templateId)) ? Number(params.templateId) : null;
    const globalHotkey = this.getConfiguredGlobalHotkey();
    if (normalizedHotkey === globalHotkey) {
      return {
        success: false,
        error: 'Hotkey conflicts with the main global hotkey.',
        conflictWith: GLOBAL_OWNER
      };
    }

    const configuredTemplateHotkeys = this.getConfiguredTemplateHotkeys();
    const conflictingTemplate = configuredTemplateHotkeys.find((item) => {
      if (templateId && item.id === templateId) return false;
      return item.hotkey === normalizedHotkey;
    });

    if (conflictingTemplate) {
      return {
        success: false,
        error: `Hotkey is already assigned to template "${conflictingTemplate.name}".`,
        conflictWith: `template:${conflictingTemplate.id}`
      };
    }

    const sameTemplateCurrent = configuredTemplateHotkeys.find((item) => item.id === templateId);
    if (sameTemplateCurrent && sameTemplateCurrent.hotkey === normalizedHotkey) {
      return { success: true, hotkey: normalizedHotkey };
    }

    if (!this.probeAvailability(normalizedHotkey)) {
      return {
        success: false,
        error: 'Failed to register hotkey. It may already be in use by another application.'
      };
    }

    return { success: true, hotkey: normalizedHotkey };
  }

  /**
   * Unregister all currently active hotkeys.
   * @returns {void}
   */
  unregisterAll() {
    globalShortcut.unregisterAll();
    this.ownerByHotkey.clear();
  }

  /**
   * Normalize a hotkey value to a non-empty string.
   * @param {string|null|undefined} hotkey
   * @returns {string|null}
   */
  normalizeHotkey(hotkey) {
    if (typeof hotkey !== 'string') return null;
    const trimmed = hotkey.trim();
    if (process.platform === 'darwin' && trimmed === 'CommandOrControl+Space') {
      return 'Control+Space';
    }
    return trimmed.length > 0 ? trimmed : null;
  }

  /**
   * Load main global hotkey from persisted settings.
   * @returns {string}
   */
  getConfiguredGlobalHotkey() {
    return this.normalizeHotkey(this.db.getSetting('global_hotkey')) || DEFAULT_GLOBAL_HOTKEY;
  }

  /**
   * Load all templates with assigned hotkeys.
   * @returns {Array<{id: number, name: string, hotkey: string}>}
   */
  getConfiguredTemplateHotkeys() {
    const templates = this.db.getAllTemplates();
    return templates
      .map((template) => ({
        id: Number(template.id),
        name: template.name || `Template ${template.id}`,
        hotkey: this.normalizeHotkey(template.templateHotkey ?? template.template_hotkey)
      }))
      .filter((item) => Number.isFinite(item.id) && item.hotkey);
  }

  /**
   * Register a full set of global and template hotkeys.
   * @param {Object} params
   * @param {string} params.globalHotkey - Main accelerator
   * @param {Array<{id: number, name: string, hotkey: string}>} params.templateHotkeys - Template accelerators
   * @returns {{success: boolean, error?: string, conflictWith?: string}}
   */
  registerSet(params) {
    const globalHotkey = this.normalizeHotkey(params?.globalHotkey) || DEFAULT_GLOBAL_HOTKEY;
    const templateHotkeys = Array.isArray(params?.templateHotkeys) ? params.templateHotkeys : [];
    this.unregisterAll();

    if (!globalShortcut.register(globalHotkey, () => this.onGlobalHotkeyTriggered(globalHotkey))) {
      return {
        success: false,
        error: 'Failed to register hotkey. It may already be in use by another application.'
      };
    }
    this.ownerByHotkey.set(globalHotkey, GLOBAL_OWNER);

    for (const templateHotkey of templateHotkeys) {
      if (!templateHotkey?.hotkey) continue;

      if (templateHotkey.hotkey === globalHotkey) {
        this.unregisterAll();
        return {
          success: false,
          error: `Hotkey conflict: template "${templateHotkey.name}" uses the main global hotkey.`,
          conflictWith: `template:${templateHotkey.id}`
        };
      }

      if (this.ownerByHotkey.has(templateHotkey.hotkey)) {
        this.unregisterAll();
        return {
          success: false,
          error: `Hotkey conflict: template "${templateHotkey.name}" shares a shortcut with another template.`,
          conflictWith: `template:${templateHotkey.id}`
        };
      }

      const registered = globalShortcut.register(
        templateHotkey.hotkey,
        () => this.onTemplateHotkeyTriggered(templateHotkey.id, templateHotkey.hotkey)
      );

      if (!registered) {
        this.unregisterAll();
        return {
          success: false,
          error: `Failed to register template hotkey for "${templateHotkey.name}". It may already be in use by another application.`,
          conflictWith: `template:${templateHotkey.id}`
        };
      }

      this.ownerByHotkey.set(templateHotkey.hotkey, `template:${templateHotkey.id}`);
    }

    return { success: true };
  }

  /**
   * Probe whether a hotkey can be registered at the OS level.
   * @param {string} hotkey - Accelerator to test
   * @returns {boolean}
   */
  probeAvailability(hotkey) {
    const registered = globalShortcut.register(hotkey, () => {});
    if (registered) {
      globalShortcut.unregister(hotkey);
    }
    return registered;
  }
}

module.exports = HotkeyManager;

