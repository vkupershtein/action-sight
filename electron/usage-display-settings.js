const USAGE_DISPLAY_SETTINGS_KEYS = {
  SHOW_PER_MESSAGE_USAGE: 'ui_show_per_message_usage',
  SHOW_CONVERSATION_USAGE: 'ui_show_conversation_usage'
};

const DEFAULT_USAGE_DISPLAY_SETTINGS = {
  showPerMessageUsage: true,
  showConversationUsage: true
};

/**
 * Parse a persisted string setting into a boolean flag with a default fallback.
 * @param {unknown} rawValue - Raw setting value from SQLite.
 * @param {boolean} fallback - Default value when unset.
 * @returns {boolean}
 */
function parseBooleanSetting(rawValue, fallback) {
  if (rawValue === 'true') return true;
  if (rawValue === 'false') return false;
  return fallback;
}

/**
 * Read the effective usage and cost display visibility settings from storage.
 * @param {object} db - Database adapter.
 * @returns {{showPerMessageUsage: boolean, showConversationUsage: boolean}}
 */
function getUsageDisplaySettings(db) {
  return {
    showPerMessageUsage: parseBooleanSetting(
      db?.getSetting(USAGE_DISPLAY_SETTINGS_KEYS.SHOW_PER_MESSAGE_USAGE),
      DEFAULT_USAGE_DISPLAY_SETTINGS.showPerMessageUsage
    ),
    showConversationUsage: parseBooleanSetting(
      db?.getSetting(USAGE_DISPLAY_SETTINGS_KEYS.SHOW_CONVERSATION_USAGE),
      DEFAULT_USAGE_DISPLAY_SETTINGS.showConversationUsage
    )
  };
}

/**
 * Persist one or both usage display visibility settings in storage.
 * @param {object} db - Database adapter.
 * @param {object} patch - Partial settings patch containing boolean flags.
 * @returns {{success: true, settings: {showPerMessageUsage: boolean, showConversationUsage: boolean}}}
 */
function setUsageDisplaySettings(db, patch = {}) {
  if (patch && typeof patch.showPerMessageUsage === 'boolean') {
    db?.setSetting(
      USAGE_DISPLAY_SETTINGS_KEYS.SHOW_PER_MESSAGE_USAGE,
      patch.showPerMessageUsage ? 'true' : 'false'
    );
  }
  if (patch && typeof patch.showConversationUsage === 'boolean') {
    db?.setSetting(
      USAGE_DISPLAY_SETTINGS_KEYS.SHOW_CONVERSATION_USAGE,
      patch.showConversationUsage ? 'true' : 'false'
    );
  }
  return {
    success: true,
    settings: getUsageDisplaySettings(db)
  };
}

module.exports = {
  USAGE_DISPLAY_SETTINGS_KEYS,
  DEFAULT_USAGE_DISPLAY_SETTINGS,
  getUsageDisplaySettings,
  setUsageDisplaySettings
};
