const { app, safeStorage } = require('electron');
const { POLAR_CONFIG } = require('./license-config');
const { getMachineFingerprint } = require('./machine-id');
const { getTrialStatus } = require('./trial-manager');

/**
 * Returns current application major version number.
 * @returns {number}
 */
function getAppMajorVersion() {
  const version = app?.getVersion?.() || '1.0.0';
  const major = parseInt(version.split('.')[0], 10);
  return Number.isNaN(major) ? 1 : major;
}

/**
 * Encrypts a text string using safeStorage if available.
 * @param {string} text 
 * @returns {string}
 */
function encryptText(text) {
  if (safeStorage?.isEncryptionAvailable?.()) {
    return safeStorage.encryptString(text).toString('base64');
  }
  return text;
}

/**
 * Decrypts a text string using safeStorage if available.
 * @param {string} encryptedText 
 * @returns {string}
 */
function decryptText(encryptedText) {
  if (safeStorage?.isEncryptionAvailable?.()) {
    return safeStorage.decryptString(Buffer.from(encryptedText, 'base64'));
  }
  return encryptedText;
}

/**
 * Retrieves the currently saved license payload from SQLite settings.
 * @param {object} db Database instance
 * @returns {object|null}
 */
function getActiveLicense(db) {
  const rawValue = db.getSetting('polar_license_data');
  if (!rawValue) return null;

  try {
    const decrypted = decryptText(rawValue);
    return JSON.parse(decrypted);
  } catch (err) {
    return null;
  }
}

/**
 * Activates a Polar.sh license key using the machine fingerprint.
 * @param {object} db Database instance
 * @param {string} licenseKey License key string
 * @returns {Promise<{ success: boolean, error?: string, licenseData?: object }>}
 */
async function activatePolarLicense(db, licenseKey) {
  const cleanKey = String(licenseKey || '').trim();
  if (!cleanKey) {
    return { success: false, error: 'License key cannot be empty.' };
  }

  if (!POLAR_CONFIG.organizationId || POLAR_CONFIG.organizationId === 'sandbox-org' || POLAR_CONFIG.organizationId === 'prod-org') {
    return { success: false, error: 'Polar Organization ID is missing. Please add POLAR_ORGANIZATION_ID to your .env file.' };
  }

  const machineId = getMachineFingerprint();
  const url = `${POLAR_CONFIG.apiBase}/customer-portal/license-keys/activate`;
  const requestBody = {
    key: cleanKey,
    organization_id: POLAR_CONFIG.organizationId,
    label: machineId
  };

  try {
    const response = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody)
    });

    const responseText = await response.text();

    let data = {};
    try {
      data = JSON.parse(responseText);
    } catch {
      data = { raw: responseText };
    }

    if (!response.ok) {
      const detailStr = Array.isArray(data.detail)
        ? data.detail.map((item) => item.msg || item.message || JSON.stringify(item)).join('; ')
        : (data.detail || data.error || responseText || 'License key activation failed.');
      return { success: false, error: `HTTP ${response.status}: ${detailStr}` };
    }

    const keyPrefix = cleanKey.substring(0, 3).toUpperCase();
    const majorVersion = keyPrefix.includes('PC2') ? 2 : getAppMajorVersion();

    const licensePayload = {
      key: cleanKey,
      activationId: data.id || data.activation_id || null,
      majorVersion,
      validatedAt: new Date().toISOString(),
      customerEmail: data.customer?.email || data.user_email || null
    };

    const encrypted = encryptText(JSON.stringify(licensePayload));
    db.setSetting('polar_license_data', encrypted);

    return { success: true, licenseData: licensePayload };
  } catch (err) {
    return { success: false, error: `Network error: ${err.message || err}` };
  }
}

/**
 * Deactivates and removes the saved local license data.
 * @param {object} db Database instance
 * @returns {boolean}
 */
function deactivatePolarLicense(db) {
  const active = getActiveLicense(db);
  db.setSetting('polar_license_data', '');
  return true;
}

/**
 * Resolves full application licensing and trial state.
 * @param {object} db Database instance
 * @returns {object}
 */
function getLicensingState(db) {
  const appMajor = getAppMajorVersion();
  const licenseData = getActiveLicense(db);
  const trialStatus = getTrialStatus(db);

  let isLicensed = false;
  let isMajorVersionMatch = false;

  if (licenseData && licenseData.key) {
    isLicensed = true;
    isMajorVersionMatch = licenseData.majorVersion === appMajor;
  }

  return {
    appMajorVersion: appMajor,
    isLicensed,
    isMajorVersionMatch,
    licenseData,
    trialStatus,
    buyCheckoutUrl: POLAR_CONFIG.checkoutUrl,
    upgradeDiscountUrl: `${POLAR_CONFIG.checkoutBase}/checkout/promptcatcher-v2?discount=V1UPGRADE50`
  };
}

module.exports = {
  getAppMajorVersion,
  getActiveLicense,
  activatePolarLicense,
  deactivatePolarLicense,
  getLicensingState
};
