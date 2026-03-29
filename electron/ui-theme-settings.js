const SETTINGS_KEYS = {
  UI_THEME: 'ui_theme'
};

const DEFAULT_THEME = 'light';
const ALLOWED_THEMES = new Set(['light', 'dark']);

/**
 * Normalize a raw theme value to one of the allowed values.
 * @param {unknown} value - Raw persisted or incoming theme value.
 * @returns {'light'|'dark'|null}
 */
function normalizeAppTheme(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (!ALLOWED_THEMES.has(normalized)) return null;
  return normalized;
}

/**
 * Read the effective app theme from settings storage.
 * @param {object} db - Database adapter.
 * @returns {'light'|'dark'}
 */
function getAppTheme(db) {
  const persistedTheme = normalizeAppTheme(db?.getSetting(SETTINGS_KEYS.UI_THEME));
  return persistedTheme || DEFAULT_THEME;
}

/**
 * Persist one validated app theme in settings storage.
 * @param {object} db - Database adapter.
 * @param {unknown} theme - Theme candidate to persist.
 * @returns {{success: boolean, theme?: 'light'|'dark', error?: string}}
 */
function setAppTheme(db, theme) {
  const normalizedTheme = normalizeAppTheme(theme);
  if (!normalizedTheme) {
    return { success: false, error: 'Theme must be either "light" or "dark".' };
  }

  db?.setSetting(SETTINGS_KEYS.UI_THEME, normalizedTheme);
  return { success: true, theme: normalizedTheme };
}

/**
 * Ensure theme setting exists in storage for migration and deterministic startup behavior.
 * @param {object} db - Database adapter.
 * @returns {'light'|'dark'}
 */
function initializeAppThemeSetting(db) {
  const persistedTheme = normalizeAppTheme(db?.getSetting(SETTINGS_KEYS.UI_THEME));
  if (persistedTheme) {
    return persistedTheme;
  }

  db?.setSetting(SETTINGS_KEYS.UI_THEME, DEFAULT_THEME);
  return DEFAULT_THEME;
}

module.exports = {
  SETTINGS_KEYS,
  DEFAULT_THEME,
  getAppTheme,
  setAppTheme,
  initializeAppThemeSetting
};
