const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Return sorted absolute paths to all project test files across JS and compiled TS suites.
 * @returns {string[]}
 */
function getTestFiles() {
  const testDirs = [
    path.join(__dirname, '..', 'electron', '__tests__'),
    path.join(__dirname, '..', 'dist', 'electron', 'electron', '__tests__'),
    path.join(__dirname, '..', 'dist', 'renderer-tests', 'renderer', 'stores', '__tests__')
  ];
  const files = [];

  for (const testsDir of testDirs) {
    if (!fs.existsSync(testsDir)) {
      continue;
    }
    const entries = fs.readdirSync(testsDir)
      .filter((name) => name.endsWith('.test.js'))
      .sort()
      .map((name) => path.join(testsDir, name));
    files.push(...entries);
  }

  return files;
}

/**
 * Run the project test suite with the Electron runtime aligned to native module ABI.
 * @returns {Promise<number>}
 */
function run() {
  return new Promise((resolve, reject) => {
    const electronBinary = require('electron');
    const testFiles = getTestFiles();
    const child = spawn(
      electronBinary,
      ['--test', ...testFiles],
      {
        stdio: 'inherit',
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1'
        }
      }
    );

    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (signal) {
        reject(new Error(`Electron test runner exited via signal ${signal}`));
        return;
      }
      resolve(code ?? 1);
    });
  });
}

/**
 * Execute the Electron-backed test runner and mirror its exit status.
 * @returns {Promise<void>}
 */
async function main() {
  try {
    const code = await run();
    process.exitCode = code;
  } catch (error) {
    console.error(error?.message || error);
    process.exitCode = 1;
  }
}

void main();
