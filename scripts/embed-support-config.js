const fs = require('fs');
const path = require('path');
const { resolveSupportConfig } = require('../electron/support-config');

const ENV_FILE = path.join(process.cwd(), '.env');
const OUTPUT_DIR = path.join(process.cwd(), 'build');
const OUTPUT_FILE = path.join(OUTPUT_DIR, 'support-config.json');

/**
 * Parse dotenv format file contents.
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
 * Read and validate the support URL from process env or the local .env file.
 * @returns {{ supportUrl: string }}
 */
function readEnvMap() {
  const rawValue = process.env.BUYMEACOFFEE_URL !== undefined
    ? process.env.BUYMEACOFFEE_URL
    : (fs.existsSync(ENV_FILE) ? parseDotEnv(fs.readFileSync(ENV_FILE, 'utf-8')).BUYMEACOFFEE_URL : undefined);
  return resolveSupportConfig({ BUYMEACOFFEE_URL: rawValue });
}

/**
 * Write the project support resource, overwriting any stale configuration.
 * @returns {void}
 */
function main() {
  const config = readEnvMap();
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const finalConfig = {
    supportUrl: config.supportUrl,
    generatedAt: new Date().toISOString()
  };

  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(finalConfig, null, 2), 'utf-8');

  if (config.supportUrl) {
    console.log('[build] Embedded project support URL resource.');
  } else {
    console.log('[build] BUYMEACOFFEE_URL missing or invalid; wrote empty project support resource.');
  }
}

main();
