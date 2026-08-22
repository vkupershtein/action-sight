const fs = require('fs');
const path = require('path');
const log = require('electron-log');
const { app } = require('electron');

const SETTINGS_FILE_NAME = 'global-settings.json';
const CONFIG_FILE_NAME = 'global-settings-config.json';

/**
 * Returns candidate file paths for the packaged global settings config file.
 * 
 * @returns {string[]} Candidate paths.
 */
function getConfigCandidatePaths() {
  if (app && app.isPackaged) {
    return [path.join(process.resourcesPath, CONFIG_FILE_NAME)];
  }
  return [path.join(process.cwd(), 'build', CONFIG_FILE_NAME)];
}

/**
 * Retrieves the global settings URL config embedded at build time.
 * 
 * @returns {string} The resolved global settings URL.
 */
function getPackagedGlobalSettingsUrl() {
  for (const candidatePath of getConfigCandidatePaths()) {
    try {
      if (fs.existsSync(candidatePath)) {
        const raw = fs.readFileSync(candidatePath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (typeof parsed?.globalSettingsUrl === 'string' && parsed.globalSettingsUrl.trim().length > 0) {
          return parsed.globalSettingsUrl.trim();
        }
      }
    } catch {
      continue;
    }
  }
  return '';
}

/**
 * Downloads the global settings JSON file from the configured or default URL.
 * Saves it in the application userData directory.
 * 
 * @param {Object} db - The database instance to query settings.
 * @param {string} userDataPath - Absolute path to Electron userData directory.
 * @returns {Promise<boolean>} True if download and write succeeded, false otherwise.
 */
async function downloadGlobalSettings(db, userDataPath) {
  let url = db.getSetting('global_settings_url');
  if (!url || typeof url !== 'string' || url.trim().length === 0) {
    url = getPackagedGlobalSettingsUrl();
  }

  if (!url || url.trim().length === 0) {
    log.info('[GlobalSettings] No global settings URL configured. Skipping download.');
    return false;
  }

  log.info(`[GlobalSettings] Downloading global settings from: ${url}`);
  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(3000),
      headers: {
        'Accept': 'application/json',
        'Cache-Control': 'no-cache'
      }
    });

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const data = await response.json();
    if (!data || typeof data !== 'object') {
      throw new Error('Downloaded content is not a valid JSON object');
    }

    const filePath = path.join(userDataPath, SETTINGS_FILE_NAME);
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
    log.info('[GlobalSettings] Global settings downloaded and updated successfully.');
    return true;
  } catch (error) {
    log.error('[GlobalSettings] Failed to download global settings:', error?.message || error);
    return false;
  }
}

/**
 * Resolves the default model identifier for a provider from the cached settings.
 * Selects from reasoning_models when reasoning effort is active, falling back to default_models.
 * 
 * @param {string} userDataPath - Absolute path to Electron userData directory.
 * @param {string} providerKey - Key of the provider (e.g. 'google', 'openai', 'free').
 * @param {Object|string} [options] - Optional options object or reasoning effort string.
 * @param {string} [options.reasoningEffort] - Reasoning effort level (e.g. 'none', 'low', 'medium', 'high').
 * @returns {string|null} The resolved model ID, or null if not found.
 */
function getGlobalDefaultModel(userDataPath, providerKey, options = {}) {
  const filePath = path.join(userDataPath, SETTINGS_FILE_NAME);
  if (!fs.existsSync(filePath)) {
    return null;
  }

  const effortStr = typeof options === 'string'
    ? options
    : (options?.reasoningEffort || options?.reasoning_effort || '');
  const isReasoningActive = typeof effortStr === 'string'
    && effortStr.trim().length > 0
    && effortStr.trim().toLowerCase() !== 'none';

  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    const data = JSON.parse(content);
    if (isReasoningActive && data?.reasoning_models && typeof data.reasoning_models === 'object') {
      const reasoningModelId = data.reasoning_models[providerKey];
      if (typeof reasoningModelId === 'string' && reasoningModelId.trim().length > 0) {
        return reasoningModelId.trim();
      }
    }
    const defaultModels = data?.default_models || data;
    if (defaultModels && typeof defaultModels === 'object') {
      const modelId = defaultModels[providerKey];
      if (typeof modelId === 'string' && modelId.trim().length > 0) {
        return modelId.trim();
      }
    }
  } catch (error) {
    log.error('[GlobalSettings] Error reading/parsing global settings:', error?.message || error);
  }

  return null;
}

/**
 * Resolves a task-specific model identifier from the cached global settings.
 * 
 * @param {string} userDataPath - Absolute path to Electron userData directory.
 * @param {string} taskKey - Key of the task (e.g. 'audio_transcription', 'title_generation', 'embeddings').
 * @returns {string|null} The resolved model ID, or null if not found.
 */
function getGlobalTaskModel(userDataPath, taskKey) {
  const filePath = path.join(userDataPath, SETTINGS_FILE_NAME);
  if (!fs.existsSync(filePath)) {
    return null;
  }

  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    const data = JSON.parse(content);
    const taskModels = data?.task_models;
    if (taskModels && typeof taskModels === 'object') {
      const modelId = taskModels[taskKey];
      if (typeof modelId === 'string' && modelId.trim().length > 0) {
        return modelId.trim();
      }
    }
  } catch (error) {
    log.error('[GlobalSettings] Error reading/parsing global settings:', error?.message || error);
  }

  return null;
}

module.exports = {
  downloadGlobalSettings,
  getGlobalDefaultModel,
  getGlobalTaskModel,
  getPackagedGlobalSettingsUrl,
  SETTINGS_FILE_NAME,
  CONFIG_FILE_NAME
};

