const { safeStorage } = require('electron');

const TRIAL_DURATION_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Returns current trial status and days remaining for the application.
 * @param {object} db Database instance
 * @returns {{ isTrial: boolean, daysRemaining: number, expired: boolean }}
 */
function getTrialStatus(db) {
  const existingSetting = db.getSetting('trial_start_timestamp');
  let startMs = 0;

  if (!existingSetting) {
    startMs = Date.now();
    let valueToStore = startMs.toString();
    if (safeStorage?.isEncryptionAvailable?.()) {
      valueToStore = safeStorage.encryptString(valueToStore).toString('base64');
    }
    db.setSetting('trial_start_timestamp', valueToStore);
  } else {
    try {
      if (safeStorage?.isEncryptionAvailable?.()) {
        const decrypted = safeStorage.decryptString(Buffer.from(existingSetting, 'base64'));
        startMs = parseInt(decrypted, 10);
      } else {
        startMs = parseInt(existingSetting, 10);
      }
    } catch (err) {
      startMs = Date.now();
    }
  }

  const elapsed = Date.now() - startMs;
  const remainingMs = TRIAL_DURATION_MS - elapsed;
  const daysRemaining = Math.max(0, Math.ceil(remainingMs / (1000 * 60 * 60 * 24)));

  return {
    isTrial: remainingMs > 0,
    daysRemaining,
    expired: remainingMs <= 0
  };
}

module.exports = {
  getTrialStatus
};
