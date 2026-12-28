import fs from 'node:fs';
import path from 'node:path';
import {
  createInitialAppUpdateState,
  GITHUB_LATEST_RELEASE_API_URL,
  GITHUB_RELEASES_OWNER,
  GITHUB_RELEASES_PAGE_URL,
  GITHUB_RELEASES_REPO,
  isNewerVersion,
  parseSemver,
  type AppUpdateState
} from '../src/shared/app-updates';

export const APP_UPDATE_CHECK_TTL_MS = 4 * 60 * 60 * 1000;
export const APP_UPDATE_TICK_INTERVAL_MS = 60 * 60 * 1000;
export const APP_UPDATE_INITIAL_DELAY_MS = 15 * 1000;
export const APP_UPDATE_RESUME_DELAY_MS = 10 * 1000;
const APP_UPDATE_FETCH_TIMEOUT_MS = 15 * 1000;

export const APP_UPDATE_SETTINGS_KEYS = {
  SKIPPED_VERSION: 'skipped_update_version'
} as const;

export interface AppUpdateFeedConfig {
  url: string;
  serverType?: 'json' | 'default';
}

export interface AppUpdateAutoUpdaterAdapter {
  setFeedURL(options: AppUpdateFeedConfig): void;
  checkForUpdates(): void;
  quitAndInstall(): void;
  on(event: 'update-downloaded', listener: () => void): void;
  on(event: 'update-not-available', listener: () => void): void;
  on(event: 'error', listener: (error: Error) => void): void;
  on(event: 'before-quit-for-update', listener: () => void): void;
  removeListener(event: 'update-downloaded', listener: () => void): void;
  removeListener(event: 'update-not-available', listener: () => void): void;
  removeListener(event: 'error', listener: (error: Error) => void): void;
  removeListener(event: 'before-quit-for-update', listener: () => void): void;
}

export interface AppUpdatePowerMonitorAdapter {
  on(event: 'resume', listener: () => void): void;
  removeListener?(event: 'resume', listener: () => void): void;
}

export interface AppUpdateSettingsStoreAdapter {
  getSetting(key: string): string | null | undefined;
  setSetting(key: string, value: string): void;
}

export interface AppUpdateLogger {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export interface ParsedGitHubRelease {
  tagName: string;
  version: string;
  name: string | null;
  body: string | null;
  htmlUrl: string;
  publishedAt: string | null;
  assetNames: string[];
}

export interface AutoUpdateEligibility {
  canAutoUpdate: boolean;
  disabledReason: string | null;
  feedConfig: AppUpdateFeedConfig | null;
}

export interface AppUpdateManagerDeps {
  currentVersion: string;
  platform: NodeJS.Platform;
  arch: string;
  isPackaged: boolean;
  execPath: string;
  autoUpdater?: AppUpdateAutoUpdaterAdapter | null;
  powerMonitor?: AppUpdatePowerMonitorAdapter;
  settingsStore?: AppUpdateSettingsStoreAdapter | null;
  fetchFn?: typeof fetch;
  fileExists?: (filePath: string) => boolean;
  now?: () => number;
  latestReleaseApiUrl?: string;
  releasesOwner?: string;
  releasesRepo?: string;
  releasesPageUrl?: string;
  checkTtlMs?: number;
  tickIntervalMs?: number;
  initialDelayMs?: number;
  resumeDelayMs?: number;
  isMainWindowVisible?: () => boolean;
  onStateChanged?: (state: AppUpdateState) => void;
  onUpdateAvailablePrompt?: (state: AppUpdateState, context: { manual: boolean }) => void;
  onUpdateDownloaded?: (state: AppUpdateState) => void;
  onBeforeQuitForUpdate?: () => void;
  onBeforeQuitAndInstall?: () => Promise<void> | void;
  logger?: AppUpdateLogger;
}

/**
 * Validate and normalize a raw GitHub latest-release REST API JSON response.
 * @param payload - Untrusted wire JSON from GitHub.
 * @param fallbackReleaseUrl - Default URL to use if html_url is missing.
 * @returns Validated release descriptor.
 */
export function parseGitHubReleasePayload(
  payload: unknown,
  fallbackReleaseUrl: string = GITHUB_RELEASES_PAGE_URL
): ParsedGitHubRelease {
  if (!payload || typeof payload !== 'object') {
    throw new Error('GitHub release response is not a JSON object.');
  }

  const record = payload as Record<string, unknown>;
  if (record.draft === true) {
    throw new Error('Latest GitHub release is still a draft.');
  }

  const tagName = typeof record.tag_name === 'string' ? record.tag_name.trim() : '';
  if (!tagName) {
    throw new Error('GitHub release response is missing tag_name.');
  }

  const parsedVersion = parseSemver(tagName);
  if (!parsedVersion) {
    throw new Error(`GitHub release tag "${tagName}" is not a valid semantic version.`);
  }

  const version = tagName.replace(/^[vV]/, '');
  const rawName = typeof record.name === 'string' ? record.name.trim() : '';
  const rawBody = typeof record.body === 'string' ? record.body.trim() : '';
  const rawHtmlUrl = typeof record.html_url === 'string' ? record.html_url.trim() : '';
  const rawPublishedAt = typeof record.published_at === 'string' ? record.published_at.trim() : '';

  const assetNames: string[] = [];
  if (Array.isArray(record.assets)) {
    for (const asset of record.assets) {
      if (asset && typeof asset === 'object') {
        const assetName = (asset as Record<string, unknown>).name;
        if (typeof assetName === 'string' && assetName.trim()) {
          assetNames.push(assetName.trim());
        }
      }
    }
  }

  return {
    tagName,
    version,
    name: rawName || null,
    body: rawBody || null,
    htmlUrl: rawHtmlUrl || fallbackReleaseUrl,
    publishedAt: rawPublishedAt || null,
    assetNames
  };
}

/**
 * Evaluate whether in-app automatic installation is supported for the running app and release assets.
 * @param options - Platform, runtime location, and release asset metadata.
 * @returns Eligibility flag, optional human-readable reason, and feed configuration.
 */
export function evaluateAutoUpdateCapability(options: {
  platform: NodeJS.Platform;
  arch: string;
  isPackaged: boolean;
  execPath: string;
  release: ParsedGitHubRelease;
  fileExists: (filePath: string) => boolean;
  releasesOwner: string;
  releasesRepo: string;
  hasAutoUpdater: boolean;
}): AutoUpdateEligibility {
  if (!options.isPackaged) {
    return {
      canAutoUpdate: false,
      disabledReason: 'Automatic updates are disabled in development mode.',
      feedConfig: null
    };
  }

  if (!options.hasAutoUpdater) {
    return {
      canAutoUpdate: false,
      disabledReason: 'In-app updater is unavailable in this environment.',
      feedConfig: null
    };
  }

  const encodedTag = encodeURIComponent(options.release.tagName);
  const baseDownloadUrl = `https://github.com/${options.releasesOwner}/${options.releasesRepo}/releases/download/${encodedTag}`;
  const lowerAssets = options.release.assetNames.map((name) => name.toLowerCase());

  if (options.platform === 'win32') {
    const updateExePath = path.join(path.dirname(options.execPath), '..', 'Update.exe');
    if (!options.fileExists(updateExePath)) {
      return {
        canAutoUpdate: false,
        disabledReason: 'Windows Squirrel updater (Update.exe) was not found. Download the installer manually from GitHub Releases.',
        feedConfig: null
      };
    }

    const hasReleasesFile = options.release.assetNames.includes('RELEASES');
    const hasNupkg = lowerAssets.some((name) => name.endsWith('.nupkg'));
    if (!hasReleasesFile || !hasNupkg) {
      return {
        canAutoUpdate: false,
        disabledReason: 'This release does not include Windows auto-update files yet. Download it from GitHub Releases.',
        feedConfig: null
      };
    }

    return {
      canAutoUpdate: true,
      disabledReason: null,
      feedConfig: { url: baseDownloadUrl }
    };
  }

  if (options.platform === 'darwin') {
    if (options.execPath.includes('/AppTranslocation/')) {
      return {
        canAutoUpdate: false,
        disabledReason: 'Move ActionSight.app to the Applications folder to enable automatic updates.',
        feedConfig: null
      };
    }

    if (options.execPath.startsWith('/Volumes/')) {
      return {
        canAutoUpdate: false,
        disabledReason: 'ActionSight is running from a disk image. Drag it to the Applications folder to enable automatic updates.',
        feedConfig: null
      };
    }

    const manifestName = `releases-darwin-${options.arch}.json`;
    const hasManifest = lowerAssets.includes(manifestName.toLowerCase());
    const hasMatchingZip = lowerAssets.some(
      (name) => name.endsWith('.zip') && name.includes('darwin') && name.includes(options.arch.toLowerCase())
    ) || lowerAssets.some((name) => name.endsWith('.zip') && name.includes('darwin'));

    if (!hasManifest || !hasMatchingZip) {
      return {
        canAutoUpdate: false,
        disabledReason: 'This release does not include a macOS auto-update manifest for this architecture. Download it from GitHub Releases.',
        feedConfig: null
      };
    }

    return {
      canAutoUpdate: true,
      disabledReason: null,
      feedConfig: {
        url: `${baseDownloadUrl}/${manifestName}`,
        serverType: 'json'
      }
    };
  }

  return {
    canAutoUpdate: false,
    disabledReason: 'Automatic updates are supported on Windows and macOS only. Download new releases from GitHub.',
    feedConfig: null
  };
}

/**
 * Coordinates periodic zero-download update checks against GitHub Releases
 * and consent-gated downloading/installing via Electron's native autoUpdater.
 */
export class AppUpdateManager {
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly isPackaged: boolean;
  private readonly execPath: string;
  private readonly autoUpdater: AppUpdateAutoUpdaterAdapter | null;
  private readonly powerMonitor?: AppUpdatePowerMonitorAdapter;
  private readonly settingsStore: AppUpdateSettingsStoreAdapter | null;
  private readonly fetchFn: typeof fetch;
  private readonly fileExists: (filePath: string) => boolean;
  private readonly now: () => number;
  private readonly latestReleaseApiUrl: string;
  private readonly releasesOwner: string;
  private readonly releasesRepo: string;
  private readonly releasesPageUrl: string;
  private readonly checkTtlMs: number;
  private readonly tickIntervalMs: number;
  private readonly initialDelayMs: number;
  private readonly resumeDelayMs: number;
  private readonly isMainWindowVisible: () => boolean;
  private readonly onStateChanged?: (state: AppUpdateState) => void;
  private readonly onUpdateAvailablePrompt?: (state: AppUpdateState, context: { manual: boolean }) => void;
  private readonly onUpdateDownloaded?: (state: AppUpdateState) => void;
  private readonly onBeforeQuitForUpdate?: () => void;
  private readonly onBeforeQuitAndInstall?: () => Promise<void> | void;
  private readonly logger: AppUpdateLogger;

  private state: AppUpdateState;
  private pendingFeedConfig: AppUpdateFeedConfig | null = null;
  private inFlightCheck: Promise<AppUpdateState> | null = null;
  private lastCheckTimestampMs: number | null = null;
  private lastPromptedVersion: string | null = null;
  private pendingVisiblePromptVersion: string | null = null;
  private listenersAttached = false;
  private initialTimer: ReturnType<typeof setTimeout> | null = null;
  private resumeTimer: ReturnType<typeof setTimeout> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;

  private readonly handleResume = (): void => {
    if (this.resumeTimer) {
      return;
    }
    this.resumeTimer = setTimeout(() => {
      this.resumeTimer = null;
      void this.checkForUpdates({ manual: false });
    }, this.resumeDelayMs);
    this.resumeTimer.unref?.();
  };

  private readonly handleUpdateDownloaded = (): void => {
    if (this.state.phase !== 'downloading' && this.state.phase !== 'available') {
      return;
    }
    this.state = {
      ...this.state,
      phase: 'downloaded',
      error: null
    };
    this.emitStateChanged();
    if (!this.isMainWindowVisible()) {
      this.pendingVisiblePromptVersion = this.state.latestVersion;
    }
    this.onUpdateDownloaded?.(this.getState());
  };

  private readonly handleUpdateNotAvailable = (): void => {
    if (this.state.phase !== 'downloading') {
      return;
    }
    this.state = {
      ...this.state,
      phase: 'error',
      error: 'The update package could not be downloaded from the updater feed. Please download it from GitHub Releases.'
    };
    this.emitStateChanged();
  };

  private readonly handleUpdaterError = (error: Error): void => {
    const message = error instanceof Error ? error.message : String(error);
    this.logger.warn('[AppUpdateManager] autoUpdater error:', message);
    if (this.state.phase !== 'downloading') {
      return;
    }
    this.state = {
      ...this.state,
      phase: 'error',
      error: message || 'Failed to download the update.'
    };
    this.emitStateChanged();
  };

  private readonly handleBeforeQuitForUpdate = (): void => {
    this.onBeforeQuitForUpdate?.();
  };

  /**
   * Create an AppUpdateManager instance with injected platform, updater, and UI callbacks.
   * @param deps - Manager dependencies and timing configuration.
   */
  constructor(deps: AppUpdateManagerDeps) {
    this.platform = deps.platform;
    this.arch = deps.arch;
    this.isPackaged = deps.isPackaged;
    this.execPath = deps.execPath;
    this.autoUpdater = deps.autoUpdater ?? null;
    this.powerMonitor = deps.powerMonitor;
    this.settingsStore = deps.settingsStore ?? null;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.fileExists = deps.fileExists ?? fs.existsSync;
    this.now = deps.now ?? Date.now;
    this.latestReleaseApiUrl = deps.latestReleaseApiUrl ?? GITHUB_LATEST_RELEASE_API_URL;
    this.releasesOwner = deps.releasesOwner ?? GITHUB_RELEASES_OWNER;
    this.releasesRepo = deps.releasesRepo ?? GITHUB_RELEASES_REPO;
    this.releasesPageUrl = deps.releasesPageUrl ?? GITHUB_RELEASES_PAGE_URL;
    this.checkTtlMs = deps.checkTtlMs ?? APP_UPDATE_CHECK_TTL_MS;
    this.tickIntervalMs = deps.tickIntervalMs ?? APP_UPDATE_TICK_INTERVAL_MS;
    this.initialDelayMs = deps.initialDelayMs ?? APP_UPDATE_INITIAL_DELAY_MS;
    this.resumeDelayMs = deps.resumeDelayMs ?? APP_UPDATE_RESUME_DELAY_MS;
    this.isMainWindowVisible = deps.isMainWindowVisible ?? (() => true);
    this.onStateChanged = deps.onStateChanged;
    this.onUpdateAvailablePrompt = deps.onUpdateAvailablePrompt;
    this.onUpdateDownloaded = deps.onUpdateDownloaded;
    this.onBeforeQuitForUpdate = deps.onBeforeQuitForUpdate;
    this.onBeforeQuitAndInstall = deps.onBeforeQuitAndInstall;
    this.logger = deps.logger ?? console;

    this.state = createInitialAppUpdateState(deps.currentVersion);
    this.state.releaseUrl = this.releasesPageUrl;
  }

  /**
   * Start background update checks (startup delay, periodic hourly tick with TTL, and wake-from-sleep).
   */
  start(): void {
    this.attachAutoUpdaterListeners();
    if (this.tickTimer) {
      return;
    }

    this.initialTimer = setTimeout(() => {
      this.initialTimer = null;
      void this.checkForUpdates({ manual: false });
    }, this.initialDelayMs);
    this.initialTimer.unref?.();

    this.tickTimer = setInterval(() => {
      void this.checkForUpdates({ manual: false });
    }, this.tickIntervalMs);
    this.tickTimer.unref?.();

    this.powerMonitor?.on('resume', this.handleResume);
  }

  /**
   * Stop scheduled timers and detach power monitor and autoUpdater event listeners.
   */
  stop(): void {
    if (this.initialTimer) {
      clearTimeout(this.initialTimer);
      this.initialTimer = null;
    }
    if (this.resumeTimer) {
      clearTimeout(this.resumeTimer);
      this.resumeTimer = null;
    }
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.powerMonitor?.removeListener?.('resume', this.handleResume);
    this.detachAutoUpdaterListeners();
  }

  /**
   * Return a snapshot copy of the current update state.
   * @returns Current AppUpdateState.
   */
  getState(): AppUpdateState {
    return { ...this.state };
  }

  /**
   * Check GitHub Releases for a newer version without downloading anything.
   * @param options - Optional manual/force flags bypassing the background TTL and skip preference.
   * @returns Updated AppUpdateState snapshot.
   */
  async checkForUpdates(options: { manual?: boolean; force?: boolean } = {}): Promise<AppUpdateState> {
    const manual = Boolean(options.manual);
    const force = Boolean(options.force);

    if (this.state.phase === 'downloading' || this.state.phase === 'downloaded') {
      return this.getState();
    }

    if (this.inFlightCheck) {
      return this.inFlightCheck;
    }

    if (!manual && !force && this.lastCheckTimestampMs !== null) {
      if (this.now() - this.lastCheckTimestampMs < this.checkTtlMs) {
        return this.getState();
      }
    }

    const promise = this.executeCheck(manual).finally(() => {
      if (this.inFlightCheck === promise) {
        this.inFlightCheck = null;
      }
    });
    this.inFlightCheck = promise;
    return promise;
  }

  /**
   * Download the previously discovered update after explicit user consent.
   * @returns Result object indicating whether the download started.
   */
  async downloadUpdate(): Promise<{ success: boolean; state: AppUpdateState; error?: string }> {
    const canStartFromCurrentPhase =
      this.state.phase === 'available'
      || (this.state.phase === 'error' && this.state.latestVersion !== null && this.pendingFeedConfig !== null);

    if (!canStartFromCurrentPhase || !this.state.canAutoUpdate || !this.pendingFeedConfig) {
      const error = this.state.autoUpdateDisabledReason || 'No downloadable update is currently available.';
      return { success: false, state: this.getState(), error };
    }

    if (!this.autoUpdater) {
      const error = 'In-app updater is unavailable in this environment.';
      return { success: false, state: this.getState(), error };
    }

    this.attachAutoUpdaterListeners();
    this.pendingVisiblePromptVersion = null;
    this.state = {
      ...this.state,
      phase: 'downloading',
      error: null
    };
    this.emitStateChanged();

    try {
      this.autoUpdater.setFeedURL(this.pendingFeedConfig);
      this.autoUpdater.checkForUpdates();
      return { success: true, state: this.getState() };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.state = {
        ...this.state,
        phase: 'error',
        error: message || 'Failed to start update download.'
      };
      this.emitStateChanged();
      return { success: false, state: this.getState(), error: this.state.error ?? message };
    }
  }

  /**
   * Flush app state via callback and restart the app to install a downloaded update.
   * @returns Result object indicating whether installation was triggered.
   */
  async installDownloadedUpdate(): Promise<{ success: boolean; error?: string }> {
    if (this.state.phase !== 'downloaded') {
      return { success: false, error: 'No downloaded update is ready to install.' };
    }
    if (!this.autoUpdater) {
      return { success: false, error: 'In-app updater is unavailable in this environment.' };
    }

    try {
      await this.onBeforeQuitAndInstall?.();
      this.autoUpdater.quitAndInstall();
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error('[AppUpdateManager] Failed to quit and install update:', message);
      return { success: false, error: message };
    }
  }

  /**
   * Persist a version to skip so background update checks do not prompt for it again.
   * @param version - Version string to skip.
   * @returns Current AppUpdateState snapshot.
   */
  skipVersion(version: string): AppUpdateState {
    const normalized = version.trim().replace(/^[vV]/, '');
    if (normalized) {
      this.settingsStore?.setSetting(APP_UPDATE_SETTINGS_KEYS.SKIPPED_VERSION, normalized);
      if (this.pendingVisiblePromptVersion === normalized) {
        this.pendingVisiblePromptVersion = null;
      }
    }
    return this.getState();
  }

  /**
   * Deliver a queued update prompt once the main window becomes visible.
   */
  flushPendingPrompt(): void {
    if (!this.isMainWindowVisible() || !this.pendingVisiblePromptVersion) {
      return;
    }

    const version = this.pendingVisiblePromptVersion;
    if (this.state.latestVersion !== version) {
      this.pendingVisiblePromptVersion = null;
      return;
    }

    if (this.state.phase === 'downloaded') {
      this.pendingVisiblePromptVersion = null;
      this.onUpdateDownloaded?.(this.getState());
      return;
    }

    if (this.state.phase === 'available') {
      this.pendingVisiblePromptVersion = null;
      this.onUpdateAvailablePrompt?.(this.getState(), { manual: false });
    }
  }

  private async executeCheck(manual: boolean): Promise<AppUpdateState> {
    const previousState = this.state;
    this.state = {
      ...this.state,
      phase: 'checking',
      error: null
    };
    this.emitStateChanged();

    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, APP_UPDATE_FETCH_TIMEOUT_MS);
    timeoutId.unref?.();

    try {
      const response = await this.fetchFn(this.latestReleaseApiUrl, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `ActionSight/${this.state.currentVersion}`
        },
        signal: controller.signal
      });

      if (!response.ok) {
        throw new Error(`GitHub Releases check failed with HTTP ${response.status}.`);
      }

      const payload: unknown = await response.json();
      const release = parseGitHubReleasePayload(payload, this.releasesPageUrl);
      const checkedAtMs = this.now();
      this.lastCheckTimestampMs = checkedAtMs;
      const checkedAtIso = new Date(checkedAtMs).toISOString();

      if (!isNewerVersion(release.version, this.state.currentVersion)) {
        this.pendingFeedConfig = null;
        this.pendingVisiblePromptVersion = null;
        this.state = {
          phase: 'up-to-date',
          currentVersion: this.state.currentVersion,
          latestVersion: release.version,
          releaseTag: release.tagName,
          releaseName: release.name,
          releaseNotes: null,
          releaseUrl: release.htmlUrl,
          publishedAt: release.publishedAt,
          canAutoUpdate: false,
          autoUpdateDisabledReason: null,
          lastCheckedAt: checkedAtIso,
          error: null
        };
        this.emitStateChanged();
        return this.getState();
      }

      const eligibility = evaluateAutoUpdateCapability({
        platform: this.platform,
        arch: this.arch,
        isPackaged: this.isPackaged,
        execPath: this.execPath,
        release,
        fileExists: this.fileExists,
        releasesOwner: this.releasesOwner,
        releasesRepo: this.releasesRepo,
        hasAutoUpdater: this.autoUpdater !== null
      });

      this.pendingFeedConfig = eligibility.feedConfig;
      this.state = {
        phase: 'available',
        currentVersion: this.state.currentVersion,
        latestVersion: release.version,
        releaseTag: release.tagName,
        releaseName: release.name,
        releaseNotes: release.body,
        releaseUrl: release.htmlUrl,
        publishedAt: release.publishedAt,
        canAutoUpdate: eligibility.canAutoUpdate,
        autoUpdateDisabledReason: eligibility.disabledReason,
        lastCheckedAt: checkedAtIso,
        error: null
      };
      this.emitStateChanged();

      this.maybePromptAvailableUpdate(release.version, manual);
      return this.getState();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn('[AppUpdateManager] Update check failed:', message);

      if (!manual && previousState.phase === 'available') {
        this.state = previousState;
        this.emitStateChanged();
        return this.getState();
      }

      this.state = {
        ...previousState,
        phase: manual ? 'error' : previousState.phase === 'checking' ? 'idle' : previousState.phase,
        error: manual ? message : null
      };
      this.emitStateChanged();
      return this.getState();
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private maybePromptAvailableUpdate(version: string, manual: boolean): void {
    const snapshot = this.getState();
    if (manual) {
      this.lastPromptedVersion = version;
      this.pendingVisiblePromptVersion = null;
      this.onUpdateAvailablePrompt?.(snapshot, { manual: true });
      return;
    }

    const skippedVersion = (this.settingsStore?.getSetting(APP_UPDATE_SETTINGS_KEYS.SKIPPED_VERSION) || '').trim();
    if (skippedVersion && skippedVersion === version) {
      return;
    }

    if (this.lastPromptedVersion === version) {
      return;
    }

    this.lastPromptedVersion = version;
    if (!this.isMainWindowVisible()) {
      this.pendingVisiblePromptVersion = version;
    }
    this.onUpdateAvailablePrompt?.(snapshot, { manual: false });
  }

  private attachAutoUpdaterListeners(): void {
    if (!this.autoUpdater || this.listenersAttached) {
      return;
    }
    this.listenersAttached = true;
    this.autoUpdater.on('update-downloaded', this.handleUpdateDownloaded);
    this.autoUpdater.on('update-not-available', this.handleUpdateNotAvailable);
    this.autoUpdater.on('error', this.handleUpdaterError);
    this.autoUpdater.on('before-quit-for-update', this.handleBeforeQuitForUpdate);
  }

  private detachAutoUpdaterListeners(): void {
    if (!this.autoUpdater || !this.listenersAttached) {
      return;
    }
    this.listenersAttached = false;
    this.autoUpdater.removeListener('update-downloaded', this.handleUpdateDownloaded);
    this.autoUpdater.removeListener('update-not-available', this.handleUpdateNotAvailable);
    this.autoUpdater.removeListener('error', this.handleUpdaterError);
    this.autoUpdater.removeListener('before-quit-for-update', this.handleBeforeQuitForUpdate);
  }

  private emitStateChanged(): void {
    this.onStateChanged?.(this.getState());
  }
}

/**
 * Factory helper to create an AppUpdateManager instance.
 * @param deps - Manager dependencies and lifecycle callbacks.
 * @returns Configured AppUpdateManager.
 */
export function createAppUpdateManager(deps: AppUpdateManagerDeps): AppUpdateManager {
  return new AppUpdateManager(deps);
}
