const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MIN_SUPPORTED_MAJOR = 18;
const MAX_SUPPORTED_MAJOR = 22;
const PREFERRED_MAJOR = 22;

/**
 * Parse the major version number from a Node version string.
 * @param {string} versionString
 * @returns {number | null}
 */
function parseNodeMajor(versionString) {
  const match = /^v?(\d+)/.exec(String(versionString || '').trim());
  if (!match) {
    return null;
  }
  const major = Number.parseInt(match[1], 10);
  return Number.isFinite(major) ? major : null;
}

/**
 * Check whether a Node version is within the supported range for Electron Forge.
 * @param {string} versionString
 * @returns {boolean}
 */
function isSupportedNodeVersion(versionString) {
  const major = parseNodeMajor(versionString);
  if (major === null) {
    return false;
  }
  return major >= MIN_SUPPORTED_MAJOR && major <= MAX_SUPPORTED_MAJOR;
}

/**
 * Parse a semver directory name into numeric [major, minor, patch] parts.
 * @param {string} versionString
 * @returns {[number, number, number]}
 */
function parseSemverParts(versionString) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(versionString || '').trim());
  if (!match) {
    return [0, 0, 0];
  }
  return [
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10),
    Number.parseInt(match[3], 10)
  ];
}

/**
 * Compare two semver version strings in descending order.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareSemverDesc(a, b) {
  const partsA = parseSemverParts(a);
  const partsB = parseSemverParts(b);
  for (let i = 0; i < 3; i += 1) {
    if (partsA[i] !== partsB[i]) {
      return partsB[i] - partsA[i];
    }
  }
  return 0;
}

/**
 * Find the highest Node 22 executable inside an nvm-style versions directory.
 * @param {string} baseDir
 * @param {string} platform
 * @param {typeof fs} fsModule
 * @returns {string | null}
 */
function findNodeInDir(baseDir, platform, fsModule = fs) {
  if (!baseDir || !fsModule.existsSync(baseDir)) {
    return null;
  }
  let entries;
  try {
    entries = fsModule.readdirSync(baseDir, { withFileTypes: true });
  } catch {
    return null;
  }
  const candidates = entries
    .filter((entry) => entry.isDirectory() && new RegExp(`^v?${PREFERRED_MAJOR}\\.`).test(entry.name))
    .map((entry) => entry.name)
    .sort(compareSemverDesc);

  const relativeBin = platform === 'win32' ? 'node.exe' : path.join('bin', 'node');
  for (const dirName of candidates) {
    const candidatePath = path.join(baseDir, dirName, relativeBin);
    if (fsModule.existsSync(candidatePath)) {
      return candidatePath;
    }
  }
  return null;
}

/**
 * Locate an installed Node 22 executable on the current machine.
 * @param {object} [options]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {string} [options.platform]
 * @param {string} [options.homeDir]
 * @param {typeof fs} [options.fsModule]
 * @returns {string | null}
 */
function findNode22Executable(options = {}) {
  const {
    env = process.env,
    platform = process.platform,
    homeDir = os.homedir(),
    fsModule = fs
  } = options;

  const overridePath = env.ACTIONSIGHT_NODE22_PATH;
  if (overridePath && fsModule.existsSync(overridePath)) {
    return overridePath;
  }

  const versionDirs = [];
  if (platform === 'win32') {
    if (env.NVM_HOME) {
      versionDirs.push(env.NVM_HOME);
    }
    if (env.LOCALAPPDATA) {
      versionDirs.push(path.join(env.LOCALAPPDATA, 'nvm'));
    }
    if (env.APPDATA) {
      versionDirs.push(path.join(env.APPDATA, 'nvm'));
    }
    versionDirs.push('C:\\nvm4w');
  } else {
    const nvmDir = env.NVM_DIR || path.join(homeDir, '.nvm');
    versionDirs.push(path.join(nvmDir, 'versions', 'node'));
  }

  for (const dir of versionDirs) {
    const found = findNodeInDir(dir, platform, fsModule);
    if (found) {
      return found;
    }
  }

  if (platform !== 'win32') {
    const posixFallbacks = [
      '/opt/homebrew/opt/node@22/bin/node',
      '/usr/local/opt/node@22/bin/node'
    ];
    for (const candidate of posixFallbacks) {
      if (fsModule.existsSync(candidate)) {
        return candidate;
      }
    }
  }

  return null;
}

/**
 * Build an environment object with the selected Node executable directory prepended to PATH.
 * @param {NodeJS.ProcessEnv} baseEnv
 * @param {string} nodeExecutable
 * @param {string} [platform]
 * @returns {NodeJS.ProcessEnv}
 */
function buildForgeEnv(baseEnv, nodeExecutable, platform = process.platform) {
  const nextEnv = { ...baseEnv };
  const pathKeys = Object.keys(nextEnv).filter((key) => key.toLowerCase() === 'path');
  const primaryPathKey = pathKeys[0] || (platform === 'win32' ? 'Path' : 'PATH');
  const existingPath = pathKeys
    .map((key) => nextEnv[key])
    .filter(Boolean)
    .join(path.delimiter);

  for (const key of pathKeys) {
    delete nextEnv[key];
  }

  const nodeDir = path.dirname(nodeExecutable);
  nextEnv[primaryPathKey] = [nodeDir, existingPath].filter(Boolean).join(path.delimiter);

  if (Object.prototype.hasOwnProperty.call(nextEnv, 'npm_node_execpath')) {
    nextEnv.npm_node_execpath = nodeExecutable;
  }

  return nextEnv;
}

/**
 * Resolve which Node executable should run Electron Forge.
 * @param {object} [options]
 * @param {string} [options.currentVersion]
 * @param {string} [options.currentExecPath]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {string} [options.platform]
 * @param {string} [options.homeDir]
 * @param {typeof fs} [options.fsModule]
 * @returns {{ nodeExecutable: string, switched: boolean }}
 */
function resolveNodeForForge(options = {}) {
  const {
    currentVersion = process.version,
    currentExecPath = process.execPath,
    env = process.env,
    platform = process.platform,
    homeDir = os.homedir(),
    fsModule = fs
  } = options;

  if (isSupportedNodeVersion(currentVersion)) {
    return { nodeExecutable: currentExecPath, switched: false };
  }

  const node22 = findNode22Executable({ env, platform, homeDir, fsModule });
  if (node22) {
    return { nodeExecutable: node22, switched: true };
  }

  throw new Error(
    `Node ${currentVersion} is unsupported for Electron Forge (extract-zip hangs on Node 24+). ` +
    'Install or switch to Node 22 LTS (for example: nvm use 22.12.0) and retry.'
  );
}

/**
 * Run Electron Forge CLI with a supported Node runtime.
 * @param {string[]} args
 * @returns {Promise<number>}
 */
function runForge(args) {
  const forgeCliPath = require.resolve('@electron-forge/cli/dist/electron-forge.js');
  const { nodeExecutable, switched } = resolveNodeForForge({
    currentVersion: process.version,
    currentExecPath: process.execPath,
    env: process.env,
    platform: process.platform,
    homeDir: os.homedir(),
    fsModule: fs
  });

  if (switched) {
    console.log(`[forge] Node ${process.version} is unsupported for Electron Forge; running with ${nodeExecutable}`);
  }

  const spawnEnv = switched
    ? buildForgeEnv(process.env, nodeExecutable, process.platform)
    : process.env;

  return new Promise((resolve, reject) => {
    const child = spawn(nodeExecutable, [forgeCliPath, ...args], {
      stdio: 'inherit',
      env: spawnEnv
    });

    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (signal) {
        reject(new Error(`Electron Forge exited via signal ${signal}`));
        return;
      }
      resolve(code ?? 1);
    });
  });
}

/**
 * Entrypoint for CLI execution.
 * @returns {Promise<void>}
 */
async function main() {
  try {
    const code = await runForge(process.argv.slice(2));
    process.exitCode = code;
  } catch (error) {
    console.error(error?.message || error);
    process.exitCode = 1;
  }
}

if (require.main === module) {
  void main();
}

module.exports = {
  MIN_SUPPORTED_MAJOR,
  MAX_SUPPORTED_MAJOR,
  PREFERRED_MAJOR,
  parseNodeMajor,
  isSupportedNodeVersion,
  compareSemverDesc,
  findNodeInDir,
  findNode22Executable,
  buildForgeEnv,
  resolveNodeForForge,
  runForge
};
