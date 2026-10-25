const fs = require('node:fs');
const path = require('node:path');

/** Resolve and validate the required project support checkout URL. */
function resolveSupportConfig(env = process.env, embedded = {}) {
  const checkoutUrl = String(env.POLAR_CHECKOUT_URL ?? embedded.checkoutUrl ?? '').trim();
  if (!checkoutUrl) {
    throw new Error('POLAR_CHECKOUT_URL is required; application startup aborted.');
  }

  let url;
  try {
    url = new URL(checkoutUrl);
  } catch {
    throw new Error('POLAR_CHECKOUT_URL must be a valid HTTPS URL; application startup aborted.');
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('POLAR_CHECKOUT_URL must be a valid HTTPS URL without credentials; application startup aborted.');
  }
  return { checkoutUrl };
}

/** Read the support resource embedded by the app build. */
function readEmbeddedSupportConfig(configPath) {
  if (!fs.existsSync(configPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf8')) || {};
  } catch {
    throw new Error('Cannot read polar-config.json; rebuild with POLAR_CHECKOUT_URL configured.');
  }
}

/** Load support configuration from the environment or the packaged resource. */
function loadSupportConfig({ env = process.env, isPackaged = false, resourcesPath = process.resourcesPath, cwd = process.cwd() } = {}) {
  if (env.POLAR_CHECKOUT_URL !== undefined) return resolveSupportConfig(env);
  const configPath = isPackaged
    ? path.join(resourcesPath, 'polar-config.json')
    : path.join(cwd, 'build', 'polar-config.json');
  return resolveSupportConfig(env, readEmbeddedSupportConfig(configPath));
}

module.exports = { resolveSupportConfig, loadSupportConfig };
