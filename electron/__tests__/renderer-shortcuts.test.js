const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

/** Simulate a renderer platform and restore the environment after each test. */
function usePlatform(context, platform) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { platform, userAgent: platform === 'MacIntel' ? 'Macintosh' : 'Windows' }
  });
  context.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor);
    else delete globalThis.navigator;
  });
}

/** Load a renderer module across its ES module package boundary. */
async function loadRendererModule(filename) {
  return import(pathToFileURL(path.join(__dirname, '../../src/renderer/modules', filename)).href);
}

test('Windows shortcut labels hide accelerator names while preserving other keys', async (context) => {
  usePlatform(context, 'Win32');
  const { formatHotkeyForDisplay } = await loadRendererModule('utils.js');
  assert.equal(formatHotkeyForDisplay('CommandOrControl+Shift+T'), 'Ctrl+Shift+T');
  assert.equal(formatHotkeyForDisplay('CmdOrCtrl+Space'), 'Ctrl+Space');
  assert.equal(formatHotkeyForDisplay('Control+Alt+Delete'), 'Ctrl+Alt+Delete');
  assert.equal(formatHotkeyForDisplay('CommandOrControl++'), 'Ctrl++');
  assert.equal(formatHotkeyForDisplay(null), '');
  assert.equal(formatHotkeyForDisplay(undefined), '');
});

test('macOS shortcut labels distinguish Command and Control and match the Space default', async (context) => {
  usePlatform(context, 'MacIntel');
  const { formatHotkeyForDisplay } = await loadRendererModule('utils.js');
  assert.equal(formatHotkeyForDisplay('CommandOrControl+Shift+T'), 'Cmd+Shift+T');
  assert.equal(formatHotkeyForDisplay('CmdOrCtrl+T'), 'Cmd+T');
  assert.equal(formatHotkeyForDisplay('Command+T'), 'Cmd+T');
  assert.equal(formatHotkeyForDisplay('Control+T'), 'Control+T');
  assert.equal(formatHotkeyForDisplay('Command+Control+T'), 'Cmd+Control+T');
  assert.equal(formatHotkeyForDisplay('CommandOrControl+Space'), 'Control+Space');
  assert.equal(formatHotkeyForDisplay('Command+Space'), 'Cmd+Space');
});

test('Windows recording retains the raw accelerator while showing Ctrl', async (context) => {
  usePlatform(context, 'Win32');
  const { buildAcceleratorFromKeyboardEvent } = await loadRendererModule('accelerators.js');
  const { formatHotkeyForDisplay } = await loadRendererModule('utils.js');
  const recorded = buildAcceleratorFromKeyboardEvent({ key: 't', ctrlKey: true });
  assert.equal(recorded.hotkey, 'CommandOrControl+T');
  assert.equal(formatHotkeyForDisplay(recorded.hotkey), 'Ctrl+T');
  assert.equal(recorded.hotkey, 'CommandOrControl+T');
});

test('macOS recording preserves explicit Command and Control combinations', async (context) => {
  usePlatform(context, 'MacIntel');
  const { buildAcceleratorFromKeyboardEvent } = await loadRendererModule('accelerators.js');
  const { formatHotkeyForDisplay } = await loadRendererModule('utils.js');
  const command = buildAcceleratorFromKeyboardEvent({ key: 't', metaKey: true });
  const control = buildAcceleratorFromKeyboardEvent({ key: 't', ctrlKey: true });
  assert.equal(command.hotkey, 'Command+T');
  assert.equal(control.hotkey, 'Control+T');
  assert.equal(formatHotkeyForDisplay(command.hotkey), 'Cmd+T');
  assert.equal(formatHotkeyForDisplay(control.hotkey), 'Control+T');
});
