const fs = require('fs');
const path = require('path');

const ENV_FILE = path.join(process.cwd(), '.env');
const OUTPUT_DIR = path.join(process.cwd(), 'build');
const OUTPUT_FILE = path.join(OUTPUT_DIR, 'openrouter-shared-key.json');
const ENV_KEY = 'OPENROUTER_SHARED_API_KEY';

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

function readEnvValue() {
  if (process.env[ENV_KEY] && process.env[ENV_KEY].trim()) {
    return process.env[ENV_KEY].trim();
  }

  if (!fs.existsSync(ENV_FILE)) return '';
  const parsed = parseDotEnv(fs.readFileSync(ENV_FILE, 'utf-8'));
  const candidate = parsed[ENV_KEY];
  return typeof candidate === 'string' ? candidate.trim() : '';
}

function main() {
  const key = readEnvValue();
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  let existingKey = '';
  if (fs.existsSync(OUTPUT_FILE)) {
    try {
      const raw = fs.readFileSync(OUTPUT_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      existingKey = parsed?.openrouterSharedApiKey || '';
    } catch {
      // Ignore parse errors
    }
  }

  const finalKey = key || existingKey;

  fs.writeFileSync(
    OUTPUT_FILE,
    JSON.stringify(
      {
        openrouterSharedApiKey: finalKey || '',
        generatedAt: new Date().toISOString()
      },
      null,
      2
    ),
    'utf-8'
  );

  if (finalKey) {
    console.log('[build] Embedded shared OpenRouter key resource.');
  } else {
    console.log('[build] Shared OpenRouter key missing; wrote empty resource.');
  }
}

main();
