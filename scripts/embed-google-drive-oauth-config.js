const fs = require('fs');
const path = require('path');

const ENV_FILE = path.join(process.cwd(), '.env');
const OUTPUT_DIR = path.join(process.cwd(), 'build');
const OUTPUT_FILE = path.join(OUTPUT_DIR, 'google-drive-oauth-config.json');
const ENV_KEY = 'PROMPTCATCHER_GOOGLE_CLIENT_ID';

/**
 * Parse dotenv-style file contents.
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
 * Read the Google client id from process env or local .env.
 * @returns {string}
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
 * Write the build resource used by packaged and dev runs.
 * @returns {void}
 */
function main() {
  const clientId = readEnvValue();
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  let existingClientId = '';
  if (fs.existsSync(OUTPUT_FILE)) {
    try {
      const raw = fs.readFileSync(OUTPUT_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      existingClientId = parsed?.clientId || parsed?.googleClientId || '';
    } catch {
      // Ignore parse errors
    }
  }

  const finalClientId = clientId || existingClientId;
  fs.writeFileSync(
    OUTPUT_FILE,
    JSON.stringify(
      {
        clientId: finalClientId || '',
        generatedAt: new Date().toISOString()
      },
      null,
      2
    ),
    'utf-8'
  );

  if (finalClientId) {
    console.log('[build] Embedded Google Drive OAuth client id config resource.');
  } else {
    console.log('[build] Google Drive OAuth client id missing; wrote empty resource.');
  }
}

main();
