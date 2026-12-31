const { FusesPlugin } = require('@electron-forge/plugin-fuses');
const { FuseV1Options, FuseVersion } = require('@electron/fuses');
const path = require('path');
const fs = require('fs');

const sharedKeyResourcePath = path.join(process.cwd(), 'build', 'openrouter-shared-key.json');
const extraResources = [];

if (process.platform === 'win32') {
  extraResources.push(path.join(process.cwd(), 'assets', 'icon.ico'));
}

if (fs.existsSync(sharedKeyResourcePath)) {
  extraResources.push(sharedKeyResourcePath);
}

const globalSettingsConfigPath = path.join(process.cwd(), 'build', 'global-settings-config.json');
if (fs.existsSync(globalSettingsConfigPath)) {
  extraResources.push(globalSettingsConfigPath);
}

const supportConfigPath = path.join(process.cwd(), 'build', 'support-config.json');
if (fs.existsSync(supportConfigPath)) {
  extraResources.push(supportConfigPath);
}

const googleDriveOauthConfigPath = path.join(process.cwd(), 'build', 'google-drive-oauth-config.json');
if (fs.existsSync(googleDriveOauthConfigPath)) {
  extraResources.push(googleDriveOauthConfigPath);
}

let bundledFfmpegPath = null;
try {
  const resolvedFfmpeg = require('ffmpeg-static');
  if (typeof resolvedFfmpeg === 'string' && fs.existsSync(resolvedFfmpeg)) {
    bundledFfmpegPath = resolvedFfmpeg;
    extraResources.push(resolvedFfmpeg);
  }
} catch {
  bundledFfmpegPath = null;
}

const macEntitlementsPath = path.join(process.cwd(), 'entitlements.mac.plist');

/**
 * Determine whether macOS production Developer ID signing is enabled for this build.
 * @returns {boolean}
 */
function isMacProductionSigningEnabled() {
  return process.platform === 'darwin' && Boolean(
    process.env.APPLE_SIGNING_IDENTITY
    || process.env.APPLE_KEYCHAIN_PATH
    || process.env.APPLE_API_KEY_PATH
  );
}

/**
 * Build the Electron Packager osxSign configuration for macOS builds.
 * @returns {object}
 */
function buildMacOsxSignConfig() {
  if (!isMacProductionSigningEnabled()) {
    return {
      identity: '-'
    };
  }

  const config = {
    optionsForFile: () => ({
      entitlements: macEntitlementsPath,
      hardenedRuntime: true
    })
  };

  if (process.env.APPLE_SIGNING_IDENTITY) {
    config.identity = process.env.APPLE_SIGNING_IDENTITY;
  }

  if (process.env.APPLE_KEYCHAIN_PATH) {
    config.keychain = process.env.APPLE_KEYCHAIN_PATH;
  }

  return config;
}

/**
 * Build the Electron Packager osxNotarize configuration when App Store Connect API credentials are set.
 * @returns {object | undefined}
 */
function buildMacOsxNotarizeConfig() {
  if (
    process.platform !== 'darwin'
    || !process.env.APPLE_API_KEY_PATH
    || !process.env.APPLE_API_KEY_ID
    || !process.env.APPLE_API_ISSUER
  ) {
    return undefined;
  }

  return {
    appleApiKey: path.resolve(process.env.APPLE_API_KEY_PATH),
    appleApiKeyId: process.env.APPLE_API_KEY_ID,
    appleApiIssuer: process.env.APPLE_API_ISSUER
  };
}

const macProductionSigningEnabled = isMacProductionSigningEnabled();
const macOsxNotarizeConfig = buildMacOsxNotarizeConfig();

module.exports = {
  packagerConfig: {
    asar: true,
    appBundleId: 'com.vladimirkupershtein.actionsight',
    osxSign: buildMacOsxSignConfig(),
    ...(macOsxNotarizeConfig ? { osxNotarize: macOsxNotarizeConfig } : {}),
    extendInfo: {
      NSAppleEventsUsageDescription: 'ActionSight needs access to System Events to simulate Copy and Paste keystroke shortcuts in your active application.',
      NSMicrophoneUsageDescription: 'ActionSight needs access to your microphone to record voice input for transcription.'
    },
    icon: process.platform === 'win32'
      ? path.join(process.cwd(), 'assets', 'icon.ico')
      : path.join(process.cwd(), 'assets', 'icon.icns'),
    extraResource: extraResources,

    // When using `file:` dependencies (like our local native module), npm installs
    // them as symlinks on Windows. During packaging, electron-packager would try
    // to recreate those symlinks inside its temp staging directory and fail with
    // EPERM unless symlinks are permitted. Dereferencing avoids symlink creation
    // by copying the actual files instead.
    derefSymlinks: true,

    // Do not ship the native module's standalone test app.
    // electron-packager's ignore patterns are matched against paths starting with '/'.
    ignore: [
      /^\/win-automation-test-app($|\/)/,
      /^\/entitlements\.mac\.plist$/,
      /^\/\.env($|\.)/,
      /\.p(8|12)$/i,
      ...(bundledFfmpegPath ? [/^\/node_modules\/ffmpeg-static\/ffmpeg(\.exe)?$/i] : []),
    ],
  },
  rebuildConfig: {},
  makers: [
    process.platform === 'win32' && {
      name: '@electron-forge/maker-squirrel',
      config: {
        authors: 'Vladimir Kupershtein',
        description: 'A desktop application that allows you to apply pre-created prompt templates to selected text from any application and get responses from web chatbots',
        name: 'ActionSight',
        setupIcon: path.join(process.cwd(), 'assets', 'icon.ico')
      }
    },
    process.platform === 'darwin' && {
      name: '@electron-forge/maker-zip',
      platforms: ['darwin'],
    },
    process.platform === 'darwin' && {
      name: '@electron-forge/maker-dmg',
      config: {
        format: 'ULFO',
        icon: path.join(process.cwd(), 'assets', 'icon.icns')
      }
    },
    process.platform === 'linux' && {
      name: '@electron-forge/maker-deb',
      config: {},
    },
    process.platform === 'linux' && {
      name: '@electron-forge/maker-rpm',
      config: {},
    },
  ].filter(Boolean),
  plugins: [
    {
      name: '@electron-forge/plugin-auto-unpack-natives',
      config: {},
    },
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      resetAdHocDarwinSignature: !macProductionSigningEnabled,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};
