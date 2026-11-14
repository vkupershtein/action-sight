const fs = require('fs');
const path = require('path');

const DATABASE_FILENAME = 'prompts.db';
const LOCAL_STATE_FILENAME = 'Local State';
const DATABASE_SIDECAR_SUFFIXES = ['-wal', '-shm', '-journal'];
const LEGACY_USER_DATA_DIR_NAMES = ['PromptCatcher', 'prompt-catcher'];

/**
 * Resolve candidate legacy userData directories inside the OS appData folder.
 * @param {string} appDataPath
 * @param {string} currentUserDataPath
 * @returns {string[]}
 */
function getLegacyUserDataCandidates(appDataPath, currentUserDataPath) {
  if (!appDataPath) return [];
  const normalizedCurrent = path.resolve(currentUserDataPath || '');
  return LEGACY_USER_DATA_DIR_NAMES
    .map((dirName) => path.join(appDataPath, dirName))
    .filter((candidate) => path.resolve(candidate) !== normalizedCurrent);
}

/**
 * Copy prompts.db and any existing SQLite sidecar files from sourceDir to targetDir.
 * @param {string} sourceDir
 * @param {string} targetDir
 * @returns {string[]}
 */
function copyDatabaseFiles(sourceDir, targetDir, { includeLocalState = false } = {}) {
  fs.mkdirSync(targetDir, { recursive: true });
  const copiedFiles = [DATABASE_FILENAME];
  fs.copyFileSync(path.join(sourceDir, DATABASE_FILENAME), path.join(targetDir, DATABASE_FILENAME));
  for (const suffix of DATABASE_SIDECAR_SUFFIXES) {
    const fileName = `${DATABASE_FILENAME}${suffix}`;
    const sourceFile = path.join(sourceDir, fileName);
    if (fs.existsSync(sourceFile)) {
      fs.copyFileSync(sourceFile, path.join(targetDir, fileName));
      copiedFiles.push(fileName);
    }
  }
  if (includeLocalState) {
    const sourceLocalState = path.join(sourceDir, LOCAL_STATE_FILENAME);
    const targetLocalState = path.join(targetDir, LOCAL_STATE_FILENAME);
    if (fs.existsSync(sourceLocalState) && !fs.existsSync(targetLocalState)) {
      fs.copyFileSync(sourceLocalState, targetLocalState);
      copiedFiles.push(LOCAL_STATE_FILENAME);
    }
  }
  return copiedFiles;
}

/**
 * Migrate prompts.db from a legacy PromptCatcher userData directory if no database exists yet.
 * @param {{ userDataPath: string, appDataPath: string, logger?: { info?: Function, warn?: Function } }} options
 * @returns {{ migrated: boolean, reason?: string, sourceDir?: string, copiedFiles?: string[] }}
 */
function migrateLegacyUserDataDatabase({ userDataPath, appDataPath, logger = null }) {
  if (!userDataPath || !appDataPath) {
    return { migrated: false, reason: 'missing_paths' };
  }
  const targetDbPath = path.join(userDataPath, DATABASE_FILENAME);
  if (fs.existsSync(targetDbPath)) {
    return { migrated: false, reason: 'already_exists' };
  }
  const candidates = getLegacyUserDataCandidates(appDataPath, userDataPath);
  for (const candidateDir of candidates) {
    const sourceDbPath = path.join(candidateDir, DATABASE_FILENAME);
    if (!fs.existsSync(sourceDbPath)) continue;
    try {
      const copiedFiles = copyDatabaseFiles(candidateDir, userDataPath, {
        includeLocalState: process.platform === 'win32'
      });
      logger?.info?.(`[Main] Migrated legacy database from ${candidateDir} to ${userDataPath}`);
      return { migrated: true, sourceDir: candidateDir, copiedFiles };
    } catch (error) {
      logger?.warn?.(`[Main] Failed to migrate legacy database from ${candidateDir}:`, error);
      return { migrated: false, reason: 'copy_failed' };
    }
  }
  return { migrated: false, reason: 'not_found' };
}

module.exports = {
  DATABASE_FILENAME,
  LEGACY_USER_DATA_DIR_NAMES,
  getLegacyUserDataCandidates,
  copyDatabaseFiles,
  migrateLegacyUserDataDatabase
};
