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

    const licensePayload = {
      key: cleanKey,
      activationId: data.id || data.activation_id || null,
      validatedAt: new Date().toISOString(),
      expiresAt: data.expires_at || data.license_key?.expires_at || null,
      status: data.status || 'active',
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
 * Validates saved license key against Polar.sh validation API.
 * @param {object} db Database instance
 * @returns {Promise<{ valid: boolean, status?: string, licenseData?: object, error?: string }>}
 */
async function validatePolarLicense(db) {
  const currentLicense = getActiveLicense(db);
  if (!currentLicense || !currentLicense.key) {
    return { valid: false, error: 'No active license found.' };
  }

  if (!POLAR_CONFIG.organizationId || POLAR_CONFIG.organizationId === 'sandbox-org' || POLAR_CONFIG.organizationId === 'prod-org') {
    return { valid: false, error: 'Polar Organization ID missing.' };
  }

  const url = `${POLAR_CONFIG.apiBase}/customer-portal/license-keys/validate`;
  const requestBody = {
    key: currentLicense.key,
    organization_id: POLAR_CONFIG.organizationId,
    activation_id: currentLicense.activationId || undefined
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
      currentLicense.status = 'expired';
      db.setSetting('polar_license_data', encryptText(JSON.stringify(currentLicense)));
      return { valid: false, status: 'expired', error: `HTTP ${response.status}` };
    }

    const isGranted = data.status === 'active' || data.granted === true || !data.status;
    const newStatus = isGranted ? 'active' : (data.status || 'expired');

    const updatedPayload = {
      ...currentLicense,
      validatedAt: new Date().toISOString(),
      expiresAt: data.expires_at !== undefined ? data.expires_at : currentLicense.expiresAt,
      status: newStatus,
      customerEmail: data.customer?.email || currentLicense.customerEmail
    };

    db.setSetting('polar_license_data', encryptText(JSON.stringify(updatedPayload)));
    return { valid: isGranted, status: newStatus, licenseData: updatedPayload };
  } catch (err) {
    return { valid: true, networkError: true, licenseData: currentLicense };
  }
}

/**
 * Schedules non-blocking background license validation.
 * @param {object} db Database instance
 * @returns {Promise<void>}
 */
async function schedulePeriodicLicenseValidation(db) {
  try {
    await validatePolarLicense(db);
  } catch {
    // Non-blocking background check failure ignored
  }
}

/**
 * Deactivates and removes the saved local license data.
 * @param {object} db Database instance
 * @returns {boolean}
 */
function deactivatePolarLicense(db) {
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
  let licenseStatus = trialStatus.expired ? 'expired' : 'trial';

  if (licenseData && licenseData.key) {
    if (licenseData.status === 'expired' || licenseData.status === 'revoked') {
      isLicensed = false;
      licenseStatus = 'subscription_expired';
    } else if (licenseData.expiresAt) {
      const expiresMs = new Date(licenseData.expiresAt).getTime();
      const graceMs = (POLAR_CONFIG.offlineGracePeriodDays || 3) * 24 * 60 * 60 * 1000;
      const nowMs = Date.now();

      if (!Number.isNaN(expiresMs) && nowMs > expiresMs + graceMs) {
        isLicensed = false;
        licenseStatus = 'subscription_expired';
      } else {
        isLicensed = true;
        licenseStatus = 'active';
      }
    } else {
      isLicensed = true;
      licenseStatus = 'active';
    }
  }

  return {
    appMajorVersion: appMajor,
    isLicensed,
    licenseStatus,
    licenseData,
    trialStatus,
    buyCheckoutUrl: POLAR_CONFIG.checkoutUrl
  };
}

module.exports = {
  getAppMajorVersion,
  getActiveLicense,
  activatePolarLicense,
  validatePolarLicense,
  schedulePeriodicLicenseValidation,
  deactivatePolarLicense,
  getLicensingState
};
