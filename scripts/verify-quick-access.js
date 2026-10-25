const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');

/** Allow the offscreen renderer to process input and paint. */
async function settle(window) {
  await window.webContents.executeJavaScript('new Promise((resolve) => setTimeout(resolve, 80))');
}

/** Send a real keyboard event to the currently focused renderer control. */
async function pressKey(window, keyCode) {
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
  await settle(window);
}

/** Read action selection and menu state from the production interface. */
async function readNavigation(window) {
  return window.webContents.executeJavaScript(`({
    selected: document.querySelector('.selector-item.is-selected .selector-item-name')?.textContent,
    openMenus: document.querySelectorAll('.param-dropdown-menu.is-open').length,
    focus: document.activeElement.id,
    executions: window.executions.length
  })`);
}

/** Initialize Quick Access with isolated IPC fixtures in its actual renderer. */
async function initialize(window) {
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: details.url.endsWith('/template-selector.js') });
  });
  await window.loadFile(path.join(__dirname, '../src/renderer/template-selector.html'));
  await window.webContents.executeJavaScript(`(async () => {
    window.fixtures = [
      { id: 5, name: 'Zeta Action', prompt: 'Test' },
      { id: 123456, name: 'Translation Service', templateHotkey: 'CommandOrControl+Shift+T', prompt: '{{Language: English, German, Spanish}} {{Tone: Neutral, Formal, Casual}}' },
      { id: 7, name: 'Alpha Action', prompt: 'Test' },
      { id: 8, name: 'Chat', prompt: 'Test' },
      { id: 9, name: 'Pinned Research', prompt: 'Test' }
    ];
    window.pinnedId = 9;
    window.executions = [];
    window.electronAPI = {
      getAppTheme: async () => 'light',
      getTemplates: async () => window.fixtures,
      getDefaultTemplateId: async () => String(window.pinnedId || ''),
      setDefaultTemplateId: async (value) => {
        window.pinnedId = Number(value) || null;
        return { success: true, id: value };
      },
      getLlmSettings: async () => ({ selectedModel: 'openrouter/free' }),
      templateSelected: (template) => window.executions.push(template?.name),
      templateSelectionCancelled: () => { throw new Error('Unexpected window dismissal'); }
    };
    await import('./template-selector.js?verification');
  })()`);
  await settle(window);
}

/** Verify hover editing, focus handoff and sidebar ordering with production markup. */
async function verify() {
  await app.whenReady();
  const window = new BrowserWindow({
    width: 850,
    height: 550,
    show: false,
    webPreferences: { partition: 'quick-access-verification', offscreen: true, backgroundThrottling: false }
  });
  await initialize(window);
  const names = await window.webContents.executeJavaScript(`[...document.querySelectorAll('.selector-item-name')].map((item) => item.textContent)`);
  assert.deepEqual(names, ['Pinned Research', 'Chat', 'Zeta Action', 'Translation Service', 'Alpha Action']);
  assert.equal(await window.webContents.executeJavaScript(`document.querySelector('.selector-item-shortcut').textContent`), '| Ctrl+Shift+T');
  const shortcutLabels = await window.webContents.executeJavaScript(`(() => {
    const labels = [];
    for (const [platform, hotkey] of [['MacIntel', 'CommandOrControl+Shift+T'], ['MacIntel', 'Control+T'], ['MacIntel', 'Command+T'], ['Win32', 'CommandOrControl+Shift+T']]) {
      Object.defineProperty(navigator, 'platform', { configurable: true, value: platform });
      window.fixtures[1].templateHotkey = hotkey;
      document.getElementById('templateSearchInput').dispatchEvent(new Event('input', { bubbles: true }));
      labels.push(document.querySelector('.selector-item-shortcut').textContent);
    }
    return labels;
  })()`);
  assert.deepEqual(shortcutLabels, ['| Cmd+Shift+T', '| Control+T', '| Cmd+T', '| Ctrl+Shift+T']);

  const target = await window.webContents.executeJavaScript(`(() => {
    window.translationRow = document.querySelectorAll('.selector-item')[3];
    const params = window.translationRow.querySelector('.selector-item-params');
    if (getComputedStyle(params).display !== 'none') throw new Error('Inactive parameters should start hidden');
    const rect = window.translationRow.getBoundingClientRect();
    return { x: Math.round(rect.left + 30), y: Math.round(rect.top + rect.height / 2) };
  })()`);
  window.webContents.sendInputEvent({ type: 'mouseMove', ...target });
  await settle(window);
  const hover = await window.webContents.executeJavaScript(`({
    hovered: window.translationRow.matches(':hover'),
    display: getComputedStyle(window.translationRow.querySelector('.selector-item-params')).display,
    selected: window.translationRow.classList.contains('is-selected')
  })`);
  assert.deepEqual(hover, { hovered: true, display: 'flex', selected: false });

  await window.webContents.executeJavaScript(`(() => {
    window.translationRow.querySelector('.param-dropdown-pill').click();
    document.querySelector('.param-dropdown-menu.is-open [role="option"]:nth-child(2)').click();
  })()`);
  assert.deepEqual(await readNavigation(window), { selected: 'Translation Service', openMenus: 0, focus: 'templateSearchInput', executions: 0 });
  await pressKey(window, 'Down');
  assert.equal((await readNavigation(window)).selected, 'Alpha Action');
  assert.equal((await readNavigation(window)).openMenus, 0);
  await pressKey(window, 'Up');
  await window.webContents.executeJavaScript(`window.translationRow.querySelectorAll('.param-dropdown-pill')[1].focus()`);
  await pressKey(window, 'Down');
  assert.equal((await readNavigation(window)).openMenus, 1);
  await pressKey(window, 'Down');
  await pressKey(window, 'Return');
  assert.deepEqual(await readNavigation(window), { selected: 'Translation Service', openMenus: 0, focus: 'templateSearchInput', executions: 0 });
  assert.deepEqual(await window.webContents.executeJavaScript(`JSON.parse(localStorage.getItem('templateParams_123456'))`), { Language: 'German', Tone: 'Formal' });
  await pressKey(window, 'Up');
  assert.equal((await readNavigation(window)).selected, 'Zeta Action');
  await pressKey(window, 'Down');
  await pressKey(window, 'Return');
  assert.deepEqual(await window.webContents.executeJavaScript('window.executions'), ['Translation Service']);

  await window.webContents.executeJavaScript(`(() => {
    const input = document.getElementById('templateSearchInput');
    input.value = 'Action';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const filteredNames = await window.webContents.executeJavaScript(`[...document.querySelectorAll('.selector-item-name')].map((item) => item.textContent)`);
  assert.deepEqual(filteredNames, ['Run prompt: "Action"', 'Zeta Action', 'Alpha Action']);
  await window.webContents.executeJavaScript(`(() => {
    const input = document.getElementById('templateSearchInput');
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.selector-star-btn').click();
  })()`);
  await settle(window);
  const unpinnedNames = await window.webContents.executeJavaScript(`[...document.querySelectorAll('.selector-item-name')].map((item) => item.textContent)`);
  assert.deepEqual(unpinnedNames, ['Chat', 'Zeta Action', 'Translation Service', 'Alpha Action', 'Pinned Research']);
  console.log('Quick Access passed: hover editing, mouse and keyboard selection, focus handoff, Enter execution, sidebar order, search order, and unpin order.');
  window.destroy();
  app.quit();
}

verify().catch((error) => {
  console.error(error);
  app.exit(1);
});
