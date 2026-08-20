const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const Database = require('../database');
const { getMachineFingerprint } = require('../machine-id');
const { getTrialStatus } = require('../trial-manager');
const {
  getAppMajorVersion,
  getActiveLicense,
  activatePolarLicense,
  deactivatePolarLicense,
  getLicensingState
} = require('../license-manager');

/**
 * Creates a temporary SQLite database instance for testing.
 * @returns {{ db: Database, cleanup: Function }}
 */
function createTestDatabase() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-catcher-license-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const db = new Database(dbPath);

  return {
    db,
    cleanup: () => {
      try {
        db.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch (err) {
        // Ignored in test cleanup
      }
    }
  };
}

/**
 * Test machine fingerprint generation.
 */
function testMachineFingerprint() {
  const fingerprint = getMachineFingerprint();
  assert.strictEqual(typeof fingerprint, 'string');
  assert.strictEqual(fingerprint.length, 64);
  assert.match(fingerprint, /^[a-f0-9]{64}$/);
  console.log('✓ testMachineFingerprint passed');
}

/**
 * Test trial status initialization and calculation.
 */
function testTrialStatus() {
  const { db, cleanup } = createTestDatabase();
  try {
    const status = getTrialStatus(db);
    assert.strictEqual(status.isTrial, true);
    assert.strictEqual(status.expired, false);
    assert.strictEqual(status.daysRemaining, 14);
    console.log('✓ testTrialStatus passed');
  } finally {
    cleanup();
  }
}

/**
 * Test license state resolution and activation fallback handling.
 */
async function testLicensingStateResolution() {
  const { db, cleanup } = createTestDatabase();
  try {
    const initialState = getLicensingState(db);
    assert.strictEqual(initialState.isLicensed, false);
    assert.strictEqual(initialState.licenseStatus, 'trial');
    assert.strictEqual(initialState.trialStatus.isTrial, true);

    const emptyPayload = getActiveLicense(db);
    assert.strictEqual(emptyPayload, null);

    const deactivateResult = deactivatePolarLicense(db);
    assert.strictEqual(deactivateResult, true);

    const majorVersion = getAppMajorVersion();
    assert.strictEqual(typeof majorVersion, 'number');
    assert.ok(majorVersion >= 1);

    console.log('✓ testLicensingStateResolution passed');
  } finally {
    cleanup();
  }
}

/**
 * Test license status resolution for active subscriptions, expired subscriptions, and lifetime keys.
 */
function testSubscriptionAndLifetimeStateResolution() {
  const { db, cleanup } = createTestDatabase();
  try {
    // 1. Lifetime perpetual key (no expiresAt)
    const lifetimePayload = JSON.stringify({
      key: 'PC-LIFETIME-KEY',
      validatedAt: new Date().toISOString(),
      expiresAt: null,
      status: 'active'
    });
    db.setSetting('polar_license_data', lifetimePayload);
    let state = getLicensingState(db);
    assert.strictEqual(state.isLicensed, true);
    assert.strictEqual(state.licenseStatus, 'active');

    // 2. Active subscription key (expires in 10 days)
    const futureDate = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
    const activeSubPayload = JSON.stringify({
      key: 'PC-SUB-ACTIVE-KEY',
      validatedAt: new Date().toISOString(),
      expiresAt: futureDate,
      status: 'active'
    });
    db.setSetting('polar_license_data', activeSubPayload);
    state = getLicensingState(db);
    assert.strictEqual(state.isLicensed, true);
    assert.strictEqual(state.licenseStatus, 'active');

    // 3. Expired subscription key (expired 10 days ago, past 3-day grace period)
    const pastDate = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    const expiredSubPayload = JSON.stringify({
      key: 'PC-SUB-EXPIRED-KEY',
      validatedAt: new Date().toISOString(),
      expiresAt: pastDate,
      status: 'active'
    });
    db.setSetting('polar_license_data', expiredSubPayload);
    state = getLicensingState(db);
    assert.strictEqual(state.isLicensed, false);
    assert.strictEqual(state.licenseStatus, 'subscription_expired');

    console.log('✓ testSubscriptionAndLifetimeStateResolution passed');
  } finally {
    cleanup();
  }
}

async function runAllTests() {
  testMachineFingerprint();
  testTrialStatus();
  await testLicensingStateResolution();
  testSubscriptionAndLifetimeStateResolution();
  console.log('All licensing unit tests passed successfully!');
}

runAllTests().catch((err) => {
  console.error('Licensing unit tests failed:', err);
  process.exit(1);
});
