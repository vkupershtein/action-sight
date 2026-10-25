const fs = require('fs');
const path = require('path');
const { resolveSupportConfig } = require('../electron/support-config');

const ENV_FILE = path.join(process.cwd(), '.env');
const OUTPUT_DIR = path.join(process.cwd(), 'build');
const OUTPUT_FILE = path.join(OUTPUT_DIR, 'polar-config.json');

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
 * @returns {{ checkoutUrl: string }}
 */
function readEnvMap() {
  const parsed = fs.existsSync(ENV_FILE) ? parseDotEnv(fs.readFileSync(ENV_FILE, 'utf-8')) : {};
  return resolveSupportConfig({ POLAR_CHECKOUT_URL: process.env.POLAR_CHECKOUT_URL ?? parsed.POLAR_CHECKOUT_URL });
}

/**
 * Write the required project support resource or fail the build clearly.
 * @returns {void}
 */
function main() {
  let config;
  try {
    config = readEnvMap();
  } catch (error) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    fs.writeFileSync(OUTPUT_FILE, JSON.stringify({ checkoutUrl: '' }), 'utf-8');
    console.error(`[build] ${error.message}`);
    process.exitCode = 1;
    return;
  }
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const finalConfig = {
    checkoutUrl: config.checkoutUrl,
    generatedAt: new Date().toISOString()
  };

  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(finalConfig, null, 2), 'utf-8');

  console.log('[build] Embedded project support checkout resource.');
}

main();
