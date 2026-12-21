const fs = require('node:fs');
const path = require('node:path');

/** Resolve and validate the optional project support URL without throwing. */
function resolveSupportConfig(env = process.env, embedded = {}, logger = console) {
  const rawCandidate = env.BUYMEACOFFEE_URL !== undefined
    ? String(env.BUYMEACOFFEE_URL ?? '').trim()
    : String(embedded.supportUrl ?? '').trim();

  if (!rawCandidate) {
    return { supportUrl: '' };
  }

  let url;
  try {
    url = new URL(rawCandidate);
  } catch {
    logger?.warn?.('[SupportConfig] BUYMEACOFFEE_URL must be a valid HTTPS URL without credentials; ignoring value.');
    return { supportUrl: '' };
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    logger?.warn?.('[SupportConfig] BUYMEACOFFEE_URL must be a valid HTTPS URL without credentials; ignoring value.');
    return { supportUrl: '' };
  }
  return { supportUrl: rawCandidate };
}

/** Read the support resource embedded by the app build. */
function readEmbeddedSupportConfig(configPath, logger = console) {
  if (!fs.existsSync(configPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf8')) || {};
  } catch {
    logger?.warn?.('[SupportConfig] Cannot read support-config.json; ignoring embedded config.');
    return {};
  }
}

/** Load support configuration from the environment or the packaged resource. */
function loadSupportConfig({ env = process.env, isPackaged = false, resourcesPath = process.resourcesPath, cwd = process.cwd(), logger = console } = {}) {
  if (env.BUYMEACOFFEE_URL !== undefined) {
    return resolveSupportConfig(env, {}, logger);
  }
  const configPath = isPackaged
    ? path.join(resourcesPath, 'support-config.json')
    : path.join(cwd, 'build', 'support-config.json');
  return resolveSupportConfig(env, readEmbeddedSupportConfig(configPath, logger), logger);
}

module.exports = { resolveSupportConfig, loadSupportConfig };
