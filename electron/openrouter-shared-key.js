const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const SHARED_KEY_ENV = 'OPENROUTER_SHARED_API_KEY';
const SHARED_KEY_RESOURCE_FILE = 'openrouter-shared-key.json';

function normalizeKey(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readSharedKeyFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    return normalizeKey(parsed?.openrouterSharedApiKey);
  } catch {
    return null;
  }
}

function getSharedKeyCandidatePaths() {
  if (app.isPackaged) {
    return [path.join(process.resourcesPath, SHARED_KEY_RESOURCE_FILE)];
  }

  return [path.join(process.cwd(), 'build', SHARED_KEY_RESOURCE_FILE)];
}

function getSharedOpenRouterApiKey() {
  const envKey = normalizeKey(process.env[SHARED_KEY_ENV]);
  if (envKey) return envKey;

  for (const candidatePath of getSharedKeyCandidatePaths()) {
    const key = readSharedKeyFile(candidatePath);
    if (key) return key;
  }

  return null;
}

module.exports = {
  SHARED_KEY_ENV,
  SHARED_KEY_RESOURCE_FILE,
  getSharedOpenRouterApiKey
};
