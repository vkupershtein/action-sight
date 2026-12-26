const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ENV_FILE_NAME = '.env';
const DEVELOPER_ID_IDENTITY_PATTERN = /^\s*\d+\)\s+[A-Fa-f0-9]+\s+"(Developer ID Application:[^"]+)"/m;

/**
 * Parse dotenv-style file contents into a key-value map.
 * @param {string} content
 * @returns {Record<string, string>}
 */
function parseDotEnv(content) {
  const result = {};
  const lines = String(content || '').split(/\r?\n/);

  for (const lineRaw of lines) {
    const line = lineRaw.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }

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
 * Load key-value pairs from a dotenv file if it exists.
 * @param {string} envFilePath
 * @param {typeof fs} [fsModule]
 * @returns {Record<string, string>}
 */
function loadDotEnvFile(envFilePath, fsModule = fs) {
  if (!fsModule.existsSync(envFilePath)) {
    return {};
  }
  return parseDotEnv(fsModule.readFileSync(envFilePath, 'utf-8'));
}

/**
 * Read a configuration value, preferring process environment over the local .env file.
 * @param {string} key
 * @param {NodeJS.ProcessEnv} processEnv
 * @param {Record<string, string>} dotEnvValues
 * @returns {string}
 */
function readConfigValue(key, processEnv, dotEnvValues) {
  const fromProcess = processEnv[key];
  if (typeof fromProcess === 'string' && fromProcess.trim()) {
    return fromProcess.trim();
  }
  const fromFile = dotEnvValues[key];
  return typeof fromFile === 'string' ? fromFile.trim() : '';
}

/**
 * Expand a leading tilde segment to the user's home directory.
 * @param {string} filePath
 * @param {string} [homeDir]
 * @returns {string}
 */
function expandHomePath(filePath, homeDir = os.homedir()) {
  if (filePath === '~') {
    return homeDir;
  }
  if (filePath.startsWith('~/')) {
    return path.join(homeDir, filePath.slice(2));
  }
  return filePath;
}

/**
 * Extract the first valid Developer ID Application identity name from security find-identity output.
 * @param {string} output
 * @returns {string | null}
 */
function extractDeveloperIdIdentity(output) {
  const match = DEVELOPER_ID_IDENTITY_PATTERN.exec(String(output || ''));
  return match ? match[1] : null;
}

/**
 * Decode an App Store Connect API key value (raw PEM or Base64) to PEM text.
 * @param {string} rawApiKey
 * @returns {string}
 */
function decodeApiKeyContent(rawApiKey) {
  if (rawApiKey.includes('BEGIN PRIVATE KEY')) {
    return rawApiKey.endsWith('\n') ? rawApiKey : `${rawApiKey}\n`;
  }
  const normalizedBase64 = rawApiKey.replace(/\s+/g, '');
  const decoded = Buffer.from(normalizedBase64, 'base64').toString('utf-8');
  if (!decoded.includes('BEGIN PRIVATE KEY')) {
    throw new Error('APPLE_API_KEY in .env could not be decoded into a valid .p8 private key.');
  }
  return decoded.endsWith('\n') ? decoded : `${decoded}\n`;
}

/**
 * Resolve notarization credentials from process env and .env values.
 * @param {object} options
 * @param {NodeJS.ProcessEnv} options.processEnv
 * @param {Record<string, string>} options.dotEnvValues
 * @param {string} [options.homeDir]
 * @param {string} [options.tempBaseDir]
 * @param {typeof fs} [options.fsModule]
 * @returns {{ apiKeyPath: string, apiKeyId: string, apiIssuer: string, tempDir: string | null }}
 */
function resolveNotarizeCredentials({
  processEnv,
  dotEnvValues,
  homeDir = os.homedir(),
  tempBaseDir = os.tmpdir(),
  fsModule = fs
}) {
  const apiKeyId = readConfigValue('APPLE_API_KEY_ID', processEnv, dotEnvValues);
  const apiIssuer = readConfigValue('APPLE_API_ISSUER', processEnv, dotEnvValues);
  const configuredKeyPath = readConfigValue('APPLE_API_KEY_PATH', processEnv, dotEnvValues);
  const rawApiKey = readConfigValue('APPLE_API_KEY', processEnv, dotEnvValues);

  const missing = [];
  if (!configuredKeyPath && !rawApiKey) {
    missing.push('APPLE_API_KEY_PATH (or APPLE_API_KEY)');
  }
  if (!apiKeyId) {
    missing.push('APPLE_API_KEY_ID');
  }
  if (!apiIssuer) {
    missing.push('APPLE_API_ISSUER');
  }

  if (missing.length > 0) {
    throw new Error(
      `Missing required Apple notarization settings in .env or environment: ${missing.join(', ')}.`
    );
  }

  if (configuredKeyPath) {
    const resolvedPath = path.resolve(expandHomePath(configuredKeyPath, homeDir));
    if (!fsModule.existsSync(resolvedPath)) {
      throw new Error(`APPLE_API_KEY_PATH does not exist: ${resolvedPath}`);
    }
    return {
      apiKeyPath: resolvedPath,
      apiKeyId,
      apiIssuer,
      tempDir: null
    };
  }

  const decodedKey = decodeApiKeyContent(rawApiKey);
  const tempDir = fsModule.mkdtempSync(path.join(tempBaseDir, 'actionsight-notarize-'));
  const tempKeyPath = path.join(tempDir, 'AuthKey.p8');
  fsModule.writeFileSync(tempKeyPath, decodedKey, { encoding: 'utf-8', mode: 0o600 });

  return {
    apiKeyPath: tempKeyPath,
    apiKeyId,
    apiIssuer,
    tempDir
  };
}

/**
 * Run a child process, streaming output to the terminal and rejecting on non-zero exit.
 * @param {string} command
 * @param {string[]} args
 * @param {object} [options]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {string} [options.cwd]
 * @param {boolean} [options.captureOutput]
 * @returns {Promise<string>}
 */
function runCommand(command, args, options = {}) {
  const { env = process.env, cwd = process.cwd(), captureOutput = false } = options;

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: captureOutput ? ['ignore', 'pipe', 'pipe'] : 'inherit'
    });

    let stdout = '';
    let stderr = '';

    if (captureOutput) {
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
    }

    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (signal) {
        reject(new Error(`Command "${command}" terminated by signal ${signal}`));
        return;
      }
      if (code !== 0) {
        const details = captureOutput && stderr.trim() ? `\n${stderr.trim()}` : '';
        reject(new Error(`Command "${command} ${args.join(' ')}" exited with code ${code}.${details}`));
        return;
      }
      resolve(stdout);
    });
  });
}

/**
 * Resolve the Developer ID Application signing identity from config or the local macOS Keychain.
 * @param {NodeJS.ProcessEnv} processEnv
 * @param {Record<string, string>} dotEnvValues
 * @returns {Promise<string>}
 */
async function resolveSigningIdentity(processEnv, dotEnvValues) {
  const configuredIdentity = readConfigValue('APPLE_SIGNING_IDENTITY', processEnv, dotEnvValues);
  if (configuredIdentity) {
    return configuredIdentity;
  }

  const output = await runCommand(
    'security',
    ['find-identity', '-v', '-p', 'codesigning'],
    { captureOutput: true }
  );
  const detectedIdentity = extractDeveloperIdIdentity(output);
  if (!detectedIdentity) {
    throw new Error(
      'No valid "Developer ID Application" certificate found in your macOS Keychain. '
      + 'Check Keychain Access (including the Apple Developer ID - G2 intermediate certificate) '
      + 'or set APPLE_SIGNING_IDENTITY in .env.'
    );
  }
  return detectedIdentity;
}

/**
 * Recursively find files or directories matching a suffix up to a maximum depth.
 * @param {string} rootDir
 * @param {string} suffix
 * @param {object} [options]
 * @param {'file' | 'dir'} [options.kind]
 * @param {number} [options.maxDepth]
 * @param {typeof fs} [options.fsModule]
 * @returns {string[]}
 */
function findEntriesBySuffix(rootDir, suffix, options = {}) {
  const { kind = 'file', maxDepth = Infinity, fsModule = fs } = options;
  if (!fsModule.existsSync(rootDir)) {
    return [];
  }

  const results = [];

  /**
   * Traverse subdirectories up to maxDepth.
   * @param {string} currentDir
   * @param {number} depth
   * @returns {void}
   */
  function walk(currentDir, depth) {
    if (depth > maxDepth) {
      return;
    }

    const entries = fsModule.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (kind === 'dir' && entry.isDirectory() && entry.name.endsWith(suffix)) {
        results.push(fullPath);
        continue;
      }
      if (kind === 'file' && entry.isFile() && entry.name.endsWith(suffix)) {
        results.push(fullPath);
        continue;
      }
      if (entry.isDirectory()) {
        walk(fullPath, depth + 1);
      }
    }
  }

  walk(rootDir, 1);
  return results.sort();
}

/**
 * Verify code signature, Gatekeeper assessment, and stapled notarization ticket on the built .app.
 * @param {string} appPath
 * @returns {Promise<void>}
 */
async function verifySignedApp(appPath) {
  console.log(`[mac-release] Verifying app bundle: ${appPath}`);
  await runCommand('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath]);
  await runCommand('spctl', ['--assess', '--type', 'execute', '--verbose=4', appPath]);
  await runCommand('xcrun', ['stapler', 'validate', appPath]);
}

/**
 * Sign, notarize, staple, and validate a generated .dmg installer.
 * @param {object} options
 * @param {string} options.dmgPath
 * @param {string} options.signingIdentity
 * @param {string} options.apiKeyPath
 * @param {string} options.apiKeyId
 * @param {string} options.apiIssuer
 * @returns {Promise<void>}
 */
async function signAndNotarizeDmg({
  dmgPath,
  signingIdentity,
  apiKeyPath,
  apiKeyId,
  apiIssuer
}) {
  console.log(`[mac-release] Signing DMG: ${dmgPath}`);
  await runCommand('codesign', [
    '--force',
    '--sign',
    signingIdentity,
    '--timestamp',
    dmgPath
  ]);

  console.log(`[mac-release] Notarizing DMG with Apple: ${dmgPath}`);
  await runCommand('xcrun', [
    'notarytool',
    'submit',
    dmgPath,
    '--key',
    apiKeyPath,
    '--key-id',
    apiKeyId,
    '--issuer',
    apiIssuer,
    '--wait'
  ]);

  console.log(`[mac-release] Stapling and validating DMG: ${dmgPath}`);
  await runCommand('xcrun', ['stapler', 'staple', dmgPath]);
  await runCommand('xcrun', ['stapler', 'validate', dmgPath]);
}

/**
 * Execute the full local signed and notarized macOS release build.
 * @returns {Promise<void>}
 */
async function main() {
  if (process.platform !== 'darwin') {
    throw new Error('The macOS release installer can only be built on macOS.');
  }

  const projectRoot = process.cwd();
  const dotEnvValues = loadDotEnvFile(path.join(projectRoot, ENV_FILE_NAME));
  const signingIdentity = await resolveSigningIdentity(process.env, dotEnvValues);
  const credentials = resolveNotarizeCredentials({
    processEnv: process.env,
    dotEnvValues
  });

  try {
    console.log(`[mac-release] Using signing identity: ${signingIdentity}`);

    const outMakeDir = path.join(projectRoot, 'out', 'make');
    if (fs.existsSync(outMakeDir)) {
      fs.rmSync(outMakeDir, { recursive: true, force: true });
    }

    const buildEnv = {
      ...process.env,
      APPLE_SIGNING_IDENTITY: signingIdentity,
      APPLE_API_KEY_PATH: credentials.apiKeyPath,
      APPLE_API_KEY_ID: credentials.apiKeyId,
      APPLE_API_ISSUER: credentials.apiIssuer
    };

    await runCommand('npm', ['run', 'make'], { cwd: projectRoot, env: buildEnv });

    const outDir = path.join(projectRoot, 'out');
    const appBundles = findEntriesBySuffix(outDir, '.app', { kind: 'dir', maxDepth: 2 });
    if (appBundles.length === 0) {
      throw new Error('Built .app bundle not found under out/.');
    }

    for (const appPath of appBundles) {
      await verifySignedApp(appPath);
    }

    const dmgFiles = findEntriesBySuffix(outMakeDir, '.dmg', { kind: 'file' });
    if (dmgFiles.length === 0) {
      throw new Error('No .dmg installer found under out/make/.');
    }

    for (const dmgPath of dmgFiles) {
      await signAndNotarizeDmg({
        dmgPath,
        signingIdentity,
        apiKeyPath: credentials.apiKeyPath,
        apiKeyId: credentials.apiKeyId,
        apiIssuer: credentials.apiIssuer
      });
    }

    console.log('\n[mac-release] Ready for publication:');
    for (const dmgPath of dmgFiles) {
      console.log(`  ${dmgPath}`);
    }
  } finally {
    if (credentials.tempDir) {
      fs.rmSync(credentials.tempDir, { recursive: true, force: true });
    }
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`[mac-release] ${error?.message || error}`);
    process.exitCode = 1;
  });
}

module.exports = {
  parseDotEnv,
  loadDotEnvFile,
  readConfigValue,
  expandHomePath,
  extractDeveloperIdIdentity,
  decodeApiKeyContent,
  resolveNotarizeCredentials,
  findEntriesBySuffix
};
