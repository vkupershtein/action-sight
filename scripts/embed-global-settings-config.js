const fs = require('fs');
const path = require('path');

const ENV_FILE = path.join(process.cwd(), '.env');
const OUTPUT_DIR = path.join(process.cwd(), 'build');
const OUTPUT_FILE = path.join(OUTPUT_DIR, 'global-settings-config.json');
const ENV_KEY = 'GLOBAL_SETTINGS_URL';

/**
 * Simple parser for dotenv format file contents.
 * 
 * @param {string} content - Dotenv file content.
 * @returns {Record<string, string>} Map of keys to values.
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
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

/**
 * Reads the environment variable value from process environment or local .env file.
 * 
 * @returns {string} The resolved environment value.
 */
function readEnvValue() {
  if (process.env[ENV_KEY] && process.env[ENV_KEY].trim()) {
    return process.env[ENV_KEY].trim();
  }

  if (!fs.existsSync(ENV_FILE)) return '';
  const parsed = parseDotEnv(fs.readFileSync(ENV_FILE, 'utf-8'));
  const candidate = parsed[ENV_KEY];
  return typeof candidate === 'string' ? candidate.trim() : '';
}

/**
 * Main execution block writing build configuration resource.
 * 
 * @returns {void}
 */
function main() {
  const url = readEnvValue();
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  let existingUrl = '';
  if (fs.existsSync(OUTPUT_FILE)) {
    try {
      const raw = fs.readFileSync(OUTPUT_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      existingUrl = parsed?.globalSettingsUrl || '';
    } catch {
      // Ignore parse errors
    }
  }

  const finalUrl = url || existingUrl;

  fs.writeFileSync(
    OUTPUT_FILE,
    JSON.stringify(
      {
        globalSettingsUrl: finalUrl || '',
        generatedAt: new Date().toISOString()
      },
      null,
      2
    ),
    'utf-8'
  );

  if (finalUrl) {
    console.log('[build] Embedded global settings URL config resource.');
  } else {
    console.log('[build] Global settings URL config missing; wrote empty resource.');
  }
}

main();
