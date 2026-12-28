import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import {
  APP_UPDATE_CHECK_TTL_MS,
  APP_UPDATE_SETTINGS_KEYS,
  createAppUpdateManager,
  evaluateAutoUpdateCapability,
  parseGitHubReleasePayload,
  type AppUpdateAutoUpdaterAdapter,
  type AppUpdateFeedConfig,
  type AppUpdateSettingsStoreAdapter
} from '../app-update-manager';
import {
  compareSemver,
  isNewerVersion,
  parseSemver
} from '../../src/shared/app-updates';

/**
 * Create an in-memory settings store for AppUpdateManager tests.
 * @returns In-memory settings adapter with backing map.
 */
function createMemorySettingsStore(): AppUpdateSettingsStoreAdapter & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getSetting(key: string): string | null {
      return data.has(key) ? data.get(key)! : null;
    },
    setSetting(key: string, value: string): void {
      data.set(key, value);
    }
  };
}

/**
 * Create a controllable fake autoUpdater adapter for unit tests.
 * @returns Fake updater adapter and call recorders.
 */
function createFakeAutoUpdater() {
  const emitter = new EventEmitter();
  const feedCalls: AppUpdateFeedConfig[] = [];
  let checkCalls = 0;
  let quitAndInstallCalls = 0;

  const adapter: AppUpdateAutoUpdaterAdapter = {
    setFeedURL(options: AppUpdateFeedConfig): void {
      feedCalls.push(options);
    },
    checkForUpdates(): void {
      checkCalls += 1;
    },
    quitAndInstall(): void {
      quitAndInstallCalls += 1;
    },
    on(event: string, listener: ((error: Error) => void) | (() => void)): void {
      emitter.on(event, listener);
    },
    removeListener(event: string, listener: ((error: Error) => void) | (() => void)): void {
      emitter.removeListener(event, listener);
    }
  };

  return {
    adapter,
    emitter,
    feedCalls,
    getCheckCalls: () => checkCalls,
    getQuitAndInstallCalls: () => quitAndInstallCalls
  };
}

/**
 * Build a minimal valid GitHub release JSON response.
 * @param tag - Release tag name.
 * @param assets - Asset filenames attached to the release.
 * @returns GitHub release API payload.
 */
function makeReleasePayload(tag: string, assets: string[]) {
  return {
    tag_name: tag,
    draft: false,
    prerelease: false,
    name: `ActionSight ${tag}`,
    body: `Release notes for ${tag}`,
    html_url: `https://github.com/vkupershtein/action-sight/releases/tag/${tag}`,
    published_at: '2026-12-28T12:00:00Z',
    assets: assets.map((name) => ({ name }))
  };
}

test('semver parsing and comparison handle v-prefix, multi-digit numbers, prereleases, and invalid input', () => {
  assert.deepEqual(parseSemver('v1.3.18'), { major: 1, minor: 3, patch: 18, prerelease: [] });
  assert.equal(parseSemver('not-a-version'), null);
  assert.equal(compareSemver('v1.3.18', '1.3.17'), 1);
  assert.equal(compareSemver('1.3.10', '1.3.9'), 1);
  assert.equal(compareSemver('1.3.18-beta.1', '1.3.18'), -1);
  assert.equal(compareSemver('1.3.18-beta.2', '1.3.18-beta.10'), -1);
  assert.equal(isNewerVersion('v1.3.18', '1.3.17'), true);
  assert.equal(isNewerVersion('v1.3.17', '1.3.17'), false);
  assert.equal(isNewerVersion('invalid', '1.3.17'), false);
});

test('checkForUpdates never calls autoUpdater.checkForUpdates without user consent', async () => {
  const updater = createFakeAutoUpdater();
  const prompted: Array<{ version: string | null; manual: boolean }> = [];

  const manager = createAppUpdateManager({
    currentVersion: '1.3.17',
    platform: 'win32',
    arch: 'x64',
    isPackaged: true,
    execPath: 'C:\\Users\\Test\\AppData\\Local\\ActionSight\\app-1.3.17\\ActionSight.exe',
    autoUpdater: updater.adapter,
    fileExists: (filePath) => filePath.toLowerCase().endsWith('update.exe'),
    fetchFn: async () => new Response(
      JSON.stringify(makeReleasePayload('v1.3.18', ['RELEASES', 'ActionSight-1.3.18-full.nupkg'])),
      { status: 200 }
    ),
    onUpdateAvailablePrompt: (state, context) => {
      prompted.push({ version: state.latestVersion, manual: context.manual });
    }
  });

  const state = await manager.checkForUpdates({ manual: false });
  assert.equal(state.phase, 'available');
  assert.equal(state.latestVersion, '1.3.18');
  assert.equal(state.canAutoUpdate, true);
  assert.equal(updater.getCheckCalls(), 0);
  assert.equal(updater.feedCalls.length, 0);
  assert.deepEqual(prompted, [{ version: '1.3.18', manual: false }]);
});

test('evaluateAutoUpdateCapability validates Windows Update.exe and release assets', () => {
  const release = parseGitHubReleasePayload(
    makeReleasePayload('v1.3.18', ['RELEASES', 'ActionSight-1.3.18-full.nupkg'])
  );

  const eligible = evaluateAutoUpdateCapability({
    platform: 'win32',
    arch: 'x64',
    isPackaged: true,
    execPath: 'C:\\Apps\\ActionSight\\app-1.3.17\\ActionSight.exe',
    release,
    fileExists: () => true,
    releasesOwner: 'vkupershtein',
    releasesRepo: 'action-sight',
    hasAutoUpdater: true
  });
  assert.equal(eligible.canAutoUpdate, true);
  assert.equal(
    eligible.feedConfig?.url,
    'https://github.com/vkupershtein/action-sight/releases/download/v1.3.18'
  );

  const missingUpdateExe = evaluateAutoUpdateCapability({
    platform: 'win32',
    arch: 'x64',
    isPackaged: true,
    execPath: 'C:\\Apps\\ActionSight\\app-1.3.17\\ActionSight.exe',
    release,
    fileExists: () => false,
    releasesOwner: 'vkupershtein',
    releasesRepo: 'action-sight',
    hasAutoUpdater: true
  });
  assert.equal(missingUpdateExe.canAutoUpdate, false);
  assert.match(missingUpdateExe.disabledReason || '', /Update\.exe/);

  const missingAssets = evaluateAutoUpdateCapability({
    platform: 'win32',
    arch: 'x64',
    isPackaged: true,
    execPath: 'C:\\Apps\\ActionSight\\app-1.3.17\\ActionSight.exe',
    release: parseGitHubReleasePayload(makeReleasePayload('v1.3.18', ['ActionSight-1.3.18.Setup.exe'])),
    fileExists: () => true,
    releasesOwner: 'vkupershtein',
    releasesRepo: 'action-sight',
    hasAutoUpdater: true
  });
  assert.equal(missingAssets.canAutoUpdate, false);
  assert.match(missingAssets.disabledReason || '', /Windows auto-update files/);
});

test('evaluateAutoUpdateCapability validates macOS app location and manifest assets', () => {
  const release = parseGitHubReleasePayload(
    makeReleasePayload('v1.3.18', [
      'releases-darwin-arm64.json',
      'ActionSight-darwin-arm64-1.3.18.zip'
    ])
  );

  const eligible = evaluateAutoUpdateCapability({
    platform: 'darwin',
    arch: 'arm64',
    isPackaged: true,
    execPath: '/Applications/ActionSight.app/Contents/MacOS/ActionSight',
    release,
    fileExists: () => true,
    releasesOwner: 'vkupershtein',
    releasesRepo: 'action-sight',
    hasAutoUpdater: true
  });
  assert.equal(eligible.canAutoUpdate, true);
  assert.deepEqual(eligible.feedConfig, {
    url: 'https://github.com/vkupershtein/action-sight/releases/download/v1.3.18/releases-darwin-arm64.json',
    serverType: 'json'
  });

  const fromDmg = evaluateAutoUpdateCapability({
    platform: 'darwin',
    arch: 'arm64',
    isPackaged: true,
    execPath: '/Volumes/ActionSight/ActionSight.app/Contents/MacOS/ActionSight',
    release,
    fileExists: () => true,
    releasesOwner: 'vkupershtein',
    releasesRepo: 'action-sight',
    hasAutoUpdater: true
  });
  assert.equal(fromDmg.canAutoUpdate, false);
  assert.match(fromDmg.disabledReason || '', /Applications folder/);

  const translocated = evaluateAutoUpdateCapability({
    platform: 'darwin',
    arch: 'arm64',
    isPackaged: true,
    execPath: '/private/var/folders/abc/AppTranslocation/XYZ/d/ActionSight.app/Contents/MacOS/ActionSight',
    release,
    fileExists: () => true,
    releasesOwner: 'vkupershtein',
    releasesRepo: 'action-sight',
    hasAutoUpdater: true
  });
  assert.equal(translocated.canAutoUpdate, false);
  assert.match(translocated.disabledReason || '', /Applications folder/);
});

test('downloadUpdate and installDownloadedUpdate follow consent-gated lifecycle', async () => {
  const updater = createFakeAutoUpdater();
  const calls: string[] = [];
  let downloadedVersion: string | null = null;

  const manager = createAppUpdateManager({
    currentVersion: '1.3.17',
    platform: 'darwin',
    arch: 'arm64',
    isPackaged: true,
    execPath: '/Applications/ActionSight.app/Contents/MacOS/ActionSight',
    autoUpdater: updater.adapter,
    fetchFn: async () => new Response(
      JSON.stringify(makeReleasePayload('v1.3.18', [
        'releases-darwin-arm64.json',
        'ActionSight-darwin-arm64-1.3.18.zip'
      ])),
      { status: 200 }
    ),
    onUpdateDownloaded: (state) => {
      downloadedVersion = state.latestVersion;
      calls.push('downloaded');
    },
    onBeforeQuitAndInstall: async () => {
      calls.push('flush-before-install');
    }
  });

  await manager.checkForUpdates({ manual: false });
  const downloadResult = await manager.downloadUpdate();
  assert.equal(downloadResult.success, true);
  assert.equal(downloadResult.state.phase, 'downloading');
  assert.equal(updater.getCheckCalls(), 1);
  assert.equal(updater.feedCalls.length, 1);

  updater.emitter.emit('update-downloaded');
  assert.equal(manager.getState().phase, 'downloaded');
  assert.equal(downloadedVersion, '1.3.18');

  const installResult = await manager.installDownloadedUpdate();
  assert.equal(installResult.success, true);
  assert.deepEqual(calls, ['downloaded', 'flush-before-install']);
  assert.equal(updater.getQuitAndInstallCalls(), 1);
});

test('download error preserves latestVersion and releaseUrl for retry or manual download', async () => {
  const updater = createFakeAutoUpdater();
  const manager = createAppUpdateManager({
    currentVersion: '1.3.17',
    platform: 'win32',
    arch: 'x64',
    isPackaged: true,
    execPath: 'C:\\Apps\\ActionSight\\app-1.3.17\\ActionSight.exe',
    autoUpdater: updater.adapter,
    fileExists: () => true,
    fetchFn: async () => new Response(
      JSON.stringify(makeReleasePayload('v1.3.18', ['RELEASES', 'ActionSight-1.3.18-full.nupkg'])),
      { status: 200 }
    )
  });

  manager.start();
  try {
    await manager.checkForUpdates({ manual: false });
    await manager.downloadUpdate();
    updater.emitter.emit('error', new Error('Network dropped'));

    const state = manager.getState();
    assert.equal(state.phase, 'error');
    assert.equal(state.latestVersion, '1.3.18');
    assert.equal(state.releaseUrl, 'https://github.com/vkupershtein/action-sight/releases/tag/v1.3.18');
    assert.equal(state.error, 'Network dropped');

    const retry = await manager.downloadUpdate();
    assert.equal(retry.success, true);
    assert.equal(retry.state.phase, 'downloading');
  } finally {
    manager.stop();
  }
});

test('background checks enforce TTL, respect skipVersion, and queue hidden-window prompts', async () => {
  let nowMs = 1_700_000_000_000;
  let fetchCount = 0;
  let windowVisible = false;
  const settingsStore = createMemorySettingsStore();
  const prompts: string[] = [];

  const manager = createAppUpdateManager({
    currentVersion: '1.3.17',
    platform: 'win32',
    arch: 'x64',
    isPackaged: true,
    execPath: 'C:\\Apps\\ActionSight\\app-1.3.17\\ActionSight.exe',
    autoUpdater: createFakeAutoUpdater().adapter,
    settingsStore,
    fileExists: () => true,
    now: () => nowMs,
    isMainWindowVisible: () => windowVisible,
    fetchFn: async () => {
      fetchCount += 1;
      return new Response(
        JSON.stringify(makeReleasePayload('v1.3.18', ['RELEASES', 'ActionSight-1.3.18-full.nupkg'])),
        { status: 200 }
      );
    },
    onUpdateAvailablePrompt: (state) => {
      prompts.push(state.latestVersion || '');
    }
  });

  await manager.checkForUpdates({ manual: false });
  assert.equal(fetchCount, 1);
  assert.deepEqual(prompts, ['1.3.18']);

  nowMs += APP_UPDATE_CHECK_TTL_MS - 1_000;
  await manager.checkForUpdates({ manual: false });
  assert.equal(fetchCount, 1);

  nowMs += 2_000;
  await manager.checkForUpdates({ manual: false });
  assert.equal(fetchCount, 2);
  assert.deepEqual(prompts, ['1.3.18']);

  windowVisible = true;
  manager.flushPendingPrompt();
  assert.deepEqual(prompts, ['1.3.18', '1.3.18']);

  manager.flushPendingPrompt();
  assert.deepEqual(prompts, ['1.3.18', '1.3.18']);

  manager.skipVersion('1.3.18');
  assert.equal(settingsStore.getSetting(APP_UPDATE_SETTINGS_KEYS.SKIPPED_VERSION), '1.3.18');

  await manager.checkForUpdates({ manual: true });
  assert.deepEqual(prompts, ['1.3.18', '1.3.18', '1.3.18']);
});
