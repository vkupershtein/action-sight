const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { app, safeStorage, shell } = require('electron');

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const GOOGLE_DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const OAUTH_TIMEOUT_MS = 180000;
const HTTP_TIMEOUT_MS = 20000;
const ENV_FILE_PATH = path.join(__dirname, '..', '.env');
const DRIVE_CONFIG_PATH = path.join(__dirname, '..', 'build', 'google-drive-oauth-config.json');
const MANIFEST_FILE_NAME = 'manifest.json';
const SNAPSHOT_FILE_NAME = 'snapshot.json';

/**
 * Return whether verbose sync provider diagnostics are enabled.
 * @returns {boolean}
 */
function isSyncProviderDebugLoggingEnabled() {
  return process.env.IS_DEBUG_LOG === 'true';
}

/**
 * Emit one provider info log only during explicit debug runs.
 * @param {...unknown} args
 * @returns {void}
 */
function logSyncProviderInfo(...args) {
  if (!isSyncProviderDebugLoggingEnabled()) {
    return;
  }
  console.info(...args);
}

/**
 * Create one provider-specific error object.
 * @param {string} message
 * @param {string} code
 * @returns {Error}
 */
function makeProviderError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * Convert a buffer into base64url format.
 * @param {Buffer} buffer
 * @returns {string}
 */
function toBase64Url(buffer) {
  return buffer
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

/**
 * Return one PKCE verifier/challenge pair.
 * @returns {{verifier: string, challenge: string}}
 */
function createPkcePair() {
  const verifier = toBase64Url(crypto.randomBytes(64));
  const challenge = toBase64Url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

/**
 * Return one random OAuth state token.
 * @returns {string}
 */
function createStateToken() {
  return toBase64Url(crypto.randomBytes(24));
}

/**
 * Parse one dotenv-style file content into a key/value map.
 * @param {string} content
 * @returns {Record<string, string>}
 */
function parseDotEnv(content) {
  const result = {};
  const lines = String(content || '').split(/\r?\n/);
  for (const lineRaw of lines) {
    const line = lineRaw.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;

    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

/**
 * Return candidate file paths for the embedded Google Drive OAuth config.
 * @param {object} [options]
 * @param {boolean} [options.isPackaged]
 * @param {string} [options.resourcesPath]
 * @param {string} [options.devConfigPath]
 * @returns {string[]}
 */
function getGoogleDriveConfigPaths(options = {}) {
  const packaged = typeof options.isPackaged === 'boolean'
    ? options.isPackaged
    : Boolean(app?.isPackaged);
  const resPath = typeof options.resourcesPath === 'string'
    ? options.resourcesPath
    : (process.resourcesPath || '');
  const devPath = options.devConfigPath || DRIVE_CONFIG_PATH;
  if (packaged && resPath) {
    return [path.join(resPath, 'google-drive-oauth-config.json'), devPath];
  }
  return [devPath];
}

/**
 * Read the embedded Google Drive OAuth config from packaged or local build resources.
 * @param {object} [options]
 * @returns {{clientId: string, clientSecret: string}}
 */
function readEmbeddedGoogleDriveOAuthConfig(options = {}) {
  const candidatePaths = getGoogleDriveConfigPaths(options);
  for (const configPath of candidatePaths) {
    if (!configPath || !fs.existsSync(configPath)) {
      continue;
    }
    try {
      const raw = fs.readFileSync(configPath, 'utf-8');
      const parsed = JSON.parse(raw);
      const clientId = typeof parsed?.clientId === 'string' && parsed.clientId.trim()
        ? parsed.clientId.trim()
        : (typeof parsed?.googleClientId === 'string' && parsed.googleClientId.trim()
          ? parsed.googleClientId.trim()
          : '');
      const clientSecret = typeof parsed?.clientSecret === 'string' && parsed.clientSecret.trim()
        ? parsed.clientSecret.trim()
        : (typeof parsed?.googleClientSecret === 'string' && parsed.googleClientSecret.trim()
          ? parsed.googleClientSecret.trim()
          : '');
      return { clientId, clientSecret };
    } catch (error) {
      console.warn('[SyncProvider] Failed to read Google Drive OAuth config:', error?.message || error);
    }
  }
  return { clientId: '', clientSecret: '' };
}

/**
 * Read one Google OAuth value from the local .env file if present.
 * @param {string} envKey
 * @param {string} [envFilePath]
 * @returns {string}
 */
function readGoogleOAuthEnvFileValue(envKey, envFilePath = ENV_FILE_PATH) {
  if (!envFilePath || !fs.existsSync(envFilePath)) {
    return '';
  }
  try {
    const parsedEnv = parseDotEnv(fs.readFileSync(envFilePath, 'utf-8'));
    return typeof parsedEnv[envKey] === 'string' ? parsedEnv[envKey].trim() : '';
  } catch (error) {
    console.warn('[SyncProvider] Failed to read .env Google Drive OAuth config:', error?.message || error);
    return '';
  }
}

/**
 * Return the configured Google OAuth client id from env, .env, or embedded config.
 * @param {object} [options]
 * @returns {string}
 */
function resolveGoogleClientId(options = {}) {
  const envMap = options.env || process.env;
  const envValue = typeof envMap.PROMPTCATCHER_GOOGLE_CLIENT_ID === 'string'
    ? envMap.PROMPTCATCHER_GOOGLE_CLIENT_ID.trim()
    : '';
  if (envValue) {
    return envValue;
  }

  const envFileValue = readGoogleOAuthEnvFileValue(
    'PROMPTCATCHER_GOOGLE_CLIENT_ID',
    options.envFilePath
  );
  if (envFileValue) {
    return envFileValue;
  }

  return readEmbeddedGoogleDriveOAuthConfig(options).clientId;
}

/**
 * Return the configured Google OAuth client secret from env, .env, or embedded config.
 * @param {object} [options]
 * @returns {string}
 */
function resolveGoogleClientSecret(options = {}) {
  const envMap = options.env || process.env;
  const envValue = typeof envMap.PROMPTCATCHER_GOOGLE_CLIENT_SECRET === 'string'
    ? envMap.PROMPTCATCHER_GOOGLE_CLIENT_SECRET.trim()
    : '';
  if (envValue) {
    return envValue;
  }

  const envFileValue = readGoogleOAuthEnvFileValue(
    'PROMPTCATCHER_GOOGLE_CLIENT_SECRET',
    options.envFilePath
  );
  if (envFileValue) {
    return envFileValue;
  }

  return readEmbeddedGoogleDriveOAuthConfig(options).clientSecret;
}

/**
 * Return one JSON-safe query literal for Google Drive search expressions.
 * @param {string} value
 * @returns {string}
 */
function escapeDriveQueryString(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Return one multipart body for Drive upload calls.
 * @param {object} metadata
 * @param {string} data
 * @param {string} boundary
 * @returns {string}
 */
function buildMultipartBody(metadata, data, boundary) {
  return [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    data,
    `--${boundary}--`
  ].join('\r\n');
}

/**
 * Parse one fetch response body as text or JSON.
 * @param {Response} response
 * @returns {Promise<any>}
 */
async function parseHttpBody(response) {
  const raw = await response.text();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/**
 * Extract a readable message from one provider payload.
 * @param {any} payload
 * @returns {string}
 */
function extractProviderMessage(payload) {
  if (!payload) return '';
  if (typeof payload === 'string') return payload.trim();
  if (typeof payload?.error === 'string') return payload.error.trim();
  if (typeof payload?.error_description === 'string') return payload.error_description.trim();
  if (typeof payload?.message === 'string') return payload.message.trim();
  if (typeof payload?.error?.message === 'string') return payload.error.message.trim();
  return '';
}

/**
 * Perform one JSON-aware HTTP request with timeout.
 * @param {string} url
 * @param {RequestInit} options
 * @returns {Promise<any>}
 */
async function performRequest(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });
    const payload = await parseHttpBody(response);
    if (!response.ok) {
      const reason = extractProviderMessage(payload) || `HTTP ${response.status}`;
      throw makeProviderError(reason, 'http_error');
    }
    return payload;
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw makeProviderError('Google Drive request timed out.', 'http_timeout');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

class GoogleDriveSyncProvider {
  /**
   * @param {{db: object}} deps
   */
  constructor(deps = {}) {
    this.db = deps.db;
    this.clientId = resolveGoogleClientId();
    this.clientSecret = resolveGoogleClientSecret();
    logSyncProviderInfo('[SyncProvider] Initialized Google Drive provider:', {
      hasClientId: Boolean(this.clientId),
      hasClientSecret: Boolean(this.clientSecret)
    });
  }

  /**
   * Run the Google OAuth flow and persist the refresh token locally.
   * @returns {Promise<{connected: boolean}>}
   */
  async authenticate() {
    logSyncProviderInfo('[SyncProvider] Starting Google OAuth authentication flow.');
    if (!this.clientId || !this.clientSecret) {
      throw makeProviderError('Google Drive sync is not configured. Set PROMPTCATCHER_GOOGLE_CLIENT_ID and PROMPTCATCHER_GOOGLE_CLIENT_SECRET, or build/google-drive-oauth-config.json.', 'missing_client_id');
    }
    if (!safeStorage.isEncryptionAvailable()) {
      throw makeProviderError('Encryption is not available on this system.', 'encryption_unavailable');
    }

    const session = this.startOAuthSession();
    const result = await session.promise;
    this.storeRefreshToken(result.refreshToken);
    logSyncProviderInfo('[SyncProvider] Google OAuth authentication completed successfully.');
    return { connected: true };
  }

  /**
   * Clear locally stored Google Drive credentials.
   * @returns {{connected: boolean}}
   */
  disconnect() {
    logSyncProviderInfo('[SyncProvider] Clearing stored Google Drive refresh token.');
    this.storeRefreshToken('');
    return { connected: false };
  }

  /**
   * Return the current provider connection status.
   * @returns {{configured: boolean, connected: boolean}}
   */
  getConnectionStatus() {
    const status = {
      configured: Boolean(this.clientId && this.clientSecret),
      connected: Boolean(this.getStoredRefreshToken())
    };
    return status;
  }

  /**
   * Read the remote sync manifest if it exists.
   * @returns {Promise<object|null>}
   */
  async readManifest() {
    const accessToken = await this.getAccessToken();
    logSyncProviderInfo('[SyncProvider] Reading remote manifest.');
    return this.readJsonFile(MANIFEST_FILE_NAME, accessToken);
  }

  /**
   * Download the remote snapshot if it exists.
   * @returns {Promise<object|null>}
   */
  async downloadSnapshot() {
    const accessToken = await this.getAccessToken();
    logSyncProviderInfo('[SyncProvider] Downloading remote snapshot.');
    return this.readJsonFile(SNAPSHOT_FILE_NAME, accessToken);
  }

  /**
   * Upload the manifest and snapshot with optimistic revision checking.
   * @param {{baseRevision?: string|null, manifest: object, snapshot: object}} params
   * @returns {Promise<{revision: string}>}
   */
  async uploadSnapshot(params) {
    const accessToken = await this.getAccessToken();
    const currentManifest = await this.readJsonFile(MANIFEST_FILE_NAME, accessToken);
    const remoteRevision = typeof currentManifest?.revision === 'string' ? currentManifest.revision : null;
    const baseRevision = typeof params?.baseRevision === 'string' ? params.baseRevision : null;

    if ((remoteRevision || baseRevision) && remoteRevision !== baseRevision) {
      throw makeProviderError('Remote sync revision changed during upload.', 'revision_conflict');
    }

    logSyncProviderInfo('[SyncProvider] Uploading snapshot and manifest:', {
      baseRevision,
      remoteRevision,
      nextRevision: typeof params?.manifest?.revision === 'string' ? params.manifest.revision : null
    });
    await this.writeJsonFile(SNAPSHOT_FILE_NAME, params.snapshot, accessToken);
    await this.writeJsonFile(MANIFEST_FILE_NAME, params.manifest, accessToken);
    return {
      revision: typeof params?.manifest?.revision === 'string' ? params.manifest.revision : ''
    };
  }

  /**
   * Start one OAuth authorization-code flow using a temporary localhost callback server.
   * @returns {{promise: Promise<{refreshToken: string}>}}
   */
  startOAuthSession() {
    const { verifier, challenge } = createPkcePair();
    const expectedState = createStateToken();

    let callbackUrl = '';
    let settled = false;
    let server = null;
    let timer = null;
    let settleResolve = null;
    let settleReject = null;

    /**
     * Finish the OAuth session and release resources.
     * @param {Error|null} error
     * @param {{refreshToken: string}|null} payload
     * @returns {void}
     */
    const finalize = (error, payload) => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (server) {
        server.close();
        server = null;
      }
      if (error) {
        settleReject(error);
      } else {
        settleResolve(payload);
      }
    };

    const promise = new Promise((resolve, reject) => {
      settleResolve = resolve;
      settleReject = reject;

      server = http.createServer((request, response) => {
        const requestUrl = new URL(request.url || '/', callbackUrl || 'http://localhost');
        if (request.method !== 'GET' || requestUrl.pathname !== '/google-sync/callback') {
          response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          response.end('Not found');
          return;
        }

        const returnedState = requestUrl.searchParams.get('state');
        const authCode = requestUrl.searchParams.get('code');
        const oauthError = requestUrl.searchParams.get('error');

        if (returnedState !== expectedState) {
          response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          response.end('Invalid OAuth state. You can close this tab.');
          finalize(makeProviderError('Google Drive OAuth state validation failed.', 'invalid_state'));
          return;
        }

        if (oauthError) {
          response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          response.end('Google Drive authorization failed. You can close this tab.');
          finalize(makeProviderError(`Google Drive OAuth failed: ${oauthError}`, 'oauth_error'));
          return;
        }

        if (!authCode) {
          response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          response.end('Missing authorization code. You can close this tab.');
          finalize(makeProviderError('Google Drive OAuth callback did not include an authorization code.', 'missing_code'));
          return;
        }

        response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        response.end('ActionSight is connected to Google Drive. You can close this tab.');

        void this.exchangeAuthorizationCode({
          code: authCode,
          verifier,
          redirectUri: callbackUrl
        }).then((tokenPayload) => {
          finalize(null, {
            refreshToken: tokenPayload.refresh_token
          });
        }).catch((error) => {
          finalize(error);
        });
      });

      server.once('error', (error) => {
        finalize(makeProviderError(`Google Drive OAuth server failed: ${error?.message || error}`, 'oauth_server_error'));
      });

      server.listen(0, '127.0.0.1', async () => {
        const address = server.address();
        if (!address || typeof address !== 'object') {
          finalize(makeProviderError('Google Drive OAuth callback server failed to start.', 'oauth_server_bind_failed'));
          return;
        }

        callbackUrl = `http://127.0.0.1:${address.port}/google-sync/callback`;
        logSyncProviderInfo('[SyncProvider] OAuth callback server listening:', { callbackUrl });
        const authUrl = new URL(GOOGLE_AUTH_URL);
        authUrl.searchParams.set('client_id', this.clientId);
        authUrl.searchParams.set('redirect_uri', callbackUrl);
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set('scope', GOOGLE_DRIVE_SCOPE);
        authUrl.searchParams.set('access_type', 'offline');
        authUrl.searchParams.set('prompt', 'consent');
        authUrl.searchParams.set('code_challenge', challenge);
        authUrl.searchParams.set('code_challenge_method', 'S256');
        authUrl.searchParams.set('state', expectedState);

        timer = setTimeout(() => {
          finalize(makeProviderError('Google Drive OAuth timed out.', 'oauth_timeout'));
        }, OAUTH_TIMEOUT_MS);

        try {
          await shell.openExternal(authUrl.toString());
        } catch (error) {
          finalize(makeProviderError(`Failed to open browser for Google Drive OAuth: ${error?.message || error}`, 'oauth_open_browser_failed'));
        }
      });
    });

    return { promise };
  }

  /**
   * Exchange the OAuth authorization code for refresh and access tokens.
   * @param {{code: string, verifier: string, redirectUri: string}} params
   * @returns {Promise<object>}
   */
  async exchangeAuthorizationCode(params) {
    const payload = await performRequest(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams({
        client_id: this.clientId,
        client_secret: this.clientSecret,
        code: params.code,
        code_verifier: params.verifier,
        grant_type: 'authorization_code',
        redirect_uri: params.redirectUri
      }).toString()
    });

    if (!payload?.refresh_token) {
      throw makeProviderError('Google Drive OAuth succeeded but no refresh token was returned.', 'missing_refresh_token');
    }

    return payload;
  }

  /**
   * Exchange the stored refresh token for a short-lived access token.
   * @returns {Promise<string>}
   */
  async getAccessToken() {
    const refreshToken = this.getStoredRefreshToken();
    if (!refreshToken) {
      throw makeProviderError('Google Drive is not connected.', 'missing_refresh_token');
    }
    if (!this.clientId || !this.clientSecret) {
      throw makeProviderError('Google Drive sync is not configured.', 'missing_client_id');
    }

    let payload;
    try {
      payload = await performRequest(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
          client_id: this.clientId,
          client_secret: this.clientSecret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token'
        }).toString()
      });
    } catch (error) {
      const providerMessage = typeof error?.message === 'string' ? error.message.trim().toLowerCase() : '';
      if (providerMessage === 'invalid_grant') {
        console.warn('[SyncProvider] Stored Google refresh token is invalid. Clearing local token and requiring reconnect.');
        this.storeRefreshToken('');
        throw makeProviderError(
          'Google Drive authorization expired or was revoked. Reconnect Google Drive sync.',
          'invalid_grant'
        );
      }
      throw error;
    }

    if (!payload?.access_token) {
      throw makeProviderError('Google Drive token refresh did not return an access token.', 'missing_access_token');
    }

    return payload.access_token;
  }

  /**
   * Read one JSON file from Google Drive appDataFolder if it exists.
   * @param {string} fileName
   * @param {string} accessToken
   * @returns {Promise<object|null>}
   */
  async readJsonFile(fileName, accessToken) {
    const file = await this.findDriveFile(fileName, accessToken);
    if (!file?.id) {
      return null;
    }

    logSyncProviderInfo('[SyncProvider] Downloading remote JSON file:', {
      fileName,
      fileId: file.id
    });
    const response = await fetch(`${GOOGLE_DRIVE_FILES_URL}/${encodeURIComponent(file.id)}?alt=media`, {
      headers: {
        Authorization: `Bearer ${accessToken}`
      }
    });
    const payload = await parseHttpBody(response);
    if (!response.ok) {
      const reason = extractProviderMessage(payload) || `HTTP ${response.status}`;
      throw makeProviderError(`Google Drive download failed: ${reason}`, 'drive_download_failed');
    }
    return payload;
  }

  /**
   * Write one JSON file to Google Drive appDataFolder.
   * @param {string} fileName
   * @param {object} data
   * @param {string} accessToken
   * @returns {Promise<void>}
   */
  async writeJsonFile(fileName, data, accessToken) {
    const existing = await this.findDriveFile(fileName, accessToken);
    const boundary = `actionsight-${crypto.randomBytes(8).toString('hex')}`;
    const metadata = existing?.id
      ? { name: fileName }
      : { name: fileName, parents: ['appDataFolder'] };
    const body = buildMultipartBody(metadata, JSON.stringify(data), boundary);
    const method = existing?.id ? 'PATCH' : 'POST';
    const url = existing?.id
      ? `${GOOGLE_DRIVE_UPLOAD_URL}/${encodeURIComponent(existing.id)}?uploadType=multipart`
      : `${GOOGLE_DRIVE_UPLOAD_URL}?uploadType=multipart`;

    logSyncProviderInfo('[SyncProvider] Writing remote JSON file:', {
      fileName,
      mode: existing?.id ? 'update' : 'create'
    });
    await performRequest(url, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`
      },
      body
    });
  }

  /**
   * Resolve one Drive file descriptor by name inside appDataFolder.
   * @param {string} fileName
   * @param {string} accessToken
   * @returns {Promise<object|null>}
   */
  async findDriveFile(fileName, accessToken) {
    const query = [
      `name='${escapeDriveQueryString(fileName)}'`,
      "'appDataFolder' in parents",
      'trashed=false'
    ].join(' and ');

    const url = new URL(GOOGLE_DRIVE_FILES_URL);
    url.searchParams.set('spaces', 'appDataFolder');
    url.searchParams.set('fields', 'files(id,name,modifiedTime)');
    url.searchParams.set('q', query);

    const payload = await performRequest(url.toString(), {
      headers: {
        Authorization: `Bearer ${accessToken}`
      }
    });

    const file = Array.isArray(payload?.files) && payload.files.length > 0 ? payload.files[0] : null;
    return file;
  }

  /**
   * Persist one refresh token in local encrypted settings storage.
   * @param {string} refreshToken
   * @returns {void}
   */
  storeRefreshToken(refreshToken) {
    if (!refreshToken) {
      this.db.setSyncSetting('sync_google_refresh_token', '');
      return;
    }
    const encrypted = safeStorage.encryptString(refreshToken);
    this.db.setSyncSetting('sync_google_refresh_token', encrypted.toString('base64'));
  }

  /**
   * Return the locally stored refresh token if available.
   * @returns {string|null}
   */
  getStoredRefreshToken() {
    const raw = this.db.getSetting('sync_google_refresh_token');
    if (!raw || !safeStorage.isEncryptionAvailable()) {
      return null;
    }
    try {
      return safeStorage.decryptString(Buffer.from(raw, 'base64'));
    } catch {
      console.warn('[SyncProvider] Failed to decrypt stored Google refresh token.');
      return null;
    }
  }
}

module.exports = {
  GoogleDriveSyncProvider,
  MANIFEST_FILE_NAME,
  SNAPSHOT_FILE_NAME,
  resolveGoogleClientId,
  resolveGoogleClientSecret,
  readEmbeddedGoogleDriveOAuthConfig
};
