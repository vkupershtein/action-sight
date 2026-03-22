const fs = require('fs');
const path = require('path');

/**
 * Read and parse JSON from a local file path.
 * @param {string} filePath - Absolute path to JSON file.
 * @returns {object}
 */
function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

/**
 * Read file text from disk.
 * @param {string} filePath - Absolute file path.
 * @returns {string}
 */
function readText(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

/**
 * Assert a condition and terminate with an error when false.
 * @param {boolean} condition - Condition to assert.
 * @param {string} message - Failure message.
 * @returns {void}
 */
function assertOrExit(condition, message) {
  if (condition) return;
  console.error(`[verify-sqlite-fts-build] ${message}`);
  process.exit(1);
}

/**
 * Verify better-sqlite3 dependency pinning and lockfile resolution.
 * @param {string} rootDir - Project root path.
 * @returns {string}
 */
function verifyDependencyVersion(rootDir) {
  const packageJson = readJson(path.join(rootDir, 'package.json'));
  const lockJson = readJson(path.join(rootDir, 'package-lock.json'));

  const declaredVersion = String(packageJson?.dependencies?.['better-sqlite3'] || '').trim();
  assertOrExit(Boolean(declaredVersion), 'Missing better-sqlite3 dependency in package.json');
  assertOrExit(!/[\^~><*=]/.test(declaredVersion), `better-sqlite3 must be pinned to an exact version. Found: ${declaredVersion}`);

  const resolvedVersion = String(lockJson?.packages?.['node_modules/better-sqlite3']?.version || '').trim();
  assertOrExit(Boolean(resolvedVersion), 'Missing node_modules/better-sqlite3 entry in package-lock.json');
  assertOrExit(resolvedVersion === declaredVersion, `package.json (${declaredVersion}) and lockfile (${resolvedVersion}) versions must match`);

  return declaredVersion;
}

/**
 * Verify SQLite compile defines include FTS5 support.
 * @param {string} rootDir - Project root path.
 * @returns {void}
 */
function verifyFtsFlag(rootDir) {
  const definesPath = path.join(rootDir, 'node_modules', 'better-sqlite3', 'deps', 'defines.gypi');
  assertOrExit(fs.existsSync(definesPath), 'Missing better-sqlite3 compile defines file: node_modules/better-sqlite3/deps/defines.gypi');

  const content = readText(definesPath);
  assertOrExit(content.includes("'SQLITE_ENABLE_FTS5'"), 'SQLITE_ENABLE_FTS5 is not enabled in better-sqlite3 compile defines');
}

/**
 * Execute all build-time SQLite checks.
 * @returns {void}
 */
function main() {
  const rootDir = path.resolve(__dirname, '..');
  const pinnedVersion = verifyDependencyVersion(rootDir);
  verifyFtsFlag(rootDir);
  console.log(`[verify-sqlite-fts-build] OK: better-sqlite3=${pinnedVersion}, SQLITE_ENABLE_FTS5 enabled`);
}

main();
