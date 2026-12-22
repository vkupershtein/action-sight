const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  resolveGoogleClientId,
  resolveGoogleClientSecret,
  readEmbeddedGoogleDriveOAuthConfig
} = require('../google-drive-sync-provider');

/**
 * Create a temporary directory for isolated config tests.
 * @returns {string}
 */
function createTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'actionsight-drive-oauth-'));
}

test('resolveGoogleClientId and resolveGoogleClientSecret prefer environment variables over .env and embedded files', () => {
  const dir = createTempDir();
  const envFilePath = path.join(dir, '.env');
  const devConfigPath = path.join(dir, 'dev-config.json');

  fs.writeFileSync(
    envFilePath,
    'PROMPTCATCHER_GOOGLE_CLIENT_ID=env-file-id\nPROMPTCATCHER_GOOGLE_CLIENT_SECRET=env-file-secret\n',
    'utf-8'
  );
  fs.writeFileSync(
    devConfigPath,
    JSON.stringify({ clientId: 'dev-id', clientSecret: 'dev-secret' }),
    'utf-8'
  );

  try {
    const env = {
      PROMPTCATCHER_GOOGLE_CLIENT_ID: '  process-id  ',
      PROMPTCATCHER_GOOGLE_CLIENT_SECRET: '  process-secret  '
    };
    assert.equal(
      resolveGoogleClientId({ env, envFilePath, devConfigPath, isPackaged: false }),
      'process-id'
    );
    assert.equal(
      resolveGoogleClientSecret({ env, envFilePath, devConfigPath, isPackaged: false }),
      'process-secret'
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('packaged mode reads google-drive-oauth-config.json from resourcesPath before devConfigPath', () => {
  const dir = createTempDir();
  const resourcesPath = path.join(dir, 'resources');
  const devConfigPath = path.join(dir, 'dev-config.json');
  const missingEnvFile = path.join(dir, '.env.missing');

  fs.mkdirSync(resourcesPath, { recursive: true });
  fs.writeFileSync(
    path.join(resourcesPath, 'google-drive-oauth-config.json'),
    JSON.stringify({ clientId: 'packaged-id', clientSecret: 'packaged-secret' }),
    'utf-8'
  );
  fs.writeFileSync(
    devConfigPath,
    JSON.stringify({ clientId: 'dev-id', clientSecret: 'dev-secret' }),
    'utf-8'
  );

  try {
    const options = {
      env: {},
      envFilePath: missingEnvFile,
      isPackaged: true,
      resourcesPath,
      devConfigPath
    };
    assert.equal(resolveGoogleClientId(options), 'packaged-id');
    assert.equal(resolveGoogleClientSecret(options), 'packaged-secret');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('unpackaged mode reads google-drive-oauth-config.json from devConfigPath', () => {
  const dir = createTempDir();
  const resourcesPath = path.join(dir, 'resources');
  const devConfigPath = path.join(dir, 'dev-config.json');
  const missingEnvFile = path.join(dir, '.env.missing');

  fs.mkdirSync(resourcesPath, { recursive: true });
  fs.writeFileSync(
    path.join(resourcesPath, 'google-drive-oauth-config.json'),
    JSON.stringify({ clientId: 'packaged-id', clientSecret: 'packaged-secret' }),
    'utf-8'
  );
  fs.writeFileSync(
    devConfigPath,
    JSON.stringify({ googleClientId: 'dev-id', googleClientSecret: 'dev-secret' }),
    'utf-8'
  );

  try {
    const options = {
      env: {},
      envFilePath: missingEnvFile,
      isPackaged: false,
      resourcesPath,
      devConfigPath
    };
    assert.equal(resolveGoogleClientId(options), 'dev-id');
    assert.equal(resolveGoogleClientSecret(options), 'dev-secret');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('missing or malformed config returns empty strings without throwing', () => {
  const dir = createTempDir();
  const malformedPath = path.join(dir, 'malformed.json');
  const missingEnvFile = path.join(dir, '.env.missing');

  fs.writeFileSync(malformedPath, '{not-valid-json', 'utf-8');

  try {
    const malformedOptions = {
      env: {},
      envFilePath: missingEnvFile,
      isPackaged: false,
      devConfigPath: malformedPath
    };
    assert.deepEqual(readEmbeddedGoogleDriveOAuthConfig(malformedOptions), {
      clientId: '',
      clientSecret: ''
    });
    assert.equal(resolveGoogleClientId(malformedOptions), '');
    assert.equal(resolveGoogleClientSecret(malformedOptions), '');

    const missingOptions = {
      env: {},
      envFilePath: missingEnvFile,
      isPackaged: true,
      resourcesPath: path.join(dir, 'missing-resources'),
      devConfigPath: path.join(dir, 'missing-dev.json')
    };
    assert.equal(resolveGoogleClientId(missingOptions), '');
    assert.equal(resolveGoogleClientSecret(missingOptions), '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
