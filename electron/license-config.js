const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const RESOURCE_FILE = 'polar-config.json';

/**
 * Returns candidate file paths for the packaged Polar config file.
 * @returns {string[]}
 */
function getConfigCandidatePaths() {
  if (app && app.isPackaged) {
    return [path.join(process.resourcesPath, RESOURCE_FILE)];
  }
  return [path.join(process.cwd(), 'build', RESOURCE_FILE)];
}

/**
 * Retrieves the Polar config embedded at build time.
 * @returns {Record<string, string>}
 */
function getEmbeddedPolarConfig() {
  for (const candidatePath of getConfigCandidatePaths()) {
    try {
      if (fs.existsSync(candidatePath)) {
        const raw = fs.readFileSync(candidatePath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return parsed;
        }
      }
    } catch {
      continue;
    }
  }
  return {};
}

const embedded = getEmbeddedPolarConfig();

/**
 * Resolves whether the application is running in Polar Sandbox mode.
 * @returns {boolean}
 */
function resolveIsSandbox() {
  const envVal = String(process.env.POLAR_ENV || embedded.polarEnv || '').trim().toLowerCase();
  if (envVal === 'sandbox') return true;
  if (envVal === 'production' || envVal === 'prod') return false;

  const checkoutUrl = String(process.env.POLAR_CHECKOUT_URL || embedded.checkoutUrl || '').toLowerCase();
  if (checkoutUrl.includes('sandbox.polar.sh') || checkoutUrl.includes('sandbox-api.polar.sh')) {
    return true;
  }

  const isPackaged = app?.isPackaged ?? false;
  return !isPackaged;
}

const IS_SANDBOX = resolveIsSandbox();

const POLAR_CONFIG = {
  isSandbox: IS_SANDBOX,
  apiBase: process.env.POLAR_API_BASE || (IS_SANDBOX ? 'https://sandbox-api.polar.sh/v1' : 'https://api.polar.sh/v1'),
  checkoutBase: process.env.POLAR_CHECKOUT_BASE || (IS_SANDBOX ? 'https://sandbox.polar.sh' : 'https://polar.sh'),
  checkoutUrl: process.env.POLAR_CHECKOUT_URL || embedded.checkoutUrl || (IS_SANDBOX ? 'https://sandbox.polar.sh' : 'https://polar.sh'),
  organizationId: process.env.POLAR_ORGANIZATION_ID || embedded.organizationId || (IS_SANDBOX ? 'sandbox-org' : 'prod-org'),
  validationIntervalMs: 24 * 60 * 60 * 1000,
  offlineGracePeriodDays: 3
};

module.exports = {
  POLAR_CONFIG
};
