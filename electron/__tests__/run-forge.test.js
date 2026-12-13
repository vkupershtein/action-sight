const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const {
  parseNodeMajor,
  isSupportedNodeVersion,
  compareSemverDesc,
  findNode22Executable,
  buildForgeEnv,
  resolveNodeForForge
} = require('../../scripts/run-forge');

/**
 * Create a minimal in-memory filesystem mock for directory and file existence checks.
 * @param {Record<string, string[]>} dirEntries
 * @param {string[]} existingFiles
 * @returns {{ existsSync: (target: string) => boolean, readdirSync: (target: string) => Array<{ name: string, isDirectory: () => boolean }> }}
 */
function createMockFs(dirEntries, existingFiles) {
  const fileSet = new Set(existingFiles.map((item) => path.normalize(item)));
  const dirMap = new Map(
    Object.entries(dirEntries).map(([dir, names]) => [path.normalize(dir), names])
  );

  return {
    existsSync(target) {
      const normalized = path.normalize(target);
      return fileSet.has(normalized) || dirMap.has(normalized);
    },
    readdirSync(target) {
      const normalized = path.normalize(target);
      const names = dirMap.get(normalized);
      if (!names) {
        throw new Error(`ENOENT: ${target}`);
      }
      return names.map((name) => ({
        name,
        isDirectory: () => true
      }));
    }
  };
}

test('parseNodeMajor and isSupportedNodeVersion validate supported LTS range', () => {
  assert.equal(parseNodeMajor('v22.12.0'), 22);
  assert.equal(parseNodeMajor('26.13.1'), 26);
  assert.equal(parseNodeMajor('invalid'), null);

  assert.equal(isSupportedNodeVersion('v18.20.0'), true);
  assert.equal(isSupportedNodeVersion('v20.18.0'), true);
  assert.equal(isSupportedNodeVersion('v22.12.0'), true);
  assert.equal(isSupportedNodeVersion('v16.20.0'), false);
  assert.equal(isSupportedNodeVersion('v24.0.0'), false);
  assert.equal(isSupportedNodeVersion('v26.13.1'), false);
});

test('compareSemverDesc sorts higher minor and patch versions first', () => {
  const sorted = ['v22.9.0', 'v22.12.0', 'v22.12.1'].sort(compareSemverDesc);
  assert.deepEqual(sorted, ['v22.12.1', 'v22.12.0', 'v22.9.0']);
});

test('findNode22Executable picks highest v22 installation on Windows and respects override', () => {
  const nvmHome = 'C:\\Users\\Test\\AppData\\Local\\nvm';
  const expectedExe = path.join(nvmHome, 'v22.12.0', 'node.exe');
  const olderExe = path.join(nvmHome, 'v22.9.0', 'node.exe');
  const fsMock = createMockFs(
    { [nvmHome]: ['v22.9.0', 'v22.12.0', 'v26.13.1'] },
    [olderExe, expectedExe]
  );

  const found = findNode22Executable({
    env: { NVM_HOME: nvmHome },
    platform: 'win32',
    homeDir: 'C:\\Users\\Test',
    fsModule: fsMock
  });
  assert.equal(found, expectedExe);

  const overrideExe = 'D:\\custom\\node22\\node.exe';
  const fsWithOverride = createMockFs({}, [overrideExe]);
  const foundOverride = findNode22Executable({
    env: { ACTIONSIGHT_NODE22_PATH: overrideExe, NVM_HOME: nvmHome },
    platform: 'win32',
    homeDir: 'C:\\Users\\Test',
    fsModule: fsWithOverride
  });
  assert.equal(foundOverride, overrideExe);
});

test('findNode22Executable picks highest v22 installation on macOS', () => {
  const nvmVersionsDir = '/Users/test/.nvm/versions/node';
  const expectedBin = path.join(nvmVersionsDir, 'v22.14.0', 'bin', 'node');
  const olderBin = path.join(nvmVersionsDir, 'v22.9.0', 'bin', 'node');
  const fsMock = createMockFs(
    { [nvmVersionsDir]: ['v22.9.0', 'v22.14.0', 'v26.0.0'] },
    [olderBin, expectedBin]
  );

  const found = findNode22Executable({
    env: { NVM_DIR: '/Users/test/.nvm' },
    platform: 'darwin',
    homeDir: '/Users/test',
    fsModule: fsMock
  });
  assert.equal(found, expectedBin);
});

test('buildForgeEnv preserves Windows Path key casing and updates npm_node_execpath', () => {
  const node22Exe = 'C:\\nvm\\v22.12.0\\node.exe';
  const nextEnv = buildForgeEnv(
    {
      Path: 'C:\\nvm4w\\nodejs;C:\\Windows\\System32',
      npm_node_execpath: 'C:\\nvm4w\\nodejs\\node.exe'
    },
    node22Exe,
    'win32'
  );

  assert.equal(nextEnv.PATH, undefined);
  assert.equal(nextEnv.Path, `C:\\nvm\\v22.12.0${path.delimiter}C:\\nvm4w\\nodejs;C:\\Windows\\System32`);
  assert.equal(nextEnv.npm_node_execpath, node22Exe);
});

test('resolveNodeForForge keeps supported Node, switches on Node 26, and throws when missing', () => {
  const keepCurrent = resolveNodeForForge({
    currentVersion: 'v22.12.0',
    currentExecPath: 'C:\\nvm\\v22.12.0\\node.exe',
    env: {},
    platform: 'win32',
    homeDir: 'C:\\Users\\Test',
    fsModule: createMockFs({}, [])
  });
  assert.deepEqual(keepCurrent, {
    nodeExecutable: 'C:\\nvm\\v22.12.0\\node.exe',
    switched: false
  });

  const nvmHome = 'C:\\nvm';
  const node22Exe = path.join(nvmHome, 'v22.12.0', 'node.exe');
  const switched = resolveNodeForForge({
    currentVersion: 'v26.13.1',
    currentExecPath: 'C:\\nvm4w\\nodejs\\node.exe',
    env: { NVM_HOME: nvmHome },
    platform: 'win32',
    homeDir: 'C:\\Users\\Test',
    fsModule: createMockFs({ [nvmHome]: ['v22.12.0'] }, [node22Exe])
  });
  assert.deepEqual(switched, {
    nodeExecutable: node22Exe,
    switched: true
  });

  assert.throws(
    () => resolveNodeForForge({
      currentVersion: 'v26.13.1',
      currentExecPath: 'C:\\nvm4w\\nodejs\\node.exe',
      env: {},
      platform: 'win32',
      homeDir: 'C:\\Users\\Test',
      fsModule: createMockFs({}, [])
    }),
    /Node v26\.13\.1 is unsupported for Electron Forge/
  );
});
