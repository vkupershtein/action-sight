const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  parseDotEnv,
  readConfigValue,
  expandHomePath,
  extractDeveloperIdIdentity,
  decodeApiKeyContent,
  resolveNotarizeCredentials,
  findEntriesBySuffix
} = require('../../scripts/build-mac-release');

test('parseDotEnv parses key-value pairs, ignores comments, and strips surrounding quotes', () => {
  const parsed = parseDotEnv([
    '# Comment line',
    'APPLE_API_KEY_ID="ABC123DEF4"',
    "APPLE_API_ISSUER='11111111-2222-3333-4444-555555555555'",
    'APPLE_API_KEY_PATH=~/keys/AuthKey.p8',
    'INVALID_LINE'
  ].join('\n'));

  assert.deepEqual(parsed, {
    APPLE_API_KEY_ID: 'ABC123DEF4',
    APPLE_API_ISSUER: '11111111-2222-3333-4444-555555555555',
    APPLE_API_KEY_PATH: '~/keys/AuthKey.p8'
  });
});

test('readConfigValue prefers process environment over .env values', () => {
  assert.equal(
    readConfigValue('APPLE_API_KEY_ID', { APPLE_API_KEY_ID: 'FROM_ENV' }, { APPLE_API_KEY_ID: 'FROM_FILE' }),
    'FROM_ENV'
  );
  assert.equal(
    readConfigValue('APPLE_API_KEY_ID', {}, { APPLE_API_KEY_ID: '  FROM_FILE  ' }),
    'FROM_FILE'
  );
});

test('expandHomePath expands leading tilde paths', () => {
  assert.equal(expandHomePath('~', '/Users/alice'), '/Users/alice');
  assert.equal(expandHomePath('~/keys/AuthKey.p8', '/Users/alice'), '/Users/alice/keys/AuthKey.p8');
  assert.equal(expandHomePath('/opt/keys/AuthKey.p8', '/Users/alice'), '/opt/keys/AuthKey.p8');
});

test('extractDeveloperIdIdentity returns the first valid Developer ID Application identity', () => {
  const output = [
    '  1) 1234567890ABCDEF1234567890ABCDEF12345678 "Apple Development: Test User (TEAM1)"',
    '  2) ABCDEF1234567890ABCDEF1234567890ABCDEF12 "Developer ID Application: Example Developer (TEAM123456)"',
    '     2 valid identities found'
  ].join('\n');

  assert.equal(
    extractDeveloperIdIdentity(output),
    'Developer ID Application: Example Developer (TEAM123456)'
  );
  assert.equal(extractDeveloperIdIdentity('     0 valid identities found'), null);
});

test('decodeApiKeyContent accepts raw PEM and Base64-encoded PEM and rejects invalid data', () => {
  const pem = '-----BEGIN PRIVATE KEY-----\nTESTBODY\n-----END PRIVATE KEY-----';
  const base64Pem = Buffer.from(pem, 'utf-8').toString('base64');

  assert.equal(decodeApiKeyContent(pem), `${pem}\n`);
  assert.equal(decodeApiKeyContent(base64Pem), `${pem}\n`);
  assert.throws(() => decodeApiKeyContent('bm90LWEta2V5'), /could not be decoded/);
});

test('resolveNotarizeCredentials supports file path, Base64 key, and reports missing variables', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'actionsight-test-'));

  try {
    const keyFile = path.join(tempRoot, 'AuthKey.p8');
    const pem = '-----BEGIN PRIVATE KEY-----\nTESTKEY\n-----END PRIVATE KEY-----\n';
    fs.writeFileSync(keyFile, pem, 'utf-8');

    const fromPath = resolveNotarizeCredentials({
      processEnv: {},
      dotEnvValues: {
        APPLE_API_KEY_PATH: keyFile,
        APPLE_API_KEY_ID: 'KEY1234567',
        APPLE_API_ISSUER: 'issuer-uuid'
      },
      tempBaseDir: tempRoot
    });

    assert.equal(fromPath.apiKeyPath, keyFile);
    assert.equal(fromPath.apiKeyId, 'KEY1234567');
    assert.equal(fromPath.apiIssuer, 'issuer-uuid');
    assert.equal(fromPath.tempDir, null);

    const fromBase64 = resolveNotarizeCredentials({
      processEnv: {},
      dotEnvValues: {
        APPLE_API_KEY: Buffer.from(pem, 'utf-8').toString('base64'),
        APPLE_API_KEY_ID: 'KEY1234567',
        APPLE_API_ISSUER: 'issuer-uuid'
      },
      tempBaseDir: tempRoot
    });

    assert.ok(fromBase64.tempDir);
    assert.equal(fs.readFileSync(fromBase64.apiKeyPath, 'utf-8'), pem);

    assert.throws(
      () => resolveNotarizeCredentials({ processEnv: {}, dotEnvValues: {} }),
      /APPLE_API_KEY_PATH \(or APPLE_API_KEY\), APPLE_API_KEY_ID, APPLE_API_ISSUER/
    );
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('findEntriesBySuffix finds nested dmg files and app bundles up to maxDepth', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'actionsight-find-'));

  try {
    const appBundle = path.join(tempRoot, 'ActionSight-darwin-arm64', 'ActionSight.app');
    const nestedHelper = path.join(appBundle, 'Contents', 'Frameworks', 'Helper.app');
    const dmgDir = path.join(tempRoot, 'make', 'dmg', 'arm64');
    const dmgFile = path.join(dmgDir, 'ActionSight-1.3.15.dmg');

    fs.mkdirSync(nestedHelper, { recursive: true });
    fs.mkdirSync(dmgDir, { recursive: true });
    fs.writeFileSync(dmgFile, 'dummy', 'utf-8');

    assert.deepEqual(
      findEntriesBySuffix(tempRoot, '.app', { kind: 'dir', maxDepth: 2 }),
      [appBundle]
    );
    assert.deepEqual(
      findEntriesBySuffix(path.join(tempRoot, 'make'), '.dmg', { kind: 'file' }),
      [dmgFile]
    );
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
