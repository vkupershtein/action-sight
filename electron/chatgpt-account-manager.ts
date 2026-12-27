import crypto from 'node:crypto';
import http from 'node:http';
import type { ChatGptModelEntry, ChatGptStatus } from '../src/types/electron-api';
import type { SecretStorageAdapter, SettingsStoreAdapter } from './openrouter-manager';

export const OPENAI_AUTH_BASE = 'https://auth.openai.com';
export const OPENAI_AUTHORIZE_URL = `${OPENAI_AUTH_BASE}/api/accounts/authorize`;
export const OPENAI_TOKEN_URL = `${OPENAI_AUTH_BASE}/api/accounts/oauth/token`;
export const OPENAI_MODELS_URL = 'https://api.openai.com/v1/models';
export const DEFAULT_RESOURCE = 'https://api.openai.com/v1';
export const DYNAMIC_CLIENT_ID = 'dynamic_agent_client';
export const DEFAULT_SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
export const AGENT_NAME_HINT = 'ActionSight';
export const PLAN_USE_SCOPE = 'chatgpt.tokens.use.direct';
export const ACCOUNTS_KEY = 'chatgpt_accounts_encrypted';

export const CHATGPT_LEGACY_SETTINGS_KEYS = {
  HOST_ID: 'chatgpt_host_id',
  CREDENTIALS: 'chatgpt_credentials_encrypted',
  PROFILE: 'chatgpt_profile',
  SESSION: 'chatgpt_session',
  MODEL_CACHE: 'chatgpt_model_cache',
  SELECTED_MODEL: 'chatgpt_selected_model'
} as const;

export const TERMINAL_REFRESH_ERRORS: ReadonlySet<string> = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused'
]);

export const MODELS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const REQUEST_TIMEOUT_MS = 20000;
const MODELS_TIMEOUT_MS = 15000;
const CACHE_TTL_MS = 60 * 60 * 1000;
const TOKEN_REFRESH_LEEWAY_MS = 5 * 60 * 1000;
const DEFAULT_OAUTH_TIMEOUT_MS = 180000;

export interface ChatGptLogger {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export interface ChatGptAccountManagerDeps {
  settingsStore: SettingsStoreAdapter;
  secretStorage: SecretStorageAdapter;
  fetchFn?: typeof fetch;
  openExternal?: (url: string) => Promise<void>;
  onStatusChanged?: () => void;
  onSessionChanged?: () => void;
  logger?: ChatGptLogger;
  modelCacheTtlMs?: number;
  now?: () => number;
}

export interface StartAuthorizationOptions {
  openBrowser?: (url: string) => Promise<void> | void;
  timeoutMs?: number;
  accountId?: string;
  newAccount?: boolean;
}

export interface ChatGptAccountStatusPayload extends ChatGptStatus {
  authInProgress: boolean;
  disconnecting?: boolean;
  name?: string | null;
  pendingAccountId?: string | null;
  scopes?: string[];
  expiresAt?: number | null;
  selectedModel?: string | null;
  revocationConfirmed?: boolean;
}

interface CodedOAuthError extends Error {
  code?: string;
  oauthCode?: string | null;
  status?: number;
}

interface StoredCredentials {
  accessToken: string;
  refreshToken: string;
  idToken?: string | null;
  nonce?: string;
}

interface StoredSession {
  scopes: string[];
  hasPlanUse: boolean;
  expiresAt: number;
  expiresIn: number;
  earliestRefreshAt: number | null;
}

interface StoredProfile {
  issuedClientId: string;
  issuer?: string;
  accountId?: string;
  email?: string | null;
  name?: string | null;
}

interface StoredAccount {
  id: string;
  identityVerified: boolean;
  sessionId?: string;
  profile: StoredProfile;
  credentials: StoredCredentials | null;
  session: StoredSession | null;
  modelCache?: ChatGptModelEntry[] | null;
  modelCacheUpdatedAt?: number | null;
  selectedModel?: string | null;
}

interface AccountStoreState {
  version: number;
  activeId: string | null;
  pendingId?: string | null;
  accounts: StoredAccount[];
}

interface JwkKey {
  kid?: string;
  kty?: string;
  use?: string;
  alg?: string;
  key_ops?: string[];
  [key: string]: unknown;
}

interface DiscoveryMetadata {
  issuer: string;
  jwksUri: string;
  revocationEndpoint: string;
}

interface TokenPayload {
  access_token: string;
  refresh_token: string;
  id_token?: string;
  expires_in: number;
  token_type: string;
  scope?: string;
  earliest_refresh_at?: number | null;
}

interface LoopbackCallbackResult {
  code: string;
  clientId: string | null;
  redirectUri: string;
}

interface LoopbackListenerHandle {
  server: http.Server;
  redirectUri: string;
  completionPromise: Promise<LoopbackCallbackResult>;
  complete: (success: boolean, message?: string) => void;
  cancel: (reason?: string) => void;
}

interface AuthorizationAttempt {
  controller: AbortController;
  listener: LoopbackListenerHandle | null;
}

/**
 * Create a machine-readable OAuth error.
 * @param message - Safe error message for callers.
 * @param code - Machine-readable error code.
 * @returns Coded error instance.
 */
export function makeOAuthError(message: string, code: string): CodedOAuthError {
  const error: CodedOAuthError = new Error(message);
  error.code = code;
  return error;
}

/**
 * Require an issued client registration rather than the dynamic entry-point ID.
 * @param clientId - Candidate client identifier.
 * @returns Validated issued client ID.
 */
export function requireIssuedClientId(clientId: unknown): string {
  if (typeof clientId !== 'string' || !clientId.trim() || clientId === DYNAMIC_CLIENT_ID) {
    throw makeOAuthError('ChatGPT registration is incomplete. Please sign in again.', 'MISSING_CLIENT_ID');
  }
  return clientId;
}

/**
 * Decode an untrusted JWT payload for display-independent claim inspection.
 * @param token - Raw JWT string.
 * @returns Parsed claims object or null.
 */
export function parseJwtPayload(token: unknown): Record<string, unknown> | null {
  try {
    if (typeof token !== 'string' || token.split('.').length !== 3) return null;
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Verify an OpenAI ID token against trusted JWKS and required OIDC claims.
 * @param idToken - Raw OIDC ID token.
 * @param options - Expected client ID, nonce, signing keys, and issuer.
 * @returns Verification result with claims on success.
 */
export function verifyIdToken(
  idToken: string,
  options: {
    clientId: string;
    nonce?: string;
    keys: JwkKey[];
    issuer?: string;
    requireNonce?: boolean;
  }
): { valid: true; claims: Record<string, unknown> } | { valid: false; error: string } {
  const { clientId, nonce, keys, issuer = OPENAI_AUTH_BASE, requireNonce = true } = options;
  try {
    requireIssuedClientId(clientId);
    const claims = parseJwtPayload(idToken);
    if (!claims || typeof claims !== 'object') throw new Error('Malformed ID token.');
    const [encodedHeader, encodedClaims, signature] = idToken.split('.');
    const header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8')) as {
      alg?: unknown;
      kid?: unknown;
      crit?: unknown[];
    };
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.crit?.length) {
      throw new Error('Unsupported ID token signature algorithm or key.');
    }
    const matching = keys.filter(
      (key) => key.kid === header.kid
        && key.kty === 'RSA'
        && (!key.use || key.use === 'sig')
        && (!key.alg || key.alg === 'RS256')
        && (!key.key_ops || key.key_ops.includes('verify'))
    );
    if (matching.length !== 1) throw new Error('ID token signing key was not found.');
    const publicKey = crypto.createPublicKey({ key: matching[0], format: 'jwk' });
    if (!crypto.verify('RSA-SHA256', Buffer.from(`${encodedHeader}.${encodedClaims}`), publicKey, Buffer.from(signature, 'base64url'))) {
      throw new Error('ID token signature verification failed.');
    }
    if (claims.iss !== issuer) throw new Error('ID token issuer mismatch.');
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(clientId) || (audiences.length > 1 && claims.azp !== clientId) || (claims.azp && claims.azp !== clientId)) {
      throw new Error('ID token audience mismatch.');
    }
    const now = Math.floor(Date.now() / 1000);
    if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || claims.exp <= now) {
      throw new Error('ID token is missing expiration or has expired.');
    }
    if (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || !Number.isFinite(claims.nbf) || claims.nbf > now + 60)) {
      throw new Error('ID token is not yet valid.');
    }
    if (claims.iat !== undefined && (typeof claims.iat !== 'number' || !Number.isFinite(claims.iat) || claims.iat > now + 60)) {
      throw new Error('ID token issued-at time is invalid.');
    }
    if ((requireNonce || claims.nonce !== undefined) && (!nonce || claims.nonce !== nonce)) {
      throw new Error('ID token nonce mismatch.');
    }
    if (typeof claims.sub !== 'string' || !claims.sub) throw new Error('ID token subject is missing.');
    return { valid: true, claims };
  } catch (error) {
    return { valid: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Format a human-readable display name for a model slug when no server display_name exists.
 * @param slug - Raw model slug.
 * @returns Human-readable display name.
 */
export function formatModelDisplayName(slug: unknown): string {
  if (typeof slug !== 'string' || slug.trim().length === 0) {
    return 'ChatGPT Model';
  }
  return slug
    .trim()
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * Parse and normalize the OpenAI models API payload.
 * @param payload - Raw API JSON payload.
 * @returns Normalized list of ChatGPT model entries.
 */
export function normalizeModelsPayload(payload: unknown): ChatGptModelEntry[] {
  const record = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  const rawList = Array.isArray(record?.models)
    ? record.models
    : Array.isArray(record?.data)
      ? record.data
      : [];

  const entries: ChatGptModelEntry[] = [];
  for (const rawItem of rawList) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;
    if (item.visibility && item.visibility !== 'list') continue;
    const rawSlug = item.slug ?? item.id;
    if (typeof rawSlug !== 'string' || rawSlug.trim().length === 0) continue;

    const slug = rawSlug.trim();
    const rawDisplay = item.display_name ?? item.name;
    const displayName = typeof rawDisplay === 'string' && rawDisplay.trim().length > 0
      ? rawDisplay
      : formatModelDisplayName(slug);
    const supportedFeatures = Array.isArray(item.supported_features)
      ? item.supported_features.map((feature) => String(feature).trim())
      : [];

    entries.push({ slug, displayName, supportedFeatures });
  }
  return entries;
}

/**
 * Fetch discovered models from the ChatGPT models endpoint.
 * @param params - Access token and optional custom fetch transport.
 * @returns Normalized list of discovered models.
 */
export async function fetchDiscoveredModels(params: {
  accessToken: string;
  fetchFn?: typeof fetch;
}): Promise<ChatGptModelEntry[]> {
  const { accessToken, fetchFn = globalThis.fetch } = params;
  if (!accessToken) {
    throw new Error('Missing access token for model discovery.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MODELS_TIMEOUT_MS);

  try {
    const response = await fetchFn(OPENAI_MODELS_URL, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json'
      },
      signal: controller.signal
    });

    if (!response.ok) {
      throw new Error(`Model discovery request failed with HTTP status ${response.status}`);
    }

    const payload: unknown = await response.json().catch(() => null);
    return normalizeModelsPayload(payload);
  } finally {
    clearTimeout(timer);
  }
}

function trustedAuthUrl(value: unknown): string {
  const url = new URL(String(value));
  if (url.origin !== OPENAI_AUTH_BASE || url.username || url.password || url.hash) {
    throw makeOAuthError('OpenAI authentication discovery returned an invalid endpoint.', 'INVALID_DISCOVERY');
  }
  return url.toString();
}

function createPkceMaterial(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(64).toString('base64url');
  return {
    verifier,
    challenge: crypto.createHash('sha256').update(verifier).digest('base64url')
  };
}

function escapeHtml(value: unknown): string {
  const map: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  };
  return String(value).replace(/[&<>"']/g, (character) => map[character] ?? character);
}

function sendLoopbackHtml(response: http.ServerResponse, statusCode: number, title: string, message: string): void {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body style="font-family:system-ui;padding:40px;background:#1e202c;color:#f0f2f5"><h2>${escapeHtml(title)}</h2>
<p>${escapeHtml(message)}</p><p>You can close this tab and return to ActionSight.</p></body></html>`);
}

function sessionFromTokens(payload: TokenPayload, previous: Partial<StoredSession> = {}): StoredSession {
  const scopes = typeof payload.scope === 'string'
    ? payload.scope.split(/\s+/).filter(Boolean)
    : (previous.scopes || []);
  return {
    scopes,
    hasPlanUse: scopes.includes(PLAN_USE_SCOPE),
    expiresAt: Date.now() + payload.expires_in * 1000,
    expiresIn: payload.expires_in,
    earliestRefreshAt: payload.earliest_refresh_at ?? previous.earliestRefreshAt ?? null
  };
}

function buildAuthorizationUrl(options: {
  clientId?: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
  nonce: string;
  hostId: string;
  idTokenHint?: string | null;
  loginHint?: string | null;
  requestConsent?: boolean;
}): string {
  const {
    clientId = DYNAMIC_CLIENT_ID,
    redirectUri,
    codeChallenge,
    state,
    nonce,
    hostId,
    idTokenHint,
    loginHint,
    requestConsent = false
  } = options;

  const url = new URL(OPENAI_AUTHORIZE_URL);
  const params: Record<string, string> = {
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: DEFAULT_SCOPES,
    resource: DEFAULT_RESOURCE,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
    nonce,
    ext_agent_host_id: hostId
  };

  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  if (clientId === DYNAMIC_CLIENT_ID) {
    url.searchParams.set('agent_name_hint', AGENT_NAME_HINT);
  } else {
    if (idTokenHint) url.searchParams.set('id_token_hint', idTokenHint);
    if (loginHint) url.searchParams.set('login_hint', loginHint);
    if (requestConsent) url.searchParams.set('prompt', 'consent');
  }

  return url.toString();
}

function startLoopbackListener(options: {
  expectedState: string;
  timeoutMs?: number;
  onCancel?: () => void;
}): Promise<LoopbackListenerHandle> {
  const { expectedState, timeoutMs = DEFAULT_OAUTH_TIMEOUT_MS, onCancel } = options;

  return new Promise((resolveStart, rejectStart) => {
    let received = false;
    let finished = false;
    let pendingResponse: http.ServerResponse | null = null;
    let timer: ReturnType<typeof setTimeout>;
    let resolveCallback: (result: LoopbackCallbackResult) => void;
    let rejectCallback: (error: Error) => void;

    const completionPromise = new Promise<LoopbackCallbackResult>((resolve, reject) => {
      resolveCallback = resolve;
      rejectCallback = reject;
    });
    completionPromise.catch(() => {});

    function cleanup(): void {
      clearTimeout(timer);
      server.close();
      server.closeIdleConnections?.();
    }

    function complete(success: boolean, message?: string): void {
      if (finished) return;
      finished = true;
      if (pendingResponse) {
        sendLoopbackHtml(
          pendingResponse,
          success ? 200 : 400,
          success ? 'Connected to ChatGPT' : 'Sign-In Failed',
          message || (success ? 'Sign-in verified.' : 'Sign-in could not be completed. Please return to the app.')
        );
      }
      cleanup();
    }

    function cancel(reason = 'Authorization cancelled by user.'): void {
      if (finished) return;
      onCancel?.();
      complete(false, 'Sign-in was cancelled or timed out. Please return to the app.');
      rejectCallback(makeOAuthError(reason, 'AUTH_CANCELLED'));
    }

    function handleRequest(request: http.IncomingMessage, response: http.ServerResponse): void {
      const requestUrl = new URL(request.url || '/', 'http://127.0.0.1');
      if (request.method !== 'GET' || requestUrl.pathname !== '/chatgpt/callback') {
        response.writeHead(404);
        response.end('Not Found');
        return;
      }
      if (received || finished) {
        sendLoopbackHtml(response, 400, 'Expired Request', 'This sign-in callback has already been handled.');
        return;
      }
      if (requestUrl.searchParams.getAll('state').length !== 1 || requestUrl.searchParams.get('state') !== expectedState) {
        sendLoopbackHtml(response, 400, 'Security Error', 'Authorization state validation failed.');
        return;
      }

      received = true;
      pendingResponse = response;
      const errorCode = requestUrl.searchParams.get('error');
      const code = requestUrl.searchParams.get('code');

      if (
        errorCode
        || !code
        || requestUrl.searchParams.getAll('code').length !== 1
        || requestUrl.searchParams.getAll('client_id').length > 1
      ) {
        complete(false);
        rejectCallback(
          makeOAuthError(
            errorCode ? 'ChatGPT authorization was declined or could not be completed.' : 'Invalid authorization callback.',
            errorCode ? 'REMOTE_AUTH_ERROR' : 'MISSING_CODE'
          )
        );
        return;
      }

      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const redirectUri = `http://127.0.0.1:${port}/chatgpt/callback`;
      resolveCallback({ code, clientId: requestUrl.searchParams.get('client_id'), redirectUri });
    }

    const server = http.createServer(handleRequest);
    server.requestTimeout = 0;
    server.once('error', () => {
      complete(false);
      const error = makeOAuthError('Unable to start the local sign-in callback listener.', 'SERVER_START_FAILED');
      rejectStart(error);
      rejectCallback(error);
    });

    server.listen(0, '127.0.0.1', () => {
      timer = setTimeout(() => {
        cancel('Authorization timed out. Please try again.');
      }, timeoutMs);
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolveStart({
        server,
        redirectUri: `http://127.0.0.1:${port}/chatgpt/callback`,
        completionPromise,
        complete,
        cancel
      });
    });
  });
}

/**
 * Deep backend module owning ChatGPT Plan authentication, multi-account encrypted storage,
 * OIDC token verification/refresh, revocation, and per-account model discovery.
 */
export class ChatGptAccountManager {
  private readonly settingsStore: SettingsStoreAdapter;
  private readonly secretStorage: SecretStorageAdapter;
  private readonly fetchFn: typeof fetch;
  private readonly openExternal: (url: string) => Promise<void>;
  private readonly onStatusChanged?: () => void;
  private readonly onSessionChanged?: () => void;
  private readonly logger: ChatGptLogger;
  private readonly modelCacheTtlMs: number;
  private readonly now: () => number;

  private attempt: AuthorizationAttempt | null = null;
  private readonly refreshes = new Map<string, Promise<string>>();
  private lastError: string | null = null;
  private disconnecting = false;
  private discoveryCache: { value: DiscoveryMetadata; expiresAt: number } | null = null;
  private jwksCache: { keys: JwkKey[]; expiresAt: number } | null = null;

  /**
   * Create a ChatGptAccountManager with injected storage, encryption, HTTP, and browser adapters.
   * @param deps - Injected adapters and lifecycle callbacks.
   */
  constructor(deps: ChatGptAccountManagerDeps) {
    this.settingsStore = deps.settingsStore;
    this.secretStorage = deps.secretStorage;
    this.fetchFn = deps.fetchFn ?? globalThis.fetch;
    this.openExternal = deps.openExternal ?? (async () => {});
    this.onStatusChanged = deps.onStatusChanged;
    this.onSessionChanged = deps.onSessionChanged;
    this.logger = deps.logger ?? console;
    this.modelCacheTtlMs = deps.modelCacheTtlMs ?? MODELS_CACHE_TTL_MS;
    this.now = deps.now ?? (() => Date.now());
  }

  /**
   * Prepare this installation's stable host identity URI and check encryption availability.
   * @returns Encryption availability and persistent URN UUID host identifier.
   */
  init(): { encryptionAvailable: boolean; hostId: string } {
    return {
      encryptionAvailable: this.isEncryptionAvailable(),
      hostId: this.getOrCreateHostId()
    };
  }

  /**
   * Return sanitized display metadata, opaque registration IDs, and connection state.
   * @returns Current ChatGPT account status payload.
   */
  getStatus(): ChatGptAccountStatusPayload {
    let state: AccountStoreState;
    try {
      state = this.loadAccountStore();
    } catch (error) {
      return {
        connected: false,
        authInProgress: Boolean(this.attempt),
        error: error instanceof Error ? error.message : String(error),
        accounts: []
      };
    }

    const account = state.accounts.find((item) => item.id === state.activeId);
    const connected = Boolean(account?.identityVerified && account?.credentials?.accessToken && !this.disconnecting);
    return {
      connected,
      authInProgress: Boolean(this.attempt),
      disconnecting: this.disconnecting,
      email: account?.profile?.email || null,
      name: account?.profile?.name || null,
      hasPlanUse: Boolean(connected && account?.session?.hasPlanUse),
      scopes: account?.session?.scopes || [],
      expiresAt: account?.session?.expiresAt || null,
      selectedModel: account?.selectedModel || null,
      activeAccountId: state.activeId,
      pendingAccountId: state.pendingId || null,
      error: this.lastError,
      accounts: state.accounts.map((item, index) => ({
        accountId: item.id,
        id: item.id,
        label: `${item.profile.email || item.profile.name || 'ChatGPT'} (Account ${index + 1})`
      }))
    };
  }

  /**
   * Start registration or deliberate reauthorization while keeping any active account intact.
   * @param options - Optional browser launcher override, timeout, target account, or new-account flag.
   * @returns Updated status after sign-in completes.
   */
  async startAuthorization(options: StartAuthorizationOptions = {}): Promise<ChatGptAccountStatusPayload> {
    const { openBrowser, timeoutMs, accountId, newAccount = false } = options;
    if (!this.isEncryptionAvailable()) {
      throw makeOAuthError('Secure encryption is not available on this platform.', 'ENCRYPTION_UNAVAILABLE');
    }
    if (this.disconnecting) {
      throw makeOAuthError('ChatGPT is signing out. Please wait.', 'SESSION_BUSY');
    }

    this.cancelAuthorization();

    let state: AccountStoreState;
    try {
      state = this.loadAccountStore();
    } catch (error) {
      if ((error as CodedOAuthError)?.code !== 'CREDENTIAL_STORAGE_ERROR') throw error;
      this.resetAccountStore();
      state = { version: 1, activeId: null, accounts: [] };
    }

    const selectedId = newAccount ? null : accountId || state.activeId || state.pendingId;
    const selected = selectedId ? state.accounts.find((item) => item.id === selectedId) : null;
    if (selectedId && !selected) {
      throw makeOAuthError('The selected ChatGPT account is unavailable.', 'ACCOUNT_NOT_FOUND');
    }

    const attempt: AuthorizationAttempt = { controller: new AbortController(), listener: null };
    this.attempt = attempt;
    this.lastError = null;
    this.notify();

    let browserPromise: Promise<void> | undefined;
    try {
      const { verifier, challenge } = createPkceMaterial();
      const oauthState = crypto.randomBytes(24).toString('base64url');
      const nonce = crypto.randomBytes(24).toString('base64url');

      attempt.listener = await startLoopbackListener({
        expectedState: oauthState,
        timeoutMs,
        onCancel: () => attempt.controller.abort()
      });
      this.assertAttempt(attempt);

      const url = buildAuthorizationUrl({
        clientId: selected?.id || DYNAMIC_CLIENT_ID,
        redirectUri: attempt.listener.redirectUri,
        codeChallenge: challenge,
        state: oauthState,
        nonce,
        hostId: this.getOrCreateHostId(),
        idTokenHint: selected?.credentials?.idToken,
        loginHint: selected?.identityVerified ? selected.profile.email : null,
        requestConsent: Boolean(selected?.identityVerified && !selected.session?.hasPlanUse)
      });

      const launchBrowser = openBrowser ?? this.openExternal;
      browserPromise = Promise.resolve()
        .then(() => launchBrowser(url))
        .catch(() => {
          throw makeOAuthError('Could not open the ChatGPT sign-in page. Please try again.', 'BROWSER_OPEN_FAILED');
        });

      const callback = await Promise.race([
        attempt.listener.completionPromise,
        browserPromise.then(() => new Promise<never>(() => {}))
      ]);
      this.assertAttempt(attempt);

      const clientId = this.resolveClientId(callback, selected ?? null);
      this.retainRegistration(clientId);

      const payload = await this.exchangeCodeForTokens({
        clientId,
        code: callback.code,
        codeVerifier: verifier,
        redirectUri: callback.redirectUri,
        signal: attempt.controller.signal
      });
      this.assertAttempt(attempt);

      const identity = await this.validateIdToken(payload.id_token, {
        clientId,
        nonce,
        signal: attempt.controller.signal
      });
      this.assertAttempt(attempt);
      if (!identity.valid) {
        throw makeOAuthError(identity.error, 'INVALID_ID_TOKEN');
      }

      if (
        selected?.identityVerified
        && (identity.claims.sub !== selected.profile.accountId || identity.claims.iss !== selected.profile.issuer)
      ) {
        throw makeOAuthError('Sign-in returned a different account. Use Add another account to switch.', 'IDENTITY_MISMATCH');
      }

      const existing = this.loadAccountStore().accounts.find((item) => item.id === clientId);
      if (existing?.identityVerified && identity.claims.sub !== existing.profile.accountId) {
        throw makeOAuthError('Registration identity mismatch.', 'IDENTITY_MISMATCH');
      }

      const account: StoredAccount = {
        id: clientId,
        identityVerified: true,
        sessionId: crypto.randomUUID(),
        profile: {
          issuedClientId: clientId,
          issuer: String(identity.claims.iss || ''),
          accountId: String(identity.claims.sub || ''),
          email: typeof identity.claims.email === 'string' ? identity.claims.email : null,
          name: typeof identity.claims.name === 'string' ? identity.claims.name : null
        },
        credentials: {
          accessToken: payload.access_token,
          refreshToken: payload.refresh_token,
          idToken: payload.id_token ?? null,
          nonce
        },
        session: sessionFromTokens(payload),
        modelCache: null,
        modelCacheUpdatedAt: null,
        selectedModel: existing?.selectedModel || null
      };

      this.onSessionChanged?.();
      this.putAccount(account, true);
      attempt.listener.complete(true);
      await browserPromise.catch(() => {});
      return { ...this.getStatus(), authInProgress: false };
    } catch (error) {
      attempt.controller.abort();
      attempt.listener?.complete(false);
      if (browserPromise) await browserPromise.catch(() => {});
      if (this.attempt === attempt) {
        this.lastError = error instanceof Error ? error.message : String(error);
      }
      throw error;
    } finally {
      attempt.listener?.cancel();
      if (this.attempt === attempt) {
        this.attempt = null;
        this.notify();
      }
    }
  }

  /**
   * Cancel callback waiting and token validation, preventing late credential writes.
   */
  cancelAuthorization(): void {
    const attempt = this.attempt;
    if (!attempt) return;
    this.attempt = null;
    attempt.controller.abort();
    attempt.listener?.cancel();
    this.notify();
  }

  /**
   * Obtain a valid access token for plan-funded inference, refreshing if near expiry.
   * @returns Valid OAuth access token.
   */
  async getValidAccessToken(): Promise<string> {
    return this.refreshSessionIfNeeded();
  }

  /**
   * Serialize rotating refresh tokens and retain credentials across transient failures.
   * @param options - Optional force-refresh flag.
   * @returns Valid OAuth access token.
   */
  async refreshSessionIfNeeded(options: { force?: boolean } = {}): Promise<string> {
    const { force = false } = options;
    const account = this.requireActiveAccount();
    const key = account.sessionId ?? account.id;
    const existing = this.refreshes.get(key);
    if (existing) return existing;

    if (!force && account.session && account.session.expiresAt - Date.now() > TOKEN_REFRESH_LEEWAY_MS && account.credentials) {
      return account.credentials.accessToken;
    }

    const promise = this.refreshAccount(account);
    this.refreshes.set(key, promise);
    try {
      return await promise;
    } finally {
      if (this.refreshes.get(key) === promise) {
        this.refreshes.delete(key);
      }
    }
  }

  /**
   * Sign out locally, revoke the renewable session, and preserve the account registration.
   * @param options - Optional remote revocation flag.
   * @returns Updated status with revocation confirmation flag.
   */
  async disconnect(options: { revoke?: boolean } = {}): Promise<ChatGptAccountStatusPayload> {
    const { revoke = true } = options;
    this.cancelAuthorization();
    if (this.disconnecting) {
      throw makeOAuthError('ChatGPT is already signing out.', 'SESSION_BUSY');
    }

    let account: StoredAccount | null = null;
    try {
      account = this.getActiveAccount();
    } catch (error) {
      if ((error as CodedOAuthError)?.code !== 'CREDENTIAL_STORAGE_ERROR') throw error;
      this.resetAccountStore();
      this.lastError = null;
      this.onSessionChanged?.();
      this.notify();
      return { ...this.getStatus(), revocationConfirmed: false };
    }

    this.disconnecting = true;
    this.onSessionChanged?.();
    this.notify();

    let revoked = true;
    try {
      const refresh = account?.sessionId ? this.refreshes.get(account.sessionId) : undefined;
      if (refresh) await refresh.catch(() => {});
      const latest = this.getActiveAccount();
      if (revoke && latest?.credentials?.refreshToken) {
        revoked = await this.revokeToken({
          clientId: latest.id,
          token: latest.credentials.refreshToken
        });
      }
      if (account) {
        this.putAccount({
          ...account,
          credentials: null,
          session: null,
          sessionId: crypto.randomUUID(),
          modelCache: null,
          modelCacheUpdatedAt: null
        });
      }
      this.lastError = revoked
        ? null
        : 'Signed out locally. Remote revocation was not confirmed; disconnect ActionSight in ChatGPT Settings.';
    } finally {
      this.disconnecting = false;
      this.notify();
    }

    return { ...this.getStatus(), revocationConfirmed: revoked };
  }

  /**
   * Return the timestamp (epoch ms) when the active account's model cache was last refreshed.
   * @returns Epoch milliseconds or null if uncached.
   */
  getModelCacheUpdatedAt(): number | null {
    const value = this.getActiveAccount()?.modelCacheUpdatedAt;
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
  }

  /**
   * Determine whether the active account's cached model list is missing or older than the TTL.
   * @param ttlMs - Staleness threshold in milliseconds.
   * @returns True when a refresh is needed.
   */
  isModelCacheStale(ttlMs: number = this.modelCacheTtlMs): boolean {
    const cached = this.getModelCache();
    if (!Array.isArray(cached) || cached.length === 0) {
      return true;
    }
    const updatedAt = this.getModelCacheUpdatedAt();
    if (updatedAt === null) {
      return true;
    }
    return this.now() - updatedAt >= ttlMs;
  }

  /**
   * Refresh ChatGPT models if the active account's cache is stale or forced, preserving cache on failure.
   * @param options - Optional force flag and TTL override.
   * @returns Whether fresh models were stored and the resulting model list.
   */
  async refreshModelsIfStale(options: { force?: boolean; ttlMs?: number } = {}): Promise<{
    updated: boolean;
    models: ChatGptModelEntry[];
  }> {
    const status = this.getStatus();
    if (!status.connected || !status.hasPlanUse || !status.activeAccountId) {
      return { updated: false, models: [] };
    }

    if (!options.force && !this.isModelCacheStale(options.ttlMs)) {
      return { updated: false, models: this.getModelCache() || [] };
    }

    try {
      const accessToken = await this.getValidAccessToken();
      const models = await fetchDiscoveredModels({ accessToken, fetchFn: this.fetchFn });
      if (this.getStatus().activeAccountId !== status.activeAccountId) {
        return { updated: false, models: [] };
      }
      if (models.length > 0) {
        this.setModelCache(models);
        return { updated: true, models };
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn('[ChatGPT] Failed to refresh model catalog:', message);
    }

    return { updated: false, models: this.getModelCache() || [] };
  }

  /**
   * Return cached ChatGPT models for the active account or fetch fresh models from OpenAI.
   * @param options - Optional force-refresh flag.
   * @returns Normalized model catalog entries.
   */
  async getModels(options: { force?: boolean } = {}): Promise<ChatGptModelEntry[]> {
    const { force = false } = options;
    const accountId = this.getStatus().activeAccountId;
    if (!force && !this.isModelCacheStale()) {
      const cached = this.getModelCache();
      if (Array.isArray(cached) && cached.length > 0) {
        return cached;
      }
    }

    try {
      const accessToken = await this.getValidAccessToken();
      const models = await fetchDiscoveredModels({ accessToken, fetchFn: this.fetchFn });
      if (this.getStatus().activeAccountId !== accountId) return [];
      if (models.length > 0) {
        this.setModelCache(models);
        return models;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn('[ChatGPT] Failed to refresh model catalog:', message);
    }

    return this.getModelCache() || [];
  }

  /**
   * Save a model preference alongside the active account registration.
   * @param slug - Preferred model slug or null to clear.
   */
  setSelectedModel(slug: string | null): void {
    const account = this.getActiveAccount();
    if (account) {
      this.putAccount({
        ...account,
        selectedModel: typeof slug === 'string' ? slug.trim() : null
      });
    }
  }

  /**
   * Read the active account's model preference.
   * @returns Selected model slug or null.
   */
  getSelectedModel(): string | null {
    return this.getActiveAccount()?.selectedModel || null;
  }

  private notify(): void {
    this.onStatusChanged?.();
  }

  private isEncryptionAvailable(): boolean {
    return Boolean(this.secretStorage.isEncryptionAvailable());
  }

  private getOrCreateHostId(): string {
    const existing = this.settingsStore.getSetting(CHATGPT_LEGACY_SETTINGS_KEYS.HOST_ID);
    if (existing && existing.trim().length > 0) {
      const hostId = existing.trim();
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(hostId)) {
        const migrated = `urn:uuid:${hostId}`;
        this.settingsStore.setSetting(CHATGPT_LEGACY_SETTINGS_KEYS.HOST_ID, migrated);
        return migrated;
      }
      return hostId;
    }

    const generated = `urn:uuid:${crypto.randomUUID()}`;
    this.settingsStore.setSetting(CHATGPT_LEGACY_SETTINGS_KEYS.HOST_ID, generated);
    return generated;
  }

  private loadAccountStore(): AccountStoreState {
    const encoded = this.settingsStore.getSetting(ACCOUNTS_KEY);
    if (encoded) {
      try {
        const decrypted = this.secretStorage.decryptString(Buffer.from(encoded, 'base64'));
        const value = JSON.parse(decrypted) as AccountStoreState;
        if (value.version !== 1 || !Array.isArray(value.accounts)) {
          throw new Error('Invalid account store');
        }
        return value;
      } catch {
        throw makeOAuthError(
          'ChatGPT credentials could not be decrypted. Check OS secure storage and retry.',
          'CREDENTIAL_STORAGE_ERROR'
        );
      }
    }

    const legacyProfile = this.readLegacyJson<StoredProfile>(CHATGPT_LEGACY_SETTINGS_KEYS.PROFILE);
    if (!legacyProfile?.issuedClientId || legacyProfile.issuedClientId === DYNAMIC_CLIENT_ID) {
      return { version: 1, activeId: null, accounts: [] };
    }

    const legacyAccount: StoredAccount = {
      id: legacyProfile.issuedClientId,
      profile: legacyProfile,
      credentials: this.readLegacyCredentials(),
      session: this.readLegacyJson<StoredSession>(CHATGPT_LEGACY_SETTINGS_KEYS.SESSION),
      modelCache: this.readLegacyJson<{ models?: ChatGptModelEntry[] }>(CHATGPT_LEGACY_SETTINGS_KEYS.MODEL_CACHE)?.models || null,
      selectedModel: this.readLegacySelectedModel(),
      identityVerified: false
    };
    return { version: 1, activeId: legacyAccount.id, accounts: [legacyAccount] };
  }

  private saveAccountStore(state: AccountStoreState): void {
    if (!this.isEncryptionAvailable()) {
      throw makeOAuthError('Secure encryption is not available on this platform.', 'ENCRYPTION_UNAVAILABLE');
    }
    const encrypted = this.secretStorage.encryptString(JSON.stringify(state));
    this.settingsStore.setSetting(ACCOUNTS_KEY, encrypted.toString('base64'));
    this.clearLegacyRecords();
  }

  private clearLegacyRecords(): void {
    for (const key of Object.values(CHATGPT_LEGACY_SETTINGS_KEYS)) {
      if (key !== CHATGPT_LEGACY_SETTINGS_KEYS.HOST_ID && this.settingsStore.getSetting(key)) {
        this.settingsStore.setSetting(key, '');
      }
    }
  }

  private resetAccountStore(): void {
    this.settingsStore.setSetting(ACCOUNTS_KEY, '');
    this.clearLegacyRecords();
  }

  private getActiveAccount(): StoredAccount | null {
    const state = this.loadAccountStore();
    return state.accounts.find((account) => account.id === state.activeId) || null;
  }

  private retainRegistration(id: string): void {
    const state = this.loadAccountStore();
    if (state.accounts.some((account) => account.id === id)) return;
    state.accounts.push({
      id,
      profile: { issuedClientId: id },
      credentials: null,
      session: null,
      identityVerified: false
    });
    state.pendingId = id;
    this.saveAccountStore(state);
  }

  private putAccount(account: StoredAccount, activate = false): void {
    const state = this.loadAccountStore();
    const index = state.accounts.findIndex((item) => item.id === account.id);
    if (index < 0) state.accounts.push(account);
    else state.accounts[index] = account;
    if (activate) {
      state.activeId = account.id;
      if (state.pendingId === account.id) state.pendingId = null;
    }
    this.saveAccountStore(state);
  }

  private readLegacyJson<T>(key: string): T | null {
    const value = this.settingsStore.getSetting(key);
    if (!value) return null;
    try {
      return JSON.parse(value) as T;
    } catch {
      return null;
    }
  }

  private readLegacyCredentials(): StoredCredentials | null {
    const encoded = this.settingsStore.getSetting(CHATGPT_LEGACY_SETTINGS_KEYS.CREDENTIALS);
    if (!encoded || !this.isEncryptionAvailable()) return null;
    try {
      const decrypted = this.secretStorage.decryptString(Buffer.from(encoded, 'base64'));
      return JSON.parse(decrypted) as StoredCredentials;
    } catch {
      return null;
    }
  }

  private readLegacySelectedModel(): string | null {
    const value = this.settingsStore.getSetting(CHATGPT_LEGACY_SETTINGS_KEYS.SELECTED_MODEL);
    return value && value.trim().length > 0 ? value.trim() : null;
  }

  private setModelCache(models: ChatGptModelEntry[] | null, updatedAt?: number | null): void {
    const account = this.getActiveAccount();
    if (account) {
      const hasModels = Array.isArray(models) && models.length > 0;
      this.putAccount({
        ...account,
        modelCache: hasModels ? models : null,
        modelCacheUpdatedAt: hasModels ? (updatedAt ?? this.now()) : null
      });
    }
  }

  private getModelCache(): ChatGptModelEntry[] | null {
    return this.getActiveAccount()?.modelCache || null;
  }

  private assertAttempt(attempt: AuthorizationAttempt): void {
    if (this.attempt !== attempt || attempt.controller.signal.aborted) {
      throw makeOAuthError('Authorization cancelled.', 'AUTH_CANCELLED');
    }
  }

  private resolveClientId(callback: LoopbackCallbackResult, selected: StoredAccount | null): string {
    if (selected) {
      if (callback.clientId && callback.clientId !== selected.id) {
        throw makeOAuthError('The callback does not match the selected ChatGPT registration.', 'CLIENT_ID_MISMATCH');
      }
      return requireIssuedClientId(selected.id);
    }
    return requireIssuedClientId(callback.clientId);
  }

  private requireActiveAccount(): StoredAccount {
    const account = this.getActiveAccount();
    if (this.disconnecting || !account?.identityVerified || !account?.credentials?.refreshToken) {
      throw makeOAuthError('Sign in to ChatGPT to continue.', 'NOT_CONNECTED');
    }
    if (!account.session?.hasPlanUse) {
      throw makeOAuthError('ChatGPT plan usage is not enabled. Reconnect to grant access.', 'PLAN_USE_NOT_ENABLED');
    }
    return account;
  }

  private assertSession(account: StoredAccount): void {
    const current = this.getActiveAccount();
    if (current?.id !== account.id || current?.sessionId !== account.sessionId || !current.credentials) {
      throw makeOAuthError('The ChatGPT account changed. Please retry.', 'SESSION_CHANGED');
    }
  }

  private async refreshAccount(account: StoredAccount): Promise<string> {
    try {
      const refreshToken = account.credentials?.refreshToken ?? '';
      const payload = await this.refreshTokens({ clientId: account.id, refreshToken });
      this.assertSession(account);

      let idToken = account.credentials?.idToken ?? null;
      if (payload.id_token) {
        const identity = await this.validateIdToken(payload.id_token, {
          clientId: account.id,
          nonce: account.credentials?.nonce,
          requireNonce: false
        });
        this.assertSession(account);
        if (!identity.valid || identity.claims.sub !== account.profile.accountId || identity.claims.iss !== account.profile.issuer) {
          throw makeOAuthError('Refreshed ChatGPT identity could not be verified. Please reconnect.', 'INVALID_ID_TOKEN');
        }
        idToken = payload.id_token;
      }

      const active = this.getActiveAccount();
      if (!active || !account.credentials) {
        throw makeOAuthError('The ChatGPT account changed. Please retry.', 'SESSION_CHANGED');
      }

      const updated: StoredAccount = {
        ...active,
        credentials: {
          ...account.credentials,
          accessToken: payload.access_token,
          refreshToken: payload.refresh_token,
          idToken
        },
        session: sessionFromTokens(payload, account.session ?? {})
      };
      this.putAccount(updated);
      this.notify();

      if (this.disconnecting) throw makeOAuthError('ChatGPT is signing out.', 'SESSION_CHANGED');
      if (!updated.session?.hasPlanUse) {
        throw makeOAuthError('ChatGPT plan usage is not enabled. Reconnect to grant access.', 'PLAN_USE_NOT_ENABLED');
      }
      return payload.access_token;
    } catch (error) {
      const oauthCode = (error as CodedOAuthError)?.oauthCode;
      if (typeof oauthCode === 'string' && TERMINAL_REFRESH_ERRORS.has(oauthCode)) {
        const current = this.getActiveAccount();
        if (current && current.sessionId === account.sessionId) {
          this.putAccount({
            ...current,
            credentials: null,
            session: null,
            sessionId: crypto.randomUUID(),
            modelCache: null,
            modelCacheUpdatedAt: null
          });
          this.lastError = 'Your ChatGPT session expired. Please reconnect.';
          this.onSessionChanged?.();
          this.notify();
        }
      }
      throw error;
    }
  }

  private async requestAuthJson(url: string, options: { body?: URLSearchParams; signal?: AbortSignal } = {}): Promise<unknown> {
    const { body, signal } = options;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) controller.abort();
    const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);

    try {
      const response = await this.fetchFn(url, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        headers: body
          ? { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }
          : { Accept: 'application/json' },
        ...(body ? { body: body.toString() } : {}),
        signal: controller.signal
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const record = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
        const rawErr = record?.error;
        const candidate = typeof rawErr === 'string'
          ? rawErr
          : rawErr && typeof rawErr === 'object'
            ? (rawErr as Record<string, unknown>).code
            : null;
        const oauthCode = typeof candidate === 'string' && /^[a-z_]{1,80}$/.test(candidate) ? candidate : null;
        const error = makeOAuthError(
          `OpenAI authentication request failed (HTTP ${response.status}${oauthCode ? `, ${oauthCode}` : ''}).`,
          'AUTH_HTTP_ERROR'
        );
        error.oauthCode = oauthCode;
        error.status = response.status;
        throw error;
      }
      return payload;
    } catch (error) {
      if ((error as CodedOAuthError)?.code === 'AUTH_HTTP_ERROR') throw error;
      if (signal?.aborted) throw makeOAuthError('Authorization cancelled.', 'AUTH_CANCELLED');
      throw makeOAuthError('Could not reach OpenAI authentication. Please retry.', 'AUTH_NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }

  private async getDiscovery(signal?: AbortSignal): Promise<DiscoveryMetadata> {
    if (this.discoveryCache && this.discoveryCache.expiresAt > Date.now()) {
      return this.discoveryCache.value;
    }
    const payload = (await this.requestAuthJson(`${OPENAI_AUTH_BASE}/.well-known/openid-configuration`, { signal })) as Record<string, unknown> | null;
    if (payload?.issuer !== OPENAI_AUTH_BASE) {
      throw makeOAuthError('OpenAI issuer discovery failed.', 'INVALID_DISCOVERY');
    }
    const value: DiscoveryMetadata = {
      issuer: payload.issuer,
      jwksUri: trustedAuthUrl(payload.jwks_uri),
      revocationEndpoint: trustedAuthUrl(payload.revocation_endpoint)
    };
    this.discoveryCache = { value, expiresAt: Date.now() + CACHE_TTL_MS };
    return value;
  }

  private async getSigningKeys(idToken: string, signal?: AbortSignal): Promise<JwkKey[]> {
    const discovery = await this.getDiscovery(signal);
    let kid: unknown;
    try {
      kid = (JSON.parse(Buffer.from(idToken.split('.')[0], 'base64url').toString()) as { kid?: unknown }).kid;
    } catch {
      return [];
    }
    if (this.jwksCache && this.jwksCache.expiresAt > Date.now() && this.jwksCache.keys.some((key) => key.kid === kid)) {
      return this.jwksCache.keys;
    }
    const payload = (await this.requestAuthJson(discovery.jwksUri, { signal })) as { keys?: unknown } | null;
    if (!Array.isArray(payload?.keys)) {
      throw makeOAuthError('OpenAI signing keys are unavailable.', 'INVALID_JWKS');
    }
    this.jwksCache = { keys: payload.keys as JwkKey[], expiresAt: Date.now() + CACHE_TTL_MS };
    return this.jwksCache.keys;
  }

  private async validateIdToken(
    idToken: unknown,
    options: { clientId: string; nonce?: string; signal?: AbortSignal; requireNonce?: boolean }
  ): Promise<{ valid: true; claims: Record<string, unknown> } | { valid: false; error: string }> {
    if (typeof idToken !== 'string' || !idToken) {
      return { valid: false, error: 'Missing ID token.' };
    }
    const keys = await this.getSigningKeys(idToken, options.signal);
    return verifyIdToken(idToken, {
      clientId: options.clientId,
      nonce: options.nonce,
      requireNonce: options.requireNonce,
      keys
    });
  }

  private async exchangeCodeForTokens(params: {
    clientId: string;
    code: string;
    codeVerifier: string;
    redirectUri: string;
    signal?: AbortSignal;
  }): Promise<TokenPayload> {
    requireIssuedClientId(params.clientId);
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: params.clientId,
      code: params.code,
      code_verifier: params.codeVerifier,
      redirect_uri: params.redirectUri,
      resource: DEFAULT_RESOURCE
    });
    const payload = await this.requestAuthJson(OPENAI_TOKEN_URL, { body, signal: params.signal });
    return this.validateTokenResponse(payload, true);
  }

  private async refreshTokens(params: {
    clientId: string;
    refreshToken: string;
    signal?: AbortSignal;
  }): Promise<TokenPayload> {
    requireIssuedClientId(params.clientId);
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: params.clientId,
      refresh_token: params.refreshToken,
      resource: DEFAULT_RESOURCE
    });
    const payload = await this.requestAuthJson(OPENAI_TOKEN_URL, { body, signal: params.signal });
    return this.validateTokenResponse(payload, false);
  }

  private validateTokenResponse(raw: unknown, requireIdentity: boolean): TokenPayload {
    const payload = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    if (
      typeof payload?.access_token !== 'string'
      || !payload.access_token
      || typeof payload.refresh_token !== 'string'
      || !payload.refresh_token
      || (requireIdentity && (typeof payload.id_token !== 'string' || !payload.id_token))
      || typeof payload.expires_in !== 'number'
      || !Number.isFinite(payload.expires_in)
      || payload.expires_in <= 0
      || String(payload.token_type).toLowerCase() !== 'bearer'
    ) {
      throw makeOAuthError('OpenAI returned incomplete credentials. Please sign in again.', 'INVALID_TOKEN_RESPONSE');
    }
    return payload as unknown as TokenPayload;
  }

  private async revokeToken(params: { clientId: string; token: string }): Promise<boolean> {
    if (!params.token) return true;
    requireIssuedClientId(params.clientId);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const discovery = await this.getDiscovery();
        const body = new URLSearchParams({
          client_id: params.clientId,
          token: params.token,
          token_type_hint: 'refresh_token'
        });
        await this.requestAuthJson(discovery.revocationEndpoint, { body });
        return true;
      } catch (error) {
        const status = (error as CodedOAuthError)?.status;
        if (attempt || (status && status < 500)) return false;
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    }
    return false;
  }
}

/**
 * Create a ChatGptAccountManager instance.
 * @param deps - Injected adapters and lifecycle callbacks.
 * @returns Configured ChatGptAccountManager.
 */
export function createChatGptAccountManager(deps: ChatGptAccountManagerDeps): ChatGptAccountManager {
  return new ChatGptAccountManager(deps);
}
