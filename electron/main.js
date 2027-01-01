const { app, BrowserWindow, ipcMain, Tray, Menu, Notification, autoUpdater, clipboard, dialog, powerMonitor, safeStorage, shell } = require('electron');

app.commandLine.appendSwitch('disable-features', 'WebAuthentication,WebAuthenticationCable');
app.commandLine.appendSwitch('disable-bluetooth');

const path = require('path');
const fs = require('fs');
const { randomUUID } = require('crypto');
const log = require('electron-log');
const Database = require('./database');
const { migrateLegacyUserDataDatabase } = require('./user-data-migration');
const { AppDataTransferService } = require('./app-data-transfer');
const HistorySearchService = require('./history-search');
const ClipboardManager = require('./clipboard');
const WorkflowManager = require('./workflow-manager');
const HotkeyManager = require('./hotkey-manager');
const ScreenshotCaptureService = require('./screenshot-capture');
const { GoogleDriveSyncProvider } = require('./google-drive-sync-provider');
const { SyncEngine } = require('./sync-engine');
const { initPromptTemplateCatalogManager, getPromptTemplateCatalog } = require('./prompt-template-config');
const { createOpenRouterManager } = require('../dist/electron/electron/openrouter-manager');
const { createChatGptAccountManager } = require('../dist/electron/electron/chatgpt-account-manager');
const { createOpenAiCompatibleManager } = require('../dist/electron/electron/openai-compatible-manager');
const { createOpenAiCompatibleTransport } = require('../dist/electron/electron/openai-compatible-client');
const { createDirectByokManager } = require('../dist/electron/electron/direct-byok-manager');
const { createModelDiscoveryScheduler } = require('../dist/electron/electron/model-discovery-scheduler');
const { createAppUpdateManager } = require('../dist/electron/electron/app-update-manager');
const { createWebSearchProviderManager } = require('../dist/electron/electron/web-search-providers');
const { createEmptyWebSearchStatus } = require('../dist/electron/src/shared/web-search-providers');
const {
  createDirectByokTransport,
  transcribeAudioWithOpenAi
} = require('../dist/electron/electron/direct-byok-client');
const { isDirectByokModelId } = require('../dist/electron/src/shared/direct-byok-providers');
const {
  getOpenAiCompatiblePreset,
  isOpenAiCompatibleModelId,
  parseOpenAiCompatModelId
} = require('../dist/electron/src/shared/openai-compatible-presets');
const {
  transcribeAudio,
  streamChatCompletion,
  generateChatCompletion,
  buildRequestPayload,
  consumeFullStream,
  normalizeProviderError
} = require('./ai-provider-client');
const { createAiExecutionEngine } = require('../dist/electron/electron/ai-execution');
const { ToolApprovalGate } = require('../dist/electron/electron/tool-runtime');
const {
  getToolApprovalSettings,
  setToolApprovalSettings,
  resetBlockedFilePatterns
} = require('../dist/electron/electron/tool-approval-settings');
const { AttachmentManager } = require('../dist/electron/electron/attachment-manager');
const { createAudioTranscriptionService } = require('../dist/electron/electron/audio-transcription');
const {
  createOpenRouterProviderAdapter,
  createChatGptProviderAdapter,
  createOpenAiCompatibleProviderAdapter,
  createDirectByokProviderAdapter
} = require('../dist/electron/electron/ai-provider-adapters');
const { createWebAccessManager, CACHE_DIR_NAME } = require('../dist/electron/electron/web-access-manager');
const {
  normalizeTrustedExternalUrl,
  openUrlInDefaultBrowser,
  attachExternalNavigationGuards,
  markWebContentsForInternalNavigation
} = require('./external-link-handler');
const {
  getAppTheme,
  setAppTheme,
  initializeAppThemeSetting
} = require('./ui-theme-settings');
const {
  getUsageDisplaySettings,
  setUsageDisplaySettings
} = require('./usage-display-settings');
const { estimateTurnCostUsd } = require('../dist/electron/src/shared/token-usage');
const { loadSupportConfig } = require('./support-config');

if (require('electron-squirrel-startup')) app.quit();

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

let mainWindow;
let supportConfig;
let db;
let aiExecutionEngine;
let toolApprovalGate;
let attachmentManager;
let audioTranscriptionService = null;
let appDataTransfer;
let historySearch;
let clipboardManager;
let workflowManager;
let hotkeyManager;
let screenshotCaptureService;
let syncProvider;
let syncEngine;
let tray = null;
let originalBounds = null;
let openRouterManager = null;
let chatGptSessionManager = null;
let openAiCompatibleManager = null;
let directByokManager = null;
let modelDiscoveryScheduler = null;
let appUpdateManager = null;
let isAutoUpdateInstallInProgress = false;
let isUpdateDialogOpen = false;
let activeUpdateNotification = null;
let suppressNextManualUpdatePrompt = false;
let webSearchManager = null;
const APP_SYNC_FILE_SUFFIX = '.pcsync.json';
const MAX_ATTACHMENT_FILE_BYTES = 20 * 1024 * 1024;
const IMAGE_MIME_BY_EXTENSION = Object.freeze({
  '.avif': 'image/avif',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.ico': 'image/x-icon'
});
const SETTINGS_KEYS = {
  ONBOARDING_SEEN: 'onboarding_seen',
  TRAY_TIP_SHOWN: 'tray_tip_shown',
  DEFAULT_TEMPLATE_ID: 'default_template_id',
  LAUNCH_AT_LOGIN: 'launch_at_login'
};

const LAUNCH_AT_LOGIN_ARG = '--launch-at-login';

// Set dev mode environment variable for preload script
if (process.argv.includes('--dev')) {
  process.env.IS_DEV_MODE = 'true';
}

// Debug logging flag (works for installed apps too)
const IS_DEBUG_LOG = process.argv.includes('--debug-log') || process.argv.includes('--dev');
process.env.IS_DEBUG_LOG = IS_DEBUG_LOG ? 'true' : 'false';

// Optional devtools flag for installed apps
const SHOULD_OPEN_DEVTOOLS = process.argv.includes('--devtools') || process.argv.includes('--dev');

// ---- Logging setup (early) ----
// electron-log writes to: app.getPath('userData')/logs by default.
// We keep it mostly quiet unless --debug-log is passed.
log.transports.file.level = IS_DEBUG_LOG ? 'debug' : 'info';
log.transports.console.level = IS_DEBUG_LOG ? 'debug' : 'info';

// Mirror main console.* into electron-log (so your existing console.log keeps working)
const _console = {
  log: console.log,
  info: console.info,
  warn: console.warn,
  error: console.error,
};
console.log = (...args) => { _console.log(...args); log.info(...args); };
console.info = (...args) => { _console.info(...args); log.info(...args); };
console.warn = (...args) => { _console.warn(...args); log.warn(...args); };
console.error = (...args) => { _console.error(...args); log.error(...args); };

process.on('uncaughtException', (err) => {
  log.error('[Main] uncaughtException', err);
});
process.on('unhandledRejection', (reason) => {
  log.error('[Main] unhandledRejection', reason);
});

function attachWebContentsDebugLogging(wc, label) {
  if (!IS_DEBUG_LOG || !wc) return;

  wc.on('console-message', (_event, level, message, line, sourceId) => {
    const lvl = level >= 3 ? 'error' : level === 2 ? 'warn' : 'info';
    log[lvl](`[${label}] ${message} (${sourceId}:${line})`);
  });

  wc.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    log.warn(`[${label}] did-fail-load code=${errorCode} desc=${errorDescription} url=${validatedURL} mainFrame=${isMainFrame}`);
  });

  wc.on('render-process-gone', (_event, details) => {
    log.error(`[${label}] render-process-gone reason=${details.reason} exitCode=${details.exitCode}`);
  });

  wc.on('unresponsive', () => {
    log.warn(`[${label}] webContents unresponsive`);
  });
}

/**
 * Broadcast an IPC message payload to every open renderer window.
 * @param {string} channel - IPC channel name.
 * @param {unknown} payload - Serializable payload.
 * @returns {void}
 */
function broadcastToWindows(channel, payload) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send(channel, payload);
    }
  }
}

/**
 * Broadcast app theme changes to every renderer window.
 * @param {'light'|'dark'} theme - Effective app theme.
 * @returns {void}
 */
function broadcastAppThemeChanged(theme) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send('app-theme-changed', theme);
    }
  }
}

/**
 * Broadcast sync status updates to every renderer window.
 * @param {object} status
 * @returns {void}
 */
function broadcastSyncStatusChanged(status) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send('sync-status-changed', status || {});
    }
  }
}

/**
 * Broadcast data refresh signal after remote sync changes are applied.
 * @param {object} payload
 * @returns {void}
 */
function broadcastSyncDataChanged(payload) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send('sync-data-changed', payload || {});
    }
  }
}



/**
 * Normalize an optional ISO-like timestamp string.
 * @param {unknown} value - Raw timestamp value.
 * @returns {string|null}
 */
function normalizeOptionalTimestamp(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString();
}

/**
 * Normalize attachment display filename.
 * @param {unknown} value - Raw filename candidate.
 * @param {string} fallbackName - Fallback filename.
 * @returns {string}
 */
function normalizeAttachmentFilename(value, fallbackName) {
  if (typeof value !== 'string') return fallbackName;
  const trimmed = value.trim();
  return trimmed || fallbackName;
}

/**
 * Ensure one filename has a `.pdf` suffix.
 * @param {string} filename - Input filename.
 * @returns {string}
 */
function ensurePdfFilename(filename) {
  if (String(filename).toLowerCase().endsWith('.pdf')) return filename;
  return `${filename}.pdf`;
}

/**
 * Normalize one local attachment path string.
 * @param {unknown} value
 * @returns {string}
 */
function normalizeAttachmentPath(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (!path.isAbsolute(trimmed)) return '';
  return path.normalize(trimmed);
}

/**
 * Resolve MIME type for one attachment path using expected attachment type.
 * @param {string} filePath
 * @param {string} expectedType
 * @param {string} hintedMimeType
 * @returns {string}
 */
function resolveAttachmentMimeType(filePath, expectedType, hintedMimeType) {
  const extension = path.extname(String(filePath || '')).toLowerCase();
  const normalizedExpectedType = expectedType === 'pdf' ? 'pdf' : expectedType === 'image' ? 'image' : '';
  const normalizedHint = typeof hintedMimeType === 'string' ? hintedMimeType.trim().toLowerCase() : '';
  const isImageHint = normalizedHint.startsWith('image/');
  const isPdfHint = normalizedHint === 'application/pdf';

  if (normalizedExpectedType === 'pdf') {
    if (isPdfHint) return 'application/pdf';
    return extension === '.pdf' ? 'application/pdf' : '';
  }

  if (normalizedExpectedType === 'image') {
    if (IMAGE_MIME_BY_EXTENSION[extension]) return IMAGE_MIME_BY_EXTENSION[extension];
    if (isImageHint) return normalizedHint;
    return '';
  }

  if (extension === '.pdf') return 'application/pdf';
  if (IMAGE_MIME_BY_EXTENSION[extension]) return IMAGE_MIME_BY_EXTENSION[extension];
  if (isPdfHint) return 'application/pdf';
  if (isImageHint) return normalizedHint;
  return '';
}

/**
 * Resolve one local file reference into renderer attachment payload.
 * @param {unknown} payload
 * @returns {{success: boolean, attachment?: {type: 'image'|'pdf', name: string, dataUrl: string}, error?: string}}
 */
function resolveAttachmentFilePayload(payload) {
  try {
    const attachmentPath = normalizeAttachmentPath(payload?.path);
    if (!attachmentPath) {
      return { success: false, error: 'Invalid attachment path.' };
    }

    if (!fs.existsSync(attachmentPath)) {
      return { success: false, error: 'Attachment file was not found.' };
    }

    const stat = fs.statSync(attachmentPath);
    if (!stat.isFile()) {
      return { success: false, error: 'Attachment path is not a file.' };
    }

    if (!Number.isFinite(stat.size) || stat.size <= 0) {
      return { success: false, error: 'Attachment file is empty.' };
    }

    if (stat.size > MAX_ATTACHMENT_FILE_BYTES) {
      return { success: false, error: 'Attachment file is too large.' };
    }

    const expectedType = typeof payload?.type === 'string' ? payload.type.trim().toLowerCase() : '';
    const hintedMimeType = typeof payload?.mimeType === 'string' ? payload.mimeType.trim().toLowerCase() : '';
    const mimeType = resolveAttachmentMimeType(attachmentPath, expectedType, hintedMimeType);
    if (!mimeType) {
      return { success: false, error: 'Unsupported attachment type. Use image or PDF files.' };
    }

    const defaultName = path.basename(attachmentPath) || (mimeType === 'application/pdf' ? 'document.pdf' : 'image');
    const requestedName = normalizeAttachmentFilename(payload?.name, defaultName);
    const outputName = mimeType === 'application/pdf' ? ensurePdfFilename(requestedName) : requestedName;
    const fileBuffer = fs.readFileSync(attachmentPath);
    const base64 = fileBuffer.toString('base64');
    const dataUrl = `data:${mimeType};base64,${base64}`;
    return {
      success: true,
      attachment: {
        type: mimeType === 'application/pdf' ? 'pdf' : 'image',
        name: outputName,
        dataUrl
      }
    };
  } catch (error) {
    return { success: false, error: error?.message || 'Failed to read attachment file.' };
  }
}

/**
 * Capture one screenshot attachment via snipping overlay.
 * @returns {Promise<{success: boolean, cancelled?: boolean, attachment?: {type: 'image', name: string, dataUrl: string}, error?: string}>}
 */
async function captureScreenshotAttachmentPayload() {
  if (!screenshotCaptureService) {
    return { success: false, error: 'Screenshot capture service is unavailable.' };
  }

  const shouldTemporarilyHideMainWindow = Boolean(
    mainWindow
    && !mainWindow.isDestroyed()
    && mainWindow.isVisible()
  );

  try {
    if (shouldTemporarilyHideMainWindow) {
      mainWindow.hide();
      await new Promise((resolve) => setTimeout(resolve, 120));
    }

    const captureResult = await screenshotCaptureService.captureForTemplate({ allowScreenshotInput: true });
    if (captureResult?.cancelled) {
      return { success: true, cancelled: true };
    }

    const attachment = Array.isArray(captureResult?.selectedAttachments)
      ? captureResult.selectedAttachments[0]
      : null;
    const name = normalizeAttachmentFilename(attachment?.name, 'screenshot.png');
    const dataUrl = typeof attachment?.dataUrl === 'string' ? attachment.dataUrl.trim() : '';
    if (!dataUrl.startsWith('data:image/')) {
      return { success: false, error: 'Screenshot payload is invalid.' };
    }

    return {
      success: true,
      cancelled: false,
      attachment: {
        type: 'image',
        name,
        dataUrl
      }
    };
  } catch (error) {
    return { success: false, error: error?.message || 'Failed to capture screenshot.' };
  } finally {
    if (shouldTemporarilyHideMainWindow && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  }
}

/**
 * Parse import/export scope flags from renderer payload.
 * @param {object} payload
 * @returns {{includeTemplates: boolean, includeHistory: boolean}}
 */
function parseAppDataScope(payload = {}) {
  const scopeValue = typeof payload?.scope === 'string' ? payload.scope.trim().toLowerCase() : '';
  if (scopeValue === 'templates') {
    return { includeTemplates: true, includeHistory: false };
  }
  if (scopeValue === 'history') {
    return { includeTemplates: false, includeHistory: true };
  }
  if (scopeValue === 'both') {
    return { includeTemplates: true, includeHistory: true };
  }

  const includeTemplates = payload?.includeTemplates !== false;
  const includeHistory = payload?.includeHistory !== false;
  return { includeTemplates, includeHistory };
}

/**
 * Build default sync-file basename for one selected scope.
 * @param {{includeTemplates: boolean, includeHistory: boolean}} scope
 * @returns {string}
 */
function buildDefaultSyncFilename(scope) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  if (scope.includeTemplates && scope.includeHistory) {
    return `actionsight-data-${timestamp}${APP_SYNC_FILE_SUFFIX}`;
  }
  if (scope.includeTemplates) {
    return `actionsight-templates-${timestamp}${APP_SYNC_FILE_SUFFIX}`;
  }
  return `actionsight-history-${timestamp}${APP_SYNC_FILE_SUFFIX}`;
}

/**
 * Ensure exported file path ends with the preferred sync suffix.
 * @param {string} filePath
 * @returns {string}
 */
function ensureSyncFileSuffix(filePath) {
  if (typeof filePath !== 'string') return '';
  const trimmed = filePath.trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase().endsWith(APP_SYNC_FILE_SUFFIX)) {
    return trimmed;
  }
  return `${trimmed}${APP_SYNC_FILE_SUFFIX}`;
}

/**
 * Parse and validate bulk-delete period payload from renderer.
 * @param {object} payload - Raw payload.
 * @returns {{success: boolean, range?: {dateFrom: string|null, dateTo: string|null}, error?: string}}
 */
function parseBulkDeleteRangePayload(payload = {}) {
  const dateFrom = normalizeOptionalTimestamp(payload?.dateFrom);
  const dateTo = normalizeOptionalTimestamp(payload?.dateTo);

  if (typeof payload?.dateFrom === 'string' && payload.dateFrom.trim() && !dateFrom) {
    return { success: false, error: 'Invalid dateFrom value.' };
  }
  if (typeof payload?.dateTo === 'string' && payload.dateTo.trim() && !dateTo) {
    return { success: false, error: 'Invalid dateTo value.' };
  }
  if (dateFrom && dateTo && Date.parse(dateFrom) > Date.parse(dateTo)) {
    return { success: false, error: 'dateFrom must be earlier than or equal to dateTo.' };
  }
  if (!dateFrom && !dateTo) {
    return { success: false, error: 'A dateFrom or dateTo value is required.' };
  }

  return {
    success: true,
    range: { dateFrom, dateTo }
  };
}





/**
 * Generate a request correlation id for routing/probe logs.
 * @returns {string}
 */
function createCorrelationId() {
  if (typeof randomUUID === 'function') {
    return randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}



/**
 * Build routing parameters for an LLM request.
 * @param {string} selectedModel - UI-selected model identifier.
 * @param {Object} options - Additional routing options.
 * @param {string|null} [options.correlationId] - Correlation id for logging.
 * @param {string} [options.reasoningEffort] - Reasoning effort level (e.g. 'none', 'low', 'medium', 'high').
 * @returns {{model: string, fallbackModels: string[]|null, allowedModels: string[]|null, selectedModel: string, routingMode: string, localFallbackCandidates: string[]}}
 */


/**
 * Broadcast sanitized ChatGPT session state to all renderer windows.
 * @returns {void}
 */
function broadcastChatGptStatusChanged() {
  if (!chatGptSessionManager) return;
  const payload = chatGptSessionManager.getStatus();
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send('chatgpt-status-changed', payload);
    }
  }
}

/** Stop active ChatGPT work before changing or disconnecting its authenticated account. */
function stopChatGptSessionWork() {
  aiExecutionEngine?.abortActive({ provider: 'chatgpt', reason: 'cancelled' });
}

function isLaunchAtLoginSupported() {
  if (!app.isPackaged) return false;
  return process.platform === 'win32' || process.platform === 'darwin';
}

function resolveWindowsLoginItemOptions() {
  const exeName = path.basename(process.execPath);
  const updateExe = path.resolve(path.dirname(process.execPath), '..', 'Update.exe');

  if (fs.existsSync(updateExe)) {
    return {
      path: updateExe,
      args: [
        '--processStart',
        `"${exeName}"`,
        '--process-start-args',
        `"${LAUNCH_AT_LOGIN_ARG}"`
      ]
    };
  }

  // Fallback for non-Squirrel packaging layouts.
  return {
    path: process.execPath,
    args: [LAUNCH_AT_LOGIN_ARG]
  };
}

function getLaunchAtLoginState() {
  if (!isLaunchAtLoginSupported()) {
    return { supported: false, enabled: false };
  }

  try {
    if (process.platform === 'win32') {
      const windowsOptions = resolveWindowsLoginItemOptions();
      const settings = app.getLoginItemSettings(windowsOptions);
      return { supported: true, enabled: Boolean(settings.openAtLogin) };
    }

    const settings = app.getLoginItemSettings();
    return { supported: true, enabled: Boolean(settings.openAtLogin) };
  } catch (error) {
    console.warn('[Startup] Failed to read launch-at-login state:', error?.message || error);
    return { supported: true, enabled: false };
  }
}

function setLaunchAtLoginEnabled(enabled) {
  if (!isLaunchAtLoginSupported()) {
    return {
      success: false,
      error: 'Launch at login is available only in installed Windows and macOS builds.'
    };
  }

  const desired = Boolean(enabled);

  try {
    if (process.platform === 'win32') {
      const windowsOptions = resolveWindowsLoginItemOptions();
      app.setLoginItemSettings({
        openAtLogin: desired,
        enabled: desired,
        ...windowsOptions
      });
    } else if (process.platform === 'darwin') {
      app.setLoginItemSettings({
        openAtLogin: desired,
        openAsHidden: desired
      });
    }

    db?.setSetting(SETTINGS_KEYS.LAUNCH_AT_LOGIN, desired ? 'true' : 'false');
    return { success: true, enabled: desired };
  } catch (error) {
    console.error('[Startup] Failed to update launch-at-login setting:', error);
    return { success: false, error: error?.message || 'Failed to update launch-at-login setting.' };
  }
}

/**
 * Read persisted startup preference and normalize to boolean.
 * @returns {boolean}
 */
function getPersistedLaunchAtLoginPreference() {
  const stored = db?.getSetting(SETTINGS_KEYS.LAUNCH_AT_LOGIN);
  if (typeof stored !== 'string') {
    return true;
  }

  const normalized = stored.trim().toLowerCase();
  if (!normalized) {
    return true;
  }

  return normalized === 'true';
}

/**
 * Synchronize OS login-item state to the persisted startup preference.
 * @returns {void}
 */
function syncLaunchAtLoginFromSettings() {
  if (!isLaunchAtLoginSupported()) {
    return;
  }

  const desired = getPersistedLaunchAtLoginPreference();
  const result = setLaunchAtLoginEnabled(desired);
  if (!result?.success) {
    console.warn('[Startup] Failed to sync launch-at-login preference:', result?.error);
  }
}

function shouldStartWindowHiddenAtLaunch() {
  if (process.argv.includes(LAUNCH_AT_LOGIN_ARG)) {
    return true;
  }

  if (process.platform === 'darwin') {
    try {
      const loginSettings = app.getLoginItemSettings();
      return Boolean(loginSettings.wasOpenedAsHidden);
    } catch (error) {
      console.warn('[Startup] Failed to read macOS hidden login state:', error?.message || error);
    }
  }

  return false;
}

function getAppIconPath() {
  if (process.platform === 'win32') {
    return path.join(__dirname, '../assets/icon.ico');
  } else if (process.platform === 'darwin') {
    return path.join(__dirname, '../assets/icon.png');
  }
  return path.join(__dirname, '../assets/icon.png');
}

/**
 * Build the dynamic menu item descriptor representing the current app update state.
 * @returns {Electron.MenuItemConstructorOptions}
 */
function buildUpdateMenuItem() {
  const state = appUpdateManager?.getState();
  if (state?.phase === 'downloaded' && state.latestVersion) {
    return {
      label: `Restart to Install Update (v${state.latestVersion})`,
      click: () => {
        void appUpdateManager?.installDownloadedUpdate();
      }
    };
  }
  if (state?.phase === 'downloading' && state.latestVersion) {
    return {
      label: `Downloading Update (v${state.latestVersion})...`,
      enabled: false
    };
  }
  if (state?.phase === 'available' && state.latestVersion) {
    return {
      label: state.canAutoUpdate
        ? `Download Update (v${state.latestVersion})...`
        : `Update Available (v${state.latestVersion})...`,
      click: () => {
        void promptForAvailableUpdate(state);
      }
    };
  }
  if (state?.phase === 'checking') {
    return {
      label: 'Checking for Updates...',
      enabled: false
    };
  }
  return {
    label: 'Check for Updates...',
    click: () => {
      void checkForUpdatesFromMenu();
    }
  };
}

/**
 * Rebuild the macOS application menu and Windows tray context menu to reflect update state.
 * @returns {void}
 */
function refreshApplicationMenus() {
  if (process.platform === 'darwin') {
    setupMacApplicationMenu();
  }
  if (tray) {
    updateTrayMenu();
  }
}

/**
 * Flush cloud sync with a short timeout before restarting to apply an update.
 * @returns {Promise<void>}
 */
async function flushSyncBeforeUpdateInstall() {
  if (!syncEngine) {
    return;
  }
  let timeoutId = null;
  const timeoutPromise = new Promise((resolve) => {
    timeoutId = setTimeout(resolve, 5000);
    timeoutId.unref?.();
  });
  try {
    await Promise.race([
      syncEngine.flushBeforeQuit().catch((error) => {
        console.warn('[Main] Sync flush before update failed:', error?.message || error);
      }),
      timeoutPromise
    ]);
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}

/**
 * Run a user-initiated update check from the tray or macOS application menu and show feedback.
 * @returns {Promise<void>}
 */
async function checkForUpdatesFromMenu() {
  if (!appUpdateManager) {
    return;
  }
  const state = await appUpdateManager.checkForUpdates({ manual: true });
  if (state.phase === 'up-to-date') {
    await dialog.showMessageBox(mainWindow || undefined, {
      type: 'info',
      title: 'ActionSight is up to date',
      message: `ActionSight v${state.currentVersion} is currently the newest version available.`,
      buttons: ['OK']
    });
  } else if (state.phase === 'error') {
    await dialog.showMessageBox(mainWindow || undefined, {
      type: 'warning',
      title: 'Update check failed',
      message: 'Could not check for updates on GitHub Releases.',
      detail: state.error || 'Please try again later.',
      buttons: ['OK']
    });
  }
}

/**
 * Show a non-intrusive native OS notification when an update is found or ready while running in tray.
 * @param {import('../src/shared/app-updates').AppUpdateState} state - Current update state.
 * @param {'available' | 'downloaded'} kind - Notification kind.
 * @returns {void}
 */
function showBackgroundUpdateNotification(state, kind = 'available') {
  if (!state.latestVersion) {
    return;
  }

  const title = kind === 'downloaded'
    ? `ActionSight v${state.latestVersion} is ready to install`
    : `ActionSight v${state.latestVersion} is available`;
  const body = kind === 'downloaded'
    ? 'Click to restart ActionSight and apply the update.'
    : 'Click to review release notes and choose whether to download and update.';

  if (typeof Notification?.isSupported === 'function' && Notification.isSupported()) {
    try {
      const notification = new Notification({ title, body });
      activeUpdateNotification = notification;
      notification.on('click', () => {
        showMainWindow();
        if (kind === 'downloaded') {
          void promptForDownloadedUpdate(appUpdateManager?.getState() || state);
        } else {
          void promptForAvailableUpdate(appUpdateManager?.getState() || state);
        }
      });
      notification.on('close', () => {
        if (activeUpdateNotification === notification) {
          activeUpdateNotification = null;
        }
      });
      notification.show();
      return;
    } catch (error) {
      console.warn('[Updater] Failed to show OS notification:', error?.message || error);
    }
  }

  if (tray && typeof tray.displayBalloon === 'function') {
    try {
      tray.displayBalloon({ title, content: body });
    } catch (error) {
      console.warn('[Updater] Failed to show tray balloon:', error?.message || error);
    }
  }
}

/**
 * Prompt the user with consent options when a newer release is available.
 * @param {import('../src/shared/app-updates').AppUpdateState} state - Update state with release metadata.
 * @returns {Promise<void>}
 */
async function promptForAvailableUpdate(state) {
  if (isUpdateDialogOpen || !state.latestVersion || !appUpdateManager) {
    return;
  }

  isUpdateDialogOpen = true;
  try {
    const notesPreview = state.releaseNotes
      ? state.releaseNotes.slice(0, 600) + (state.releaseNotes.length > 600 ? '...' : '')
      : '';
    const detailLines = [];
    if (!state.canAutoUpdate && state.autoUpdateDisabledReason) {
      detailLines.push(state.autoUpdateDisabledReason);
    }
    if (notesPreview) {
      detailLines.push(notesPreview);
    }

    if (state.canAutoUpdate) {
      const result = await dialog.showMessageBox(mainWindow || undefined, {
        type: 'info',
        title: 'Update Available',
        message: `ActionSight v${state.latestVersion} is available (you have v${state.currentVersion}).`,
        detail: detailLines.join('\n\n') || 'Would you like to download and install this update?',
        buttons: ['Download & Update', 'View Release Notes', 'Later', 'Skip This Version'],
        defaultId: 0,
        cancelId: 2
      });

      if (result.response === 0) {
        const downloadResult = await appUpdateManager.downloadUpdate();
        if (!downloadResult.success) {
          await dialog.showMessageBox(mainWindow || undefined, {
            type: 'warning',
            title: 'Update download failed',
            message: 'Could not start downloading the update.',
            detail: downloadResult.error || 'Please try again or download manually from GitHub Releases.',
            buttons: ['OK']
          });
        }
      } else if (result.response === 1) {
        await openUrlInDefaultBrowser(state.releaseUrl);
      } else if (result.response === 3) {
        appUpdateManager.skipVersion(state.latestVersion);
      }
      return;
    }

    const result = await dialog.showMessageBox(mainWindow || undefined, {
      type: 'info',
      title: 'Update Available',
      message: `ActionSight v${state.latestVersion} is available (you have v${state.currentVersion}).`,
      detail: detailLines.join('\n\n') || 'Download the latest installer from GitHub Releases.',
      buttons: ['Open GitHub Releases', 'Later', 'Skip This Version'],
      defaultId: 0,
      cancelId: 1
    });

    if (result.response === 0) {
      await openUrlInDefaultBrowser(state.releaseUrl);
    } else if (result.response === 2) {
      appUpdateManager.skipVersion(state.latestVersion);
    }
  } finally {
    isUpdateDialogOpen = false;
  }
}

/**
 * Prompt the user to restart and apply a downloaded update.
 * @param {import('../src/shared/app-updates').AppUpdateState} state - Update state with downloaded version.
 * @returns {Promise<void>}
 */
async function promptForDownloadedUpdate(state) {
  if (isUpdateDialogOpen || !state.latestVersion || !appUpdateManager) {
    return;
  }

  isUpdateDialogOpen = true;
  try {
    const result = await dialog.showMessageBox(mainWindow || undefined, {
      type: 'info',
      title: 'Update Ready to Install',
      message: `ActionSight v${state.latestVersion} has been downloaded.`,
      detail: 'Restart ActionSight now to finish installing the update.',
      buttons: ['Restart & Update', 'Later'],
      defaultId: 0,
      cancelId: 1
    });

    if (result.response === 0) {
      await appUpdateManager.installDownloadedUpdate();
    }
  } finally {
    isUpdateDialogOpen = false;
  }
}

function setupMacApplicationMenu() {
  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        buildUpdateMenuItem(),
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        {
          label: 'Quit',
          accelerator: 'CmdOrCtrl+Q',
          click() {
            app.isQuitting = true;
            app.quit();
          }
        }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'front' }
      ]
    }
  ];
  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

function createWindow(options = {}) {
  const { show = true } = options;
  const isWindows = process.platform === 'win32';

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    show,
    icon: getAppIconPath(),
    minimizable: true,
    frame: !isWindows,
    titleBarStyle: isWindows ? 'hidden' : 'default',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  // Remove the default menu bar
  mainWindow.setMenu(null);

  mainWindow.loadFile('dist/renderer/index.html');

  mainWindow.on('maximize', () => {
    if (mainWindow && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send('window-maximize-state-changed', true);
    }
  });

  mainWindow.on('unmaximize', () => {
    if (mainWindow && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send('window-maximize-state-changed', false);
    }
  });

  mainWindow.on('show', () => {
    modelDiscoveryScheduler?.flushPendingWarnings();
    appUpdateManager?.flushPendingPrompt();
  });

  mainWindow.webContents.on('did-finish-load', () => {
    modelDiscoveryScheduler?.flushPendingWarnings();
  });

  // Don't show automatically - will be shown via tray or "Continue in Chatbot" action
  // mainWindow.once('ready-to-show', () => {
  //   mainWindow.show();
  // });

  // Open DevTools in development mode (or when explicitly requested)
  if (SHOULD_OPEN_DEVTOOLS) {
    mainWindow.webContents.openDevTools();
  }

  attachWebContentsDebugLogging(mainWindow.webContents, 'MainWindow');

  originalBounds = mainWindow.getBounds();

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  
  // Prevent window from being destroyed when closed, just hide it
  mainWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWindow.hide();

      // One-time tray tip for new users
      try {
        const shown = db?.getSetting(SETTINGS_KEYS.TRAY_TIP_SHOWN);
        if (!shown && tray && typeof tray.displayBalloon === 'function') {
          const hotkeyForTip = db?.getSetting('global_hotkey') || 'CommandOrControl+Space';
          tray.displayBalloon({
            title: 'ActionSight is running in the tray',
            content: `Use ${hotkeyForTip.replace('CommandOrControl', 'Ctrl')} to open the template selector. Right-click the tray icon to quit.`,
          });
          db?.setSetting(SETTINGS_KEYS.TRAY_TIP_SHOWN, 'true');
        }
      } catch (err) {
        console.warn('[Tray] Failed to show tray balloon:', err?.message || err);
      }
    }
  });
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow({ show: true });
  }

  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.setSkipTaskbar(false);

  if (originalBounds) {
    mainWindow.setPosition(originalBounds.x, originalBounds.y);
  }

  mainWindow.focus();
}

/**
 * Attempts to run the pinned default template for a hotkey invocation.
 * @param {string} capturedText - Captured text passed into template execution
 * @param {{forceNewConversation?: boolean, reuseCurrentChat?: boolean}} [options]
 * @returns {boolean} True when a default template was found and launched
 */
function tryRunPinnedDefaultTemplate(capturedText, options = {}) {
  const defaultTemplateIdRaw = db?.getSetting(SETTINGS_KEYS.DEFAULT_TEMPLATE_ID);
  const defaultTemplateId = defaultTemplateIdRaw ? Number(defaultTemplateIdRaw) : null;

  if (!defaultTemplateId) {
    return false;
  }

  const template = db?.getTemplate(defaultTemplateId);
  if (template) {
    console.log('[Main] Default template pinned - skipping selector:', template.name);
    workflowManager?.onTemplateSelected(template, capturedText, options);
    return true;
  }

  console.warn('[Main] Default template id not found, clearing setting:', defaultTemplateId);
  db?.setSetting(SETTINGS_KEYS.DEFAULT_TEMPLATE_ID, '');
  return false;
}

/**
 * Capture selected text and source window context for hotkey-triggered execution.
 * @returns {Promise<{capturedText: string, sourceHwnd: number|null}>}
 */
async function captureHotkeyInvocationContext() {
  const result = await clipboardManager.captureSelectedText();
  const capturedText = result?.success ? result.text : '';
  const sourceHwnd = result?.sourceHwnd ?? null;
  if (!result?.success) {
    console.log('[Main] Text capture empty; starting workflow with empty input');
  }
  return { capturedText, sourceHwnd };
}

/**
 * Executes global or template hotkey trigger.
 * @param {Object} options
 * @param {number|null} options.templateId - Explicit template id for template hotkeys
 * @returns {Promise<void>}
 */
async function handleHotkeyAsync(options = {}) {
  try {
    if (!workflowManager) return;

    const { capturedText, sourceHwnd } = await captureHotkeyInvocationContext();
    const wasMainWindowVisible = Boolean(mainWindow && mainWindow.isVisible() && !mainWindow.isMinimized());
    const invocationOptions = {
      forceNewConversation: !wasMainWindowVisible,
      reuseCurrentChat: wasMainWindowVisible
    };

    if (mainWindow && !wasMainWindowVisible) {
      mainWindow.hide();
    }

    workflowManager.setSourceWindowHandler(sourceHwnd);
    const numericTemplateId = Number(options.templateId);
    if (Number.isFinite(numericTemplateId) && numericTemplateId > 0) {
      const template = db?.getTemplate(numericTemplateId);
      if (template) {
        console.log('[Main] Template hotkey triggered:', template.name);
        workflowManager.onTemplateSelected(template, capturedText, invocationOptions);
        return;
      }
      console.warn('[Main] Template hotkey points to missing template:', numericTemplateId);
      hotkeyManager?.syncRegistrations();
      return;
    }

    if (tryRunPinnedDefaultTemplate(capturedText, invocationOptions)) {
      return;
    }

    workflowManager.startWorkflow(capturedText, invocationOptions);
  } catch (err) {
    console.error('[Main] Error handling hotkey:', err);
  }
}

/**
 * Rebuild the Windows tray context menu and tooltip to reflect the latest update state.
 * @returns {void}
 */
function updateTrayMenu() {
  if (!tray) {
    return;
  }

  const updateState = appUpdateManager?.getState();
  const menuItems = [
    {
      label: 'Show ActionSight',
      click: () => {
        showMainWindow();
      }
    }
  ];

  if (updateState?.phase === 'available' || updateState?.phase === 'downloading' || updateState?.phase === 'downloaded') {
    menuItems.push({ type: 'separator' });
    menuItems.push(buildUpdateMenuItem());
  } else {
    menuItems.push(buildUpdateMenuItem());
  }

  menuItems.push({ type: 'separator' });
  menuItems.push({
    label: 'Quit',
    click: () => {
      app.isQuitting = true;
      app.quit();
    }
  });

  tray.setContextMenu(Menu.buildFromTemplate(menuItems));

  if (updateState?.phase === 'downloaded' && updateState.latestVersion) {
    tray.setToolTip(`ActionSight - Update v${updateState.latestVersion} ready to install`);
  } else if (updateState?.phase === 'available' && updateState.latestVersion) {
    tray.setToolTip(`ActionSight - Update v${updateState.latestVersion} available`);
  } else {
    tray.setToolTip('ActionSight - AI Text Assistant');
  }
}

/** Create the Windows tray with the blue/orange circular title-bar mark. */
function createTray() {
  const { nativeImage } = require('electron');
  const iconPath = path.join(__dirname, '../assets/tray.ico');
  
  try {
    tray = new Tray(iconPath);
  } catch {
    console.log('[Tray] Icon not found, using default');
    tray = new Tray(nativeImage.createEmpty());
  }
  
  updateTrayMenu();
  
  tray.on('double-click', () => {
    showMainWindow();
  });
}

/**
 * Validate template hotkey assignment before saving.
 * @param {Object} template - Template payload from renderer
 * @param {number|null} templateId - Existing template id for edit operations
 * @returns {{success: boolean, hotkey?: string|null, error?: string, conflictWith?: string}}
 */
function validateTemplateHotkeyForSave(template, templateId = null) {
  if (!hotkeyManager) {
    return { success: false, error: 'Hotkey manager is not initialized.' };
  }

  return hotkeyManager.validateTemplateHotkey({
    templateHotkey: template?.templateHotkey ?? template?.template_hotkey,
    templateId
  });
}

app.setAppUserModelId("com.squirrel.ActionSight.ActionSight");

if (typeof migrateLegacyUserDataDatabase === 'function') {
  migrateLegacyUserDataDatabase({
    userDataPath: app.getPath('userData'),
    appDataPath: app.getPath('appData'),
    logger: log
  });
}

if (gotSingleInstanceLock) {
  app.on('second-instance', () => {
    if (app.isReady()) {
      showMainWindow();
      return;
    }

    app.whenReady().then(() => {
      showMainWindow();
    });
  });
}

app.on('web-contents-created', (_event, webContents) => {
  attachExternalNavigationGuards(webContents);
});

app.whenReady().then(() => {
  supportConfig = loadSupportConfig({ isPackaged: app.isPackaged, logger: log });
  if (IS_DEBUG_LOG) {
    log.info('[Main] Debug logging enabled');
    log.info(`[Main] Log file: ${log.transports.file.getFile().path}`);
  }

  if (process.platform === 'darwin') {
    setupMacApplicationMenu();
    app.dock.setIcon(getAppIconPath());
  }

  // Initialize database
  db = new Database(path.join(app.getPath('userData'), 'prompts.db'));
  initializeAppThemeSetting(db);
  chatGptSessionManager = createChatGptAccountManager({
    settingsStore: db,
    secretStorage: safeStorage,
    openExternal: (url) => shell.openExternal(url),
    logger: log,
    onStatusChanged: broadcastChatGptStatusChanged,
    onSessionChanged: stopChatGptSessionWork
  });
  chatGptSessionManager.init();
  appDataTransfer = new AppDataTransferService({ db });
  historySearch = new HistorySearchService({ db });
  syncProvider = new GoogleDriveSyncProvider({ db });
  openRouterManager = createOpenRouterManager({
    settingsStore: db,
    secretStorage: safeStorage,
    userDataPath: app.getPath('userData'),
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    openExternal: (url) => shell.openExternal(url),
    logger: log,
    events: {
      onAuthChanged: (status) => broadcastToWindows('openrouter-auth-changed', status),
      onOverridesChanged: (overrides) => broadcastToWindows('provider-model-overrides-changed', overrides),
      onStaleOverridesPruned: (pruned) => modelDiscoveryScheduler?.notifyPrunedOpenRouterOverrides(pruned),
      onCatalogChanged: (catalog) => broadcastToWindows('provider-model-catalog-changed', catalog),
      onSelectedModelChanged: (modelId) => broadcastToWindows('selected-model-changed', modelId)
    }
  });
  openAiCompatibleManager = createOpenAiCompatibleManager({
    settingsStore: db,
    secretStorage: safeStorage,
    logger: log
  });
  directByokManager = createDirectByokManager({
    settingsStore: db,
    secretStorage: safeStorage,
    logger: log
  });
  webSearchManager = createWebSearchProviderManager({
    settingsStore: db,
    secretStorage: safeStorage,
    logger: log
  });
  const directByokTransport = createDirectByokTransport({
    getApiKey: (providerId) => directByokManager.getApiKey(providerId),
    aiHelpers: {
      buildRequestPayload,
      consumeFullStream,
      normalizeProviderError
    }
  });
  const openAiCompatibleTransport = createOpenAiCompatibleTransport({
    aiHelpers: {
      buildRequestPayload,
      consumeFullStream,
      normalizeProviderError
    },
    resolveTarget: (fullModelId) => {
      const parsed = parseOpenAiCompatModelId(fullModelId);
      if (!parsed || !openAiCompatibleManager) return null;
      const secretEntry = openAiCompatibleManager.getProfileSecret(parsed.profileId);
      if (!secretEntry) return null;
      return {
        profile: secretEntry.profile,
        apiKey: secretEntry.apiKey,
        modelId: parsed.modelId
      };
    }
  });
  syncLaunchAtLoginFromSettings();
  
  // Initialize clipboard manager
  clipboardManager = new ClipboardManager();
  screenshotCaptureService = new ScreenshotCaptureService({
    preloadPath: path.join(__dirname, 'preload.js'),
    iconPath: getAppIconPath()
  });

  createWindow({ show: !shouldStartWindowHiddenAtLaunch() });
  
  const webAccessManager = createWebAccessManager({
    createBrowserWindow: (options) => new BrowserWindow(options),
    getMainWindow: () => mainWindow,
    markInternalNavigation: markWebContentsForInternalNavigation,
    settingsStore: db,
    generateMediaCompletion: (req) => {
      if (isDirectByokModelId(req?.model)) {
        return directByokTransport.generateChatCompletion({
          apiKey: '',
          model: req.model,
          promptText: req.promptText,
          attachments: req.attachments
        });
      }
      if (isOpenAiCompatibleModelId(req?.model)) {
        return openAiCompatibleTransport.generateChatCompletion({
          apiKey: '',
          model: req.model,
          promptText: req.promptText,
          attachments: req.attachments
        });
      }
      return generateChatCompletion(req);
    },
    getFallbackOpenRouterKey: () => openRouterManager.resolveApiKeyWithSource().apiKey,
    cacheDir: path.join(app.getPath('userData'), CACHE_DIR_NAME),
    logger: log,
    debugLogDir: IS_DEBUG_LOG ? path.dirname(log.transports.file.getFile().path) : null
  });
  audioTranscriptionService = createAudioTranscriptionService({
    directByokManager,
    openAiCompatibleManager,
    openRouterManager,
    logger: log
  });
  attachmentManager = new AttachmentManager({
    baseDir: path.join(app.getPath('userData'), 'attachments'),
    audioTranscriptionService,
    getOpenRouterVideoModels: () => openRouterManager.getVideoCapableModelIds(),
    logger: log
  });

  toolApprovalGate = new ToolApprovalGate({
    getSettings: () => getToolApprovalSettings(db)
  });

  aiExecutionEngine = createAiExecutionEngine({
    providers: [
      createOpenRouterProviderAdapter({
        getApiKey: () => openRouterManager.resolveApiKeyWithSource().apiKey,
        getTitleModel: () => openRouterManager.getGlobalTaskModel('title_generation'),
        supportsNativeVideoForModel: (modelId) => openRouterManager.isVideoCapableModel(modelId),
        streamChatCompletion,
        generateChatCompletion
      }),
      createChatGptProviderAdapter({
        getAccessToken: () => chatGptSessionManager.getValidAccessToken(),
        streamChatCompletion,
        generateChatCompletion
      }),
      createOpenAiCompatibleProviderAdapter({
        resolveCredentialForModel: async (modelId) => {
          const parsed = parseOpenAiCompatModelId(modelId);
          if (!parsed || !openAiCompatibleManager) {
            throw new Error('Invalid OpenAI-compatible model identifier.');
          }
          const secretEntry = openAiCompatibleManager.getProfileSecret(parsed.profileId);
          if (!secretEntry) {
            throw new Error(`Configured endpoint profile "${parsed.profileId}" was not found.`);
          }
          const preset = getOpenAiCompatiblePreset(secretEntry.profile.presetId);
          return {
            credential: secretEntry.apiKey,
            requiresCredential: preset.apiKeyRequired,
            missingMessage: `${secretEntry.profile.name} requires an API key.`
          };
        },
        hasNativeWebSearchForModel: (modelId) => {
          const parsed = parseOpenAiCompatModelId(modelId);
          if (!parsed || !openAiCompatibleManager) {
            return false;
          }
          const secretEntry = openAiCompatibleManager.getProfileSecret(parsed.profileId);
          return secretEntry?.profile?.presetId === 'alibaba';
        },
        streamChatCompletion: openAiCompatibleTransport.streamChatCompletion,
        generateChatCompletion: openAiCompatibleTransport.generateChatCompletion
      }),
      ...(['openai', 'anthropic', 'google'].map((providerId) => createDirectByokProviderAdapter({
        providerId,
        getApiKey: () => directByokManager.getApiKey(providerId),
        getTitleModel: () => openRouterManager.getGlobalDirectTitleModel(providerId),
        streamChatCompletion: directByokTransport.streamChatCompletion,
        generateChatCompletion: directByokTransport.generateChatCompletion
      })))
    ],
    routing: openRouterManager.getRoutingDeps(),
    webSearchOrchestrator: webAccessManager.getSearchOrchestrator(),
    createWebFetchTools: (context) => webAccessManager.createToolsForRequest(context),
    resolveWebSearchForRequest: (context) => (webSearchManager ? webSearchManager.resolveToolsForRequest(context) : null),
    attachmentManager,
    toolApprovalGate,
    estimateCost: ({ providerId, model, usage }) => {
      if (!openRouterManager) {
        return null;
      }
      let presetId;
      if (providerId === 'openai-compatible' && openAiCompatibleManager) {
        const parsed = parseOpenAiCompatModelId(model);
        presetId = parsed ? openAiCompatibleManager.getProfileSecret(parsed.profileId)?.profile?.presetId : undefined;
      }
      const pricing = openRouterManager.lookupModelPricing(providerId, model, presetId);
      if (!pricing) {
        return null;
      }
      return estimateTurnCostUsd(usage, pricing);
    }
  });

  workflowManager = new WorkflowManager(
    mainWindow,
    db,
    clipboardManager,
    screenshotCaptureService,
    aiExecutionEngine,
    attachmentManager
  );
  hotkeyManager = new HotkeyManager({
    db,
    onGlobalHotkeyTriggered: () => {
      void handleHotkeyAsync();
    },
    onTemplateHotkeyTriggered: (templateId) => {
      void handleHotkeyAsync({ templateId });
    }
  });
  syncEngine = new SyncEngine({
    db,
    provider: syncProvider,
    powerMonitor,
    onStatusChange: (status) => {
      broadcastSyncStatusChanged(status);
    },
    onDataChanged: (payload) => {
      broadcastSyncDataChanged(payload);
    }
  });
  syncEngine.initialize();

  initPromptTemplateCatalogManager({
    onConfigUpdated: (catalog, info) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('prompt-template-catalog-updated', { catalog, info });
      }
    }
  });

  const syncHotkeysResult = hotkeyManager.syncRegistrations();
  if (!syncHotkeysResult.success) {
    console.warn('[Main] Failed to register hotkeys on startup:', syncHotkeysResult.error);
  }

  modelDiscoveryScheduler = createModelDiscoveryScheduler({
    openRouterManager,
    chatGptManager: chatGptSessionManager,
    directByokManager,
    openAiCompatibleManager,
    powerMonitor,
    isMainWindowVisible: () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()),
    onWarning: (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('model-discovery-warning', payload);
      }
    },
    onProviderModelsUpdated: (payload) => broadcastToWindows('models-updated', payload),
    logger: log
  });
  modelDiscoveryScheduler.start();

  appUpdateManager = createAppUpdateManager({
    currentVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    autoUpdater,
    powerMonitor,
    settingsStore: db,
    isMainWindowVisible: () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()),
    onStateChanged: (state) => {
      broadcastToWindows('app-update-status-changed', state);
      refreshApplicationMenus();
    },
    onUpdateAvailablePrompt: (state, context) => {
      if (context.manual && suppressNextManualUpdatePrompt) {
        suppressNextManualUpdatePrompt = false;
        return;
      }
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
        void promptForAvailableUpdate(state);
        return;
      }
      if (context.manual) {
        void promptForAvailableUpdate(state);
        return;
      }
      showBackgroundUpdateNotification(state, 'available');
    },
    onUpdateDownloaded: (state) => {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
        void promptForDownloadedUpdate(state);
        return;
      }
      showBackgroundUpdateNotification(state, 'downloaded');
    },
    onBeforeQuitForUpdate: () => {
      app.isQuitting = true;
      isAutoUpdateInstallInProgress = true;
    },
    onBeforeQuitAndInstall: async () => {
      app.isQuitting = true;
      isAutoUpdateInstallInProgress = true;
      await flushSyncBeforeUpdateInstall();
    },
    logger: log
  });
  appUpdateManager.start();

  // Create tray icon on Windows only
  if (process.platform === 'win32') {
    createTray();
  }

  // Onboarding overlay check will be requested by the renderer when ready


  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow({ show: true });
    } else if (mainWindow) {
      mainWindow.show();
    }
  });
});

// Renderer -> main logging (debug only)
ipcMain.on('renderer-log', (_event, payload) => {
  if (!IS_DEBUG_LOG) return;

  const level = payload?.level || 'info';
  const message = payload?.message || '';
  const meta = payload?.meta;

  const prefix = '[Renderer]';
  if (level === 'error') log.error(prefix, message, meta || '');
  else if (level === 'warn') log.warn(prefix, message, meta || '');
  else log.info(prefix, message, meta || '');
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

let isSyncQuitInProgress = false;

app.on('before-quit', (event) => {
  if (isAutoUpdateInstallInProgress) {
    return;
  }
  if (isSyncQuitInProgress) {
    return;
  }
  if (!syncEngine) {
    return;
  }

  isSyncQuitInProgress = true;
  event.preventDefault();
  void syncEngine.flushBeforeQuit()
    .catch((error) => {
      console.warn('[Main] Final sync attempt failed:', error?.message || error);
    })
    .finally(() => {
      app.exit();
    });
});

app.on('will-quit', () => {
  appUpdateManager?.stop();
  modelDiscoveryScheduler?.stop();
  chatGptSessionManager?.cancelAuthorization();
  openRouterManager?.cancelOAuth();
  aiExecutionEngine?.abortActive({ reason: 'app-quit' });
  toolApprovalGate?.cancelAll('app-quit');

  // Cleanup workflow manager
  if (workflowManager) {
    workflowManager.cleanup();
  }
  
  if (hotkeyManager) {
    hotkeyManager.unregisterAll();
  }
  
  // Close database
  if (db) {
    db.close();
  }
});

app.on('before-quit', () => {
  app.isQuitting = true;
});

// IPC handlers for template management
ipcMain.handle('get-templates', async () => {
  return db.getAllTemplates();
});

ipcMain.handle('get-prompt-template-catalog', async () => {
  return getPromptTemplateCatalog();
});

ipcMain.handle('pick-export-file', async (_event, payload) => {
  try {
    const scope = parseAppDataScope(payload || {});
    if (!scope.includeTemplates && !scope.includeHistory) {
      return { success: false, cancelled: false, error: 'Select templates, history, or both.' };
    }

    const defaultPath = path.join(app.getPath('documents'), buildDefaultSyncFilename(scope));
    const result = await dialog.showSaveDialog(mainWindow || undefined, {
      title: 'Export ActionSight Data',
      defaultPath,
      filters: [
        { name: 'ActionSight Sync Files', extensions: ['json'] }
      ]
    });

    if (result.canceled || !result.filePath) {
      return { success: false, cancelled: true };
    }

    return {
      success: true,
      cancelled: false,
      filePath: ensureSyncFileSuffix(result.filePath)
    };
  } catch (error) {
    return {
      success: false,
      cancelled: false,
      error: error?.message || 'Failed to choose export destination.'
    };
  }
});

ipcMain.handle('pick-import-file', async () => {
  try {
    const result = await dialog.showOpenDialog(mainWindow || undefined, {
      title: 'Import ActionSight Data',
      properties: ['openFile'],
      filters: [
        { name: 'ActionSight Sync Files', extensions: ['json'] }
      ]
    });

    if (result.canceled || !Array.isArray(result.filePaths) || result.filePaths.length === 0) {
      return { success: false, cancelled: true };
    }

    return {
      success: true,
      cancelled: false,
      filePath: String(result.filePaths[0] || '')
    };
  } catch (error) {
    return {
      success: false,
      cancelled: false,
      error: error?.message || 'Failed to choose import file.'
    };
  }
});

/**
 * Show one native confirm dialog from the main process.
 */
ipcMain.handle('show-confirm-dialog', async (_event, payload) => {
  try {
    const title = typeof payload?.title === 'string' && payload.title.trim()
      ? payload.title.trim()
      : 'Confirm';
    const message = typeof payload?.message === 'string' && payload.message.trim()
      ? payload.message.trim()
      : 'Are you sure?';
    const detail = typeof payload?.detail === 'string' ? payload.detail : '';
    const confirmLabel = typeof payload?.confirmLabel === 'string' && payload.confirmLabel.trim()
      ? payload.confirmLabel.trim()
      : 'Confirm';
    const cancelLabel = typeof payload?.cancelLabel === 'string' && payload.cancelLabel.trim()
      ? payload.cancelLabel.trim()
      : 'Cancel';

    const result = await dialog.showMessageBox(mainWindow || undefined, {
      type: 'warning',
      title,
      message,
      detail,
      buttons: [confirmLabel, cancelLabel],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    });

    return { confirmed: result.response === 0 };
  } catch (error) {
    return {
      confirmed: false,
      error: error?.message || 'Failed to show confirm dialog.'
    };
  }
});

ipcMain.handle('export-app-data', async (_event, payload) => {
  try {
    const scope = parseAppDataScope(payload || {});
    if (!scope.includeTemplates && !scope.includeHistory) {
      return { success: false, error: 'Select templates, history, or both.' };
    }

    const filePath = ensureSyncFileSuffix(payload?.filePath);
    if (!filePath) {
      return { success: false, error: 'Missing export file path.' };
    }

    const exported = appDataTransfer.exportData({
      includeTemplates: scope.includeTemplates,
      includeHistory: scope.includeHistory,
      appVersion: app.getVersion(),
      metadata: {
        source: 'desktop-local-file-v1'
      }
    });

    fs.writeFileSync(filePath, JSON.stringify(exported, null, 2), 'utf-8');

    return {
      success: true,
      filePath,
      summary: exported.summary,
      durationMs: exported.durationMs
    };
  } catch (error) {
    return {
      success: false,
      error: error?.message || 'Failed to export data.'
    };
  }
});

ipcMain.handle('import-app-data', async (_event, payload) => {
  try {
    const scope = parseAppDataScope(payload || {});
    if (!scope.includeTemplates && !scope.includeHistory) {
      return { success: false, error: 'Select templates, history, or both.' };
    }

    const filePath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : '';
    if (!filePath) {
      return { success: false, error: 'Missing import file path.' };
    }

    const raw = fs.readFileSync(filePath, 'utf-8');
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { success: false, error: 'Invalid import file: malformed JSON.' };
    }

    const imported = appDataTransfer.importData(parsed, {
      includeTemplates: scope.includeTemplates,
      includeHistory: scope.includeHistory,
      dryRun: false
    });

    return {
      success: true,
      summary: imported.summary,
      collisions: imported.collisions,
      errors: imported.errors,
      durationMs: imported.durationMs
    };
  } catch (error) {
    return {
      success: false,
      error: error?.message || 'Failed to import data.'
    };
  }
});

ipcMain.handle('add-template', async (event, template) => {
  const validation = validateTemplateHotkeyForSave(template, null);
  if (!validation.success) {
    throw new Error(validation.error || 'Template hotkey is invalid.');
  }

  const templateToSave = {
    ...template,
    templateHotkey: validation.hotkey
  };
  const savedTemplate = db.addTemplate(templateToSave);
  const syncResult = hotkeyManager?.syncRegistrations();
  if (syncResult && !syncResult.success) {
    console.warn('[Main] Hotkey re-sync warning after template add:', syncResult.error);
  }
  return savedTemplate;
});

ipcMain.handle('update-template', async (event, id, template) => {
  const numericId = Number(id);
  if (!Number.isFinite(numericId) || numericId <= 0) {
    throw new Error('Invalid template id');
  }

  const validation = validateTemplateHotkeyForSave(template, numericId);
  if (!validation.success) {
    throw new Error(validation.error || 'Template hotkey is invalid.');
  }

  const templateToSave = {
    ...template,
    templateHotkey: validation.hotkey
  };
  const savedTemplate = db.updateTemplate(numericId, templateToSave);
  const syncResult = hotkeyManager?.syncRegistrations();
  if (syncResult && !syncResult.success) {
    console.warn('[Main] Hotkey re-sync warning after template update:', syncResult.error);
  }
  return savedTemplate;
});

ipcMain.handle('delete-template', async (event, id) => {
  const deleted = db.deleteTemplate(id);
  const syncResult = hotkeyManager?.syncRegistrations();
  if (syncResult && !syncResult.success) {
    console.warn('[Main] Hotkey re-sync warning after template delete:', syncResult.error);
  }
  return deleted;
});

/**
 * Minimize the main application window.
 * @returns {void}
 */
function handleWindowMinimize() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.minimize();
  }
}

/**
 * Toggle maximize and unmaximize state for the main application window.
 * @returns {void}
 */
function handleWindowMaximize() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  }
}

/**
 * Hide or close the main application window.
 * @returns {void}
 */
function handleWindowClose() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (!app.isQuitting) {
      mainWindow.hide();
    } else {
      mainWindow.close();
    }
  }
}

/**
 * Determine if the main application window is currently maximized.
 * @returns {boolean}
 */
function handleIsWindowMaximized() {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized());
}

ipcMain.on('window-minimize', handleWindowMinimize);
ipcMain.on('window-maximize', handleWindowMaximize);
ipcMain.on('window-close', handleWindowClose);
ipcMain.handle('is-window-maximized', handleIsWindowMaximized);

// Settings handlers
ipcMain.handle('get-app-version', async () => {
  return app.getVersion();
});

ipcMain.handle('app-update-get-status', async () => {
  return appUpdateManager ? appUpdateManager.getState() : null;
});

ipcMain.handle('app-update-check', async (_event, options) => {
  if (!appUpdateManager) {
    return null;
  }
  const shouldPrompt = Boolean(options && typeof options === 'object' && options.prompt);
  if (!shouldPrompt) {
    suppressNextManualUpdatePrompt = true;
  }
  try {
    return await appUpdateManager.checkForUpdates({ manual: true });
  } finally {
    suppressNextManualUpdatePrompt = false;
  }
});

ipcMain.handle('app-update-download', async () => {
  if (!appUpdateManager) {
    return { success: false, state: null, error: 'Updater is not initialized.' };
  }
  return appUpdateManager.downloadUpdate();
});

ipcMain.handle('app-update-install', async () => {
  if (!appUpdateManager) {
    return { success: false, error: 'Updater is not initialized.' };
  }
  return appUpdateManager.installDownloadedUpdate();
});

ipcMain.handle('app-update-open-releases', async () => {
  const url = appUpdateManager?.getState()?.releaseUrl || 'https://github.com/vkupershtein/action-sight/releases';
  const opened = await openUrlInDefaultBrowser(url);
  return opened ? { success: true } : { success: false, error: 'Could not open GitHub Releases.' };
});

ipcMain.handle('app-update-skip-version', async (_event, version) => {
  if (!appUpdateManager) {
    return null;
  }
  const normalized = typeof version === 'string' ? version.trim() : '';
  return appUpdateManager.skipVersion(normalized);
});

ipcMain.handle('get-hotkey', async () => {
  return db.getSetting('global_hotkey') || 'CommandOrControl+Space';
});

ipcMain.handle('get-app-theme', async () => {
  return getAppTheme(db);
});

ipcMain.handle('set-app-theme', async (_event, theme) => {
  const result = setAppTheme(db, theme);
  if (result?.success && result.theme) {
    broadcastAppThemeChanged(result.theme);
  }
  return result;
});

ipcMain.handle('get-usage-display-settings', async () => {
  return getUsageDisplaySettings(db);
});

ipcMain.handle('set-usage-display-settings', async (_event, patch) => {
  const result = setUsageDisplaySettings(db, patch);
  if (result?.success && result.settings) {
    broadcastToWindows('usage-display-settings-changed', result.settings);
  }
  return result;
});

ipcMain.handle('resolve-tool-approval', async (_event, decision) => {
  if (!toolApprovalGate) {
    return { ok: false, error: 'Tool approval gate is not initialized.' };
  }
  return toolApprovalGate.resolveDecision(decision);
});

ipcMain.handle('get-tool-approval-settings', async () => {
  return getToolApprovalSettings(db);
});

ipcMain.handle('set-tool-approval-settings', async (_event, patch) => {
  const result = setToolApprovalSettings(db, patch);
  if (result?.success && result.settings) {
    broadcastToWindows('tool-approval-settings-changed', result.settings);
  }
  return result;
});

ipcMain.handle('reset-blocked-file-patterns', async () => {
  const result = resetBlockedFilePatterns(db);
  if (result?.success && result.settings) {
    broadcastToWindows('tool-approval-settings-changed', result.settings);
  }
  return result;
});

ipcMain.handle('sync-get-status', async () => {
  return syncEngine ? syncEngine.getStatus() : {
    state: 'disconnected',
    provider: 'google-drive',
    configured: false,
    connected: false,
    syncEnabled: false,
    syncing: false,
    lastSyncAt: null,
    lastError: null,
    lastRemoteRevision: null,
    pendingLocalChanges: false
  };
});

ipcMain.handle('sync-connect-google', async () => {
  if (!syncEngine) {
    return { success: false, error: 'Sync engine is not initialized.' };
  }

  try {
    const status = await syncEngine.connectGoogle();
    return { success: true, status };
  } catch (error) {
    return { success: false, error: error?.message || 'Failed to connect Google Drive sync.' };
  }
});

ipcMain.handle('sync-disconnect', async () => {
  if (!syncEngine) {
    return { success: false, error: 'Sync engine is not initialized.' };
  }

  try {
    const status = await syncEngine.disconnect();
    return { success: true, status };
  } catch (error) {
    return { success: false, error: error?.message || 'Failed to disconnect Google Drive sync.' };
  }
});

ipcMain.handle('sync-run-now', async () => {
  if (!syncEngine) {
    return { success: false, error: 'Sync engine is not initialized.' };
  }

  try {
    const status = await syncEngine.runSync({ reason: 'manual', interactive: true });
    return { success: true, status };
  } catch (error) {
    return { success: false, error: error?.message || 'Sync failed.' };
  }
});

/** Open the configured project support page in the system browser. */
async function openProjectSupport() {
  if (!supportConfig?.supportUrl) {
    return { success: false, error: 'Project support link is currently unavailable.' };
  }
  try {
    const opened = await openUrlInDefaultBrowser(supportConfig.supportUrl);
    return opened ? { success: true } : { success: false, error: 'Unable to open project support.' };
  } catch (error) {
    log.error('[Main] Failed to open project support:', error);
    return { success: false, error: 'Unable to open project support in your browser. Please try again.' };
  }
}

ipcMain.handle('open-project-support', openProjectSupport);
ipcMain.handle('get-support-url', () => supportConfig?.supportUrl || '');

ipcMain.handle('get-launch-at-login', async () => {
  return getLaunchAtLoginState();
});

ipcMain.handle('set-launch-at-login', async (_event, enabled) => {
  return setLaunchAtLoginEnabled(enabled);
});

ipcMain.handle('update-hotkey', async (event, newHotkey) => {
  try {
    const result = hotkeyManager.updateGlobalHotkey(newHotkey);
    if (result.success) {
      console.log('Hotkey updated successfully:', result.hotkey);
    }
    return result;
  } catch (error) {
    console.error('Error updating hotkey:', error);
    return { success: false, error: error.message };
  }
});

// Handler to temporarily disable global hotkey (e.g., while recording new hotkey)
ipcMain.handle('disable-hotkey', async () => {
  try {
    return hotkeyManager.suspendAll();
  } catch (error) {
    console.error('Error disabling hotkey:', error);
    return { success: false, error: error.message };
  }
});

// Handler to re-enable global hotkey
ipcMain.handle('enable-hotkey', async () => {
  try {
    return hotkeyManager.resumeAll();
  } catch (error) {
    console.error('Error enabling hotkey:', error);
    return { success: false, error: error.message };
  }
});

// Onboarding handlers
ipcMain.handle('set-onboarding-seen', async (_event, seen) => {
  try {
    db.setSetting(SETTINGS_KEYS.ONBOARDING_SEEN, seen ? 'true' : 'false');
    console.log('[Main] Onboarding seen set');
    return { success: true };
  } catch (error) {
    console.error('Error saving onboarding flag:', error);
    return { success: false, error: error.message };
  }
});

/**
 * Check if onboarding has been seen and trigger it if not.
 * @returns {Promise<{success: boolean, onboardingShown?: boolean, error?: string}>}
 */
ipcMain.handle('check-onboarding', async () => {
  try {
    const onboardingSeen = db.getSetting(SETTINGS_KEYS.ONBOARDING_SEEN);
    console.log('[Main] Onboarding status requested by renderer, currently seen:', onboardingSeen);
    let onboardingShown = false;
    if ((onboardingSeen === null || onboardingSeen === undefined || onboardingSeen === '' || onboardingSeen === 'false') && mainWindow) {
      const hotkey = db.getSetting('global_hotkey') || 'CommandOrControl+Space';
      console.log('[Main] Triggering show-onboarding event to renderer, hotkey:', hotkey);
      mainWindow.webContents.send('show-onboarding', { hotkey });
      onboardingShown = true;
    }
    return { success: true, onboardingShown };
  } catch (error) {
    console.error('Error checking onboarding:', error);
    return { success: false, error: error.message };
  }
});

/**
 * Handle verification of macOS Accessibility permission.
 * Prompts user to open System Settings if accessibility permission is not granted.
 * @returns {Promise<{success: boolean, isTrusted: boolean}>}
 */
ipcMain.handle('check-accessibility-permission', async () => {
  try {
    if (process.platform !== 'darwin') {
      return { success: true, isTrusted: true };
    }

    const { systemPreferences, dialog, shell } = require('electron');
    const isTrusted = systemPreferences.isTrustedAccessibilityClient(false);

    if (!isTrusted) {
      const result = await dialog.showMessageBox({
        type: 'info',
        title: 'Accessibility Permission Required',
        message: 'ActionSight requires Accessibility permissions to capture text and paste responses in other applications.',
        detail: 'Click "Open Settings" to enable it, toggle the switch for ActionSight, and restart the application.',
        buttons: ['Open Settings', 'Later'],
        defaultId: 0,
        cancelId: 1
      });

      if (result.response === 0) {
        systemPreferences.isTrustedAccessibilityClient(true);
        shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
      }
    }

    return { success: true, isTrusted };
  } catch (error) {
    console.error('Error checking accessibility permission:', error);
    return { success: false, error: error.message };
  }
});

// Default template pinning (settings)
ipcMain.handle('get-default-template-id', async () => {
  return db.getSetting(SETTINGS_KEYS.DEFAULT_TEMPLATE_ID) || '';
});

ipcMain.handle('set-default-template-id', async (_event, id) => {
  try {
    // allow null/empty to clear
    if (!id) {
      db.setSetting(SETTINGS_KEYS.DEFAULT_TEMPLATE_ID, '');
      return { success: true, id: '' };
    }

    const numericId = Number(id);
    if (!Number.isFinite(numericId) || numericId <= 0) {
      return { success: false, error: 'Invalid template id' };
    }

    // Validate template exists
    const template = db.getTemplate(numericId);
    if (!template) {
      return { success: false, error: 'Template not found' };
    }

    db.setSetting(SETTINGS_KEYS.DEFAULT_TEMPLATE_ID, String(numericId));
    return { success: true, id: String(numericId) };
  } catch (error) {
    console.error('Error saving default template id:', error);
    return { success: false, error: error.message };
  }
});

// ============= NEW WORKFLOW IPC HANDLERS =============

// Template selector: template selected
ipcMain.handle('template-selected', async (event, template, capturedText, executionContext) => {
  if (workflowManager) {
    workflowManager.onTemplateSelected(template, capturedText, {}, executionContext || {});
  }
  return true;
});

// Template selector: selection cancelled
ipcMain.handle('template-selection-cancelled', async () => {
  if (workflowManager) {
    workflowManager.onTemplateSelectionCancelled();
  }
  return true;
});

ipcMain.handle('run-template-from-main', async (_event, templateId) => {
  try {
    const numericTemplateId = Number(templateId);
    if (!Number.isFinite(numericTemplateId) || numericTemplateId <= 0) {
      return { success: false, error: 'Invalid template id' };
    }

    const template = db.getTemplate(numericTemplateId);
    if (!template) {
      return { success: false, error: 'Template not found' };
    }

    workflowManager?.startTemplateFromMain(template);
    return { success: true };
  } catch (error) {
    console.error('[Main] Failed to run template from main window:', error);
    return { success: false, error: error?.message || 'Failed to run template' };
  }
});

// Main window: response ready from background processing
ipcMain.handle('response-ready', async (event, responseText) => {
  if (workflowManager) {
    workflowManager.onResponseReady(responseText);
  }
  return true;
});

// Main window: response update for streaming
ipcMain.handle('response-update', async (event, responseText) => {
  if (workflowManager) {
    workflowManager.onResponseUpdate(responseText);
  }
  return true;
});

// Main window: response completion
ipcMain.handle('response-complete', async () => {
  if (workflowManager) {
    workflowManager.onResponseComplete();
  }
  return true;
});

// Response review: replace text and close
ipcMain.handle('replace-text-and-close', async (event, text) => {
  if (workflowManager) {
    await workflowManager.onReplaceTextAndClose(text);
  }
  return true;
});

// Response review: open main window
ipcMain.handle('open-main-window', async (_event, payload) => {
  if (workflowManager) {
    workflowManager.onOpenMainWindow(payload);
  }
  return true;
});

// Response review: close without action
ipcMain.handle('close-response-review', async () => {
  if (workflowManager) {
    workflowManager.onCloseResponseReview();
  }
  return true;
});

// Response review: cancel active streaming but keep review window open
ipcMain.handle('cancel-response-streaming', async () => {
  if (workflowManager) {
    workflowManager.onCancelResponseStreaming();
  }
  return true;
});

ipcMain.handle('set-review-window-layout', async (_event, mode) => {
  if (!workflowManager) {
    return { success: false, mode: 'main', error: 'Workflow manager is not initialized.' };
  }
  return workflowManager.setReviewWindowLayout(mode);
});

ipcMain.handle('get-response-review-bootstrap', async () => {
  if (!workflowManager) {
    return {};
  }
  return workflowManager.getResponseReviewBootstrap();
});

ipcMain.handle('prompt-send-failed', async (event, error) => {
  if (workflowManager) {
    workflowManager.onPromptSendFailed(error);
  }
  return true;
});

// OpenRouter settings
ipcMain.handle('get-openrouter-key-status', async () => {
  return openRouterManager.getKeyStatus();
});

ipcMain.handle('set-openrouter-api-key', async (_event, apiKey) => {
  return openRouterManager.setManualApiKey(apiKey);
});

ipcMain.handle('get-openrouter-auth-status', async () => {
  return openRouterManager.getAuthStatus();
});

ipcMain.handle('start-openrouter-oauth', async () => {
  return openRouterManager.startOAuth();
});

ipcMain.handle('cancel-openrouter-oauth', async () => {
  return openRouterManager.cancelOAuth();
});

ipcMain.handle('get-chatgpt-status', async () => {
  return chatGptSessionManager ? chatGptSessionManager.getStatus() : { connected: false };
});

ipcMain.handle('start-chatgpt-auth', async (_event, options) => {
  if (!chatGptSessionManager) {
    return { success: false, error: 'ChatGPT session manager not initialized.' };
  }

  try {
    broadcastChatGptStatusChanged();
    const status = await chatGptSessionManager.startAuthorization({
      accountId: typeof options?.accountId === 'string' ? options.accountId : undefined,
      newAccount: options?.newAccount === true
    });
    broadcastChatGptStatusChanged();
    return { success: true, status };
  } catch (err) {
    broadcastChatGptStatusChanged();
    return { success: false, error: err.message, code: err.code };
  }
});

ipcMain.handle('cancel-chatgpt-auth', async () => {
  if (chatGptSessionManager) {
    chatGptSessionManager.cancelAuthorization();
    broadcastChatGptStatusChanged();
  }
  return { success: true };
});

ipcMain.handle('disconnect-chatgpt', async () => {
  if (!chatGptSessionManager) {
    return { success: false, error: 'ChatGPT session manager not initialized.' };
  }

  try {
    const status = await chatGptSessionManager.disconnect();
    broadcastChatGptStatusChanged();
    return { success: true, status };
  } catch (error) {
    return { success: false, error: error.message, code: error.code };
  }
});

ipcMain.handle('get-chatgpt-models', async () => {
  if (!chatGptSessionManager) return [];
  return chatGptSessionManager.getModels();
});

ipcMain.handle('get-openai-compat-profiles', async () => {
  return openAiCompatibleManager ? openAiCompatibleManager.listProfiles() : [];
});

ipcMain.handle('save-openai-compat-profile', async (_event, profileInput) => {
  if (!openAiCompatibleManager) {
    return { success: false, error: 'OpenAI-compatible manager not initialized.' };
  }
  try {
    const profile = openAiCompatibleManager.saveProfile(profileInput || {});
    aiExecutionEngine?.abortActive({ provider: 'openai-compatible', reason: 'profile-changed' });
    const profiles = openAiCompatibleManager.listProfiles();
    broadcastToWindows('openai-compat-profiles-changed', profiles);
    return { success: true, profile, profiles };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
});

ipcMain.handle('delete-openai-compat-profile', async (_event, profileId) => {
  if (!openAiCompatibleManager) {
    return { success: false, error: 'OpenAI-compatible manager not initialized.' };
  }
  try {
    const deleted = openAiCompatibleManager.deleteProfile(String(profileId || ''));
    aiExecutionEngine?.abortActive({ provider: 'openai-compatible', reason: 'profile-changed' });
    const profiles = openAiCompatibleManager.listProfiles();
    broadcastToWindows('openai-compat-profiles-changed', profiles);
    return { success: deleted, profiles };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
});

ipcMain.handle('test-openai-compat-connection', async (_event, testInput) => {
  if (!openAiCompatibleManager) {
    return { ok: false, modelCount: 0, models: [], latencyMs: 0, error: 'OpenAI-compatible manager not initialized.' };
  }
  return openAiCompatibleManager.testConnection(testInput || {});
});

ipcMain.handle('get-openai-compat-models', async () => {
  if (!openAiCompatibleManager) return [];
  return openAiCompatibleManager.discoverAllModels();
});

ipcMain.handle('get-direct-byok-status', async () => {
  if (!directByokManager) {
    return {
      openai: { hasKey: false, updatedAt: null },
      anthropic: { hasKey: false, updatedAt: null },
      google: { hasKey: false, updatedAt: null }
    };
  }
  return directByokManager.getStatus();
});

ipcMain.handle('save-direct-byok-key', async (_event, providerId, apiKey) => {
  if (!directByokManager) {
    return { success: false, error: 'Direct BYOK manager not initialized.' };
  }
  try {
    const status = directByokManager.saveApiKey(providerId, apiKey);
    aiExecutionEngine?.abortActive({ provider: providerId, reason: 'key-changed' });
    broadcastToWindows('direct-byok-changed', status);
    return { success: true, status };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
});

ipcMain.handle('clear-direct-byok-key', async (_event, providerId) => {
  if (!directByokManager) {
    return { success: false, error: 'Direct BYOK manager not initialized.' };
  }
  try {
    const status = directByokManager.clearApiKey(providerId);
    aiExecutionEngine?.abortActive({ provider: providerId, reason: 'key-cleared' });
    broadcastToWindows('direct-byok-changed', status);
    return { success: true, status };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
});

ipcMain.handle('test-direct-byok-connection', async (_event, providerId, apiKey) => {
  if (!directByokManager) {
    return { ok: false, modelCount: 0, models: [], latencyMs: 0, error: 'Direct BYOK manager not initialized.' };
  }
  return directByokManager.testConnection(providerId, apiKey);
});

ipcMain.handle('get-direct-byok-models', async () => {
  if (!directByokManager) return [];
  return directByokManager.discoverAllModels();
});

ipcMain.handle('consume-model-discovery-warnings', async () => {
  return modelDiscoveryScheduler ? modelDiscoveryScheduler.consumePendingWarnings() : [];
});

ipcMain.handle('get-web-search-status', async () => {
  if (!webSearchManager) {
    return createEmptyWebSearchStatus();
  }
  return webSearchManager.getStatus();
});

ipcMain.handle('set-web-search-mode', async (_event, mode) => {
  if (!webSearchManager) {
    return { success: false, error: 'Web search manager not initialized.' };
  }
  try {
    const status = webSearchManager.setActiveMode(mode);
    broadcastToWindows('web-search-changed', status);
    return { success: true, status };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
});

ipcMain.handle('save-web-search-provider-config', async (_event, providerId, config) => {
  if (!webSearchManager) {
    return { success: false, error: 'Web search manager not initialized.' };
  }
  try {
    const status = webSearchManager.saveProviderConfig(providerId, config);
    broadcastToWindows('web-search-changed', status);
    return { success: true, status };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
});

ipcMain.handle('clear-web-search-provider-config', async (_event, providerId) => {
  if (!webSearchManager) {
    return { success: false, error: 'Web search manager not initialized.' };
  }
  try {
    const status = webSearchManager.clearProviderConfig(providerId);
    broadcastToWindows('web-search-changed', status);
    return { success: true, status };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
});

ipcMain.handle('test-web-search-provider', async (_event, providerId, overrideConfig, query) => {
  if (!webSearchManager) {
    return {
      ok: false,
      providerId: providerId || 'duckduckgo',
      providerLabel: String(providerId || 'DuckDuckGo'),
      resultCount: 0,
      results: [],
      latencyMs: 0,
      error: 'Web search manager not initialized.'
    };
  }
  return webSearchManager.testSearch(providerId, overrideConfig, query);
});

ipcMain.handle('get-llm-settings', async () => {
  return openRouterManager.getLlmSettings();
});

ipcMain.handle('get-provider-model-overrides', async () => {
  return openRouterManager.getProviderModelOverrides();
});

ipcMain.handle('set-provider-model-override', async (_event, providerKey, modelId) => {
  const nextModelId = modelId == null || modelId === '' ? null : String(modelId);
  return openRouterManager.setProviderModelOverride(providerKey, nextModelId);
});

ipcMain.handle('get-provider-model-catalog', async () => {
  return openRouterManager.getProviderModelCatalog();
});

ipcMain.handle('set-selected-model', async (_event, modelId) => {
  return openRouterManager.setSelectedModel(modelId);
});

ipcMain.handle('set-llm-params', async (_event, params) => {
  return openRouterManager.setLlmParams(params || {});
});

ipcMain.handle('open-external-url', async (_event, rawUrl) => {
  try {
    const url = normalizeTrustedExternalUrl(rawUrl);
    if (!url) {
      return { success: false, error: 'Invalid URL protocol.' };
    }

    await openUrlInDefaultBrowser(url);
    return { success: true };
  } catch (error) {
    return { success: false, error: error?.message || 'Failed to open URL.' };
  }
});

ipcMain.handle('copy-text-to-clipboard', async (_event, rawText) => {
  try {
    const text = typeof rawText === 'string' ? rawText : '';
    clipboard.writeText(text);
    return { success: true };
  } catch (error) {
    return { success: false, error: error?.message || 'Failed to copy text.' };
  }
});

ipcMain.handle('resolve-attachment-file', async (_event, payload) => {
  return attachmentManager
    ? attachmentManager.resolveAttachmentFile(payload)
    : resolveAttachmentFilePayload(payload);
});

ipcMain.handle('inspect-attachment-file', async (_event, payload) => {
  if (!attachmentManager) {
    return { success: false, error: 'Attachment manager is unavailable.' };
  }
  return attachmentManager.inspectAttachmentFile(payload);
});

ipcMain.handle('capture-screenshot-attachment', async () => {
  return captureScreenshotAttachmentPayload();
});

ipcMain.handle('read-attachment-preview', async (_event, payload) => {
  if (!attachmentManager) {
    return { success: false, error: 'Attachment manager is unavailable.' };
  }
  return attachmentManager.readAttachmentPreview(payload?.relativePath, payload?.mimeType);
});

/**
 * Handle audio transcription request from the renderer process.
 * @param {Object} _event - The IPC event object.
 * @param {ArrayBuffer} arrayBuffer - The raw audio buffer.
 * @returns {Promise<Object>} Object containing success and transcribed text or error.
 */
ipcMain.handle('get-audio-transcription-capability', async () => {
  if (!audioTranscriptionService) {
    return { available: false, providers: [] };
  }
  const selectedModel = openRouterManager?.getSelectedModel?.() || null;
  return audioTranscriptionService.getCapability(selectedModel);
});

ipcMain.handle('transcribe-audio', async (_event, arrayBuffer) => {
  try {
    const selectedModel = openRouterManager?.getSelectedModel?.() || null;
    if (audioTranscriptionService) {
      const result = await audioTranscriptionService.transcribeAudioBuffer(arrayBuffer, {
        preferredModelId: selectedModel
      });
      return {
        success: true,
        text: result.text,
        providerId: result.providerId,
        providerLabel: result.providerLabel
      };
    }

    const audioModel = openRouterManager.getGlobalTaskModel('audio_transcription') || 'openai/gpt-transcribe';
    const openAiKey = directByokManager ? directByokManager.getApiKey('openai') : null;
    if (openAiKey) {
      const text = await transcribeAudioWithOpenAi(openAiKey, arrayBuffer, audioModel);
      return { success: true, text };
    }

    const { apiKey } = openRouterManager.resolveApiKeyWithSource();
    if (!apiKey) {
      return {
        success: false,
        error: 'Audio transcription requires a configured speech-to-text provider in Settings.'
      };
    }
    const text = await transcribeAudio(apiKey, arrayBuffer, audioModel);
    return { success: true, text };
  } catch (error) {
    log.error('Audio transcription IPC failed with exception:', error);
    return { success: false, error: error?.message || 'Unknown transcription error' };
  }
});

ipcMain.handle('llm-request', async (_event, payload) => {
  const correlationId = createCorrelationId();
  const rawAttachments = Array.isArray(payload?.attachments) ? payload.attachments : [];
  const normalizedPayload = {
    ...(payload && typeof payload === 'object' ? payload : {}),
    attachments: rawAttachments
  };
  const routing = aiExecutionEngine.resolveRoute(normalizedPayload?.model, {
    correlationId,
    reasoningEffort: normalizedPayload?.reasoning_effort || normalizedPayload?.reasoningEffort
  });
  const resolvedModel = routing.model;
  const modelCandidates = [
    resolvedModel,
    ...(Array.isArray(routing.localFallbackCandidates) ? routing.localFallbackCandidates : [])
  ].filter((value, index, arr) => typeof value === 'string' && value.trim().length > 0 && arr.indexOf(value) === index);

  let errorResult = null;
  if (workflowManager) {
    await workflowManager.startLlmRequest({
      ...normalizedPayload,
      regenerate: Boolean(normalizedPayload?.regenerate),
      model: resolvedModel,
      modelCandidates,
      fallbackModels: routing.fallbackModels,
      allowedModels: routing.allowedModels,
      costQualityTradeoff: routing.costQualityTradeoff,
      correlationId,
      onError: (message, code) => {
        errorResult = { success: false, error: message, code };
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('llm-request-error', { message });
        }
      }
    });
  }
  return errorResult || true;
});

// Interaction history
ipcMain.handle('get-interactions', async (_event, limit) => {
  return db.getInteractions(limit || 50);
});

ipcMain.handle('get-conversations-metadata', async (_event, limit, offset) => {
  return db.getConversationsMetadata(limit || 50, offset || 0);
});

ipcMain.handle('get-conversations-count', async (_event) => {
  return db.getConversationsCount();
});

ipcMain.handle('get-regular-conversations-metadata', async (_event, limit, offset) => {
  return db.getRegularConversationsMetadata(limit || 50, offset || 0);
});

ipcMain.handle('get-regular-conversations-count', async (_event) => {
  return db.getRegularConversationsCount();
});

ipcMain.handle('get-one-off-action-folders', async () => {
  return db.getOneOffActionFolders();
});

ipcMain.handle('get-one-off-folder-conversations', async (_event, folderKey, limit, offset) => {
  return db.getOneOffFolderConversations(folderKey, limit || 50, offset || 0);
});

ipcMain.handle('search-interactions', async (_event, payload) => {
  if (!historySearch) {
    return { query: '', interactions: [], matches: [] };
  }
  return historySearch.searchInteractions(payload || {});
});

ipcMain.handle('get-interaction-conversation', async (_event, conversationId) => {
  if (!conversationId || typeof conversationId !== 'string') {
    return { success: false, error: 'Missing conversation id', interactions: [] };
  }

  const interactions = db.getInteractionsByConversationId(conversationId);
  if (!Array.isArray(interactions) || interactions.length === 0) {
    return { success: false, error: 'Conversation not found', interactions: [] };
  }

  return { success: true, interactions };
});

ipcMain.handle('resume-interaction-conversation', async (_event, conversationId) => {
  if (!conversationId || typeof conversationId !== 'string') {
    return { success: false, error: 'Missing conversation id' };
  }

  if (!workflowManager) {
    return { success: false, error: 'Workflow manager is not initialized.' };
  }

  return workflowManager.resumeInteractionConversation(conversationId);
});

ipcMain.handle('fork-interaction-conversation', async (_event, payload) => {
  const conversationId = typeof payload?.conversationId === 'string' ? payload.conversationId.trim() : '';
  const upToTurnIndex = Number(payload?.upToTurnIndex);
  if (!conversationId) {
    return { success: false, error: 'Missing conversation id' };
  }
  if (!Number.isInteger(upToTurnIndex) || upToTurnIndex < 1) {
    return { success: false, error: 'Invalid turn index' };
  }

  const forked = db.forkConversation(conversationId, upToTurnIndex, {
    mapAttachmentsJson: (rawJson, newConversationId) => (
      attachmentManager ? attachmentManager.copyTurnAttachments(rawJson, newConversationId) : rawJson
    )
  });

  if (!forked) {
    return { success: false, error: 'Conversation turn could not be forked.' };
  }

  return {
    success: true,
    conversationId: forked.conversationId,
    title: forked.title,
    interactions: forked.interactions
  };
});

ipcMain.handle('delete-interaction', async (_event, id) => {
  if (!id) return { success: false, error: 'Missing interaction id' };
  const ok = db.deleteInteraction(Number(id));
  return ok ? { success: true } : { success: false, error: 'Interaction not found' };
});

ipcMain.handle('delete-interaction-conversation', async (_event, conversationId) => {
  if (!conversationId || typeof conversationId !== 'string') {
    return { success: false, error: 'Missing conversation id' };
  }

  const ok = db.deleteInteractionsByConversationId(conversationId);
  if (ok) {
    attachmentManager?.deleteConversationAttachments(conversationId);
  }
  return ok ? { success: true } : { success: false, error: 'Conversation not found' };
});

ipcMain.handle('preview-delete-interactions-by-period', async (_event, payload) => {
  const parsed = parseBulkDeleteRangePayload(payload || {});
  if (!parsed.success) {
    return { success: false, error: parsed.error || 'Invalid bulk delete range.', conversationCount: 0 };
  }

  const conversationIds = db.getConversationIdsByLastActivityRange(parsed.range);
  return {
    success: true,
    conversationCount: conversationIds.length
  };
});

ipcMain.handle('delete-interactions-by-period', async (_event, payload) => {
  const parsed = parseBulkDeleteRangePayload(payload || {});
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error || 'Invalid bulk delete range.',
      deletedConversationCount: 0,
      deletedInteractionCount: 0,
      deletedConversationIds: []
    };
  }

  const conversationIds = db.getConversationIdsByLastActivityRange(parsed.range);
  if (conversationIds.length === 0) {
    return {
      success: true,
      deletedConversationCount: 0,
      deletedInteractionCount: 0,
      deletedConversationIds: []
    };
  }

  const result = db.executeConversationBulkDelete(conversationIds);
  attachmentManager?.deleteConversationsAttachments(conversationIds);
  return {
    success: true,
    deletedConversationCount: Number(result?.deletedConversationCount || 0),
    deletedInteractionCount: Number(result?.deletedInteractionCount || 0),
    deletedConversationIds: conversationIds
  };
});
