const crypto = require('crypto');
const { execSync } = require('child_process');

/**
 * Returns a stable hardware fingerprint string for Windows and macOS.
 * @returns {string}
 */
function getMachineFingerprint() {
  let rawId = '';
  try {
    if (process.platform === 'win32') {
      rawId = execSync('reg query "HKLM\\SOFTWARE\\Microsoft\\Cryptography" /v MachineGuid', { encoding: 'utf8' });
    } else if (process.platform === 'darwin') {
      rawId = execSync('ioreg -rd1 -c IOPlatformExpertDevice | grep IOPlatformUUID', { encoding: 'utf8' });
    }
  } catch (err) {
    rawId = `${process.env.COMPUTERNAME || process.env.HOSTNAME || 'unknown'}-${process.arch}`;
  }

  return crypto.createHash('sha256').update(`prompt-catcher-${rawId}`).digest('hex');
}

module.exports = {
  getMachineFingerprint
};
