/**
 * Normalize a raw theme value to one supported renderer theme.
 * @param {unknown} value - Theme candidate.
 * @returns {'light'|'dark'}
 */
export function normalizeTheme(value) {
  return value === 'dark' ? 'dark' : 'light';
}

/**
 * Apply one theme to the current renderer document.
 * @param {unknown} theme - Theme candidate.
 * @returns {'light'|'dark'}
 */
export function applyThemeToDocument(theme) {
  const normalizedTheme = normalizeTheme(theme);
  document.documentElement.dataset.theme = normalizedTheme;
  return normalizedTheme;
}

/**
 * Load persisted theme from main process and apply it to the current renderer.
 * @returns {Promise<'light'|'dark'>}
 */
export async function loadAndApplyTheme() {
  try {
    const theme = await window.electronAPI.getAppTheme();
    return applyThemeToDocument(theme);
  } catch (error) {
    return applyThemeToDocument('light');
  }
}

/**
 * Subscribe to main-process theme change broadcasts for live updates.
 * @returns {void}
 */
export function subscribeToThemeChanges() {
  if (!window.electronAPI?.onAppThemeChanged) return;
  window.electronAPI.onAppThemeChanged((theme) => {
    applyThemeToDocument(theme);
  });
}
