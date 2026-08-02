const { shell } = require('electron');

const TRUSTED_PROTOCOLS = new Set(['http:', 'https:']);
const INTERNAL_NAVIGATION_FLAG = '__promptCatcherAllowInternalNavigation';

/**
 * Normalize and validate a URL for external browser handling.
 * @param {string} rawUrl - Raw URL input.
 * @returns {string|null} Normalized URL string when valid and trusted.
 */
function normalizeTrustedExternalUrl(rawUrl) {
  try {
    const url = new URL(String(rawUrl || '').trim());
    if (!TRUSTED_PROTOCOLS.has(url.protocol)) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Open a trusted URL in the default system browser.
 * @param {string} rawUrl - Raw URL input.
 * @returns {Promise<boolean>} True when opened successfully.
 */
async function openUrlInDefaultBrowser(rawUrl) {
  const normalizedUrl = normalizeTrustedExternalUrl(rawUrl);
  if (!normalizedUrl) {
    return false;
  }

  await shell.openExternal(normalizedUrl);
  return true;
}

/**
 * Mark one webContents instance as eligible for in-app top-level navigation.
 * @param {import('electron').WebContents} webContents - Target webContents.
 * @returns {void}
 */
function markWebContentsForInternalNavigation(webContents) {
  if (!webContents) {
    return;
  }

  webContents[INTERNAL_NAVIGATION_FLAG] = true;
}

/**
 * Determine whether one webContents instance should keep navigations in-app.
 * @param {import('electron').WebContents} webContents - Target webContents.
 * @returns {boolean}
 */
function allowsInternalNavigation(webContents) {
  return Boolean(webContents && webContents[INTERNAL_NAVIGATION_FLAG]);
}

/**
 * Attach external navigation guards to a webContents instance.
 * @param {import('electron').WebContents} webContents - Target webContents.
 * @returns {void}
 */
function attachExternalNavigationGuards(webContents) {
  if (!webContents) return;
  if (typeof webContents.setWindowOpenHandler !== 'function') return;
  if (webContents.__promptCatcherExternalNavGuardAttached) return;

  webContents.__promptCatcherExternalNavGuardAttached = true;

  webContents.setWindowOpenHandler(({ url }) => {
    if (allowsInternalNavigation(webContents)) {
      return { action: 'deny' };
    }

    void openUrlInDefaultBrowser(url);
    return { action: 'deny' };
  });

  webContents.on('will-navigate', (event, navigationUrl) => {
    if (allowsInternalNavigation(webContents)) {
      return;
    }

    const normalizedUrl = normalizeTrustedExternalUrl(navigationUrl);
    if (!normalizedUrl) {
      return;
    }

    event.preventDefault();
    void openUrlInDefaultBrowser(normalizedUrl);
  });

  webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
}

module.exports = {
  normalizeTrustedExternalUrl,
  openUrlInDefaultBrowser,
  markWebContentsForInternalNavigation,
  attachExternalNavigationGuards
};
