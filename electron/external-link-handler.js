const { shell } = require('electron');

const TRUSTED_PROTOCOLS = new Set(['http:', 'https:']);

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
  } catch (_error) {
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
    void openUrlInDefaultBrowser(url);
    return { action: 'deny' };
  });

  webContents.on('will-navigate', (event, navigationUrl) => {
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
  attachExternalNavigationGuards
};
