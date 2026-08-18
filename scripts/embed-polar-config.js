const fs = require('fs');
const path = require('path');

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
 * Read Polar environment variables from process env or local .env file.
 * @returns {{ checkoutUrl: string, organizationId: string, polarEnv: string }}
 */
function readEnvMap() {
  const parsed = fs.existsSync(ENV_FILE) ? parseDotEnv(fs.readFileSync(ENV_FILE, 'utf-8')) : {};
  return {
    checkoutUrl: process.env.POLAR_CHECKOUT_URL || parsed.POLAR_CHECKOUT_URL || '',
    organizationId: process.env.POLAR_ORGANIZATION_ID || parsed.POLAR_ORGANIZATION_ID || '',
    polarEnv: process.env.POLAR_ENV || parsed.POLAR_ENV || ''
  };
}

/**
 * Main execution block writing build configuration resource for Polar.
 * @returns {void}
 */
function main() {
  const config = readEnvMap();
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  let existing = {};
  if (fs.existsSync(OUTPUT_FILE)) {
    try {
      existing = JSON.parse(fs.readFileSync(OUTPUT_FILE, 'utf-8'));
    } catch {
      existing = {};
    }
  }

  const finalConfig = {
    checkoutUrl: config.checkoutUrl || existing.checkoutUrl || '',
    organizationId: config.organizationId || existing.organizationId || '',
    polarEnv: config.polarEnv || existing.polarEnv || '',
    generatedAt: new Date().toISOString()
  };

  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(finalConfig, null, 2), 'utf-8');

  if (finalConfig.checkoutUrl || finalConfig.organizationId) {
    console.log('[build] Embedded Polar licensing config resource.');
  } else {
    console.log('[build] Polar licensing config missing; wrote empty resource.');
  }
}

main();
