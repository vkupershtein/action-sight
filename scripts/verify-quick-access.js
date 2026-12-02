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
    const isInitialEntry = details.url.includes('/assets/template-selector-') && details.url.endsWith('.js');
    callback({ cancel: isInitialEntry });
  });
  await window.loadFile(path.join(__dirname, '../dist/renderer/template-selector.html'));
  window.webContents.focus();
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
    window.selectedModel = 'openrouter/free';
    window.savedModels = [];
    window.chatGptStatus = { connected: true, hasPlanUse: true, activeAccountId: 'fixture-account' };
    window.chatGptModels = [
      { slug: 'plan-one', displayName: 'Plan Model One' },
      { slug: 'plan-two', displayName: 'Plan Model Two' }
    ];
    window.electronAPI = {
      getAppTheme: async () => 'light',
      getTemplates: async () => window.fixtures,
      getDefaultTemplateId: async () => String(window.pinnedId || ''),
      setDefaultTemplateId: async (value) => {
        window.pinnedId = Number(value) || null;
        return { success: true, id: value };
      },
      getLlmSettings: async () => ({ selectedModel: window.selectedModel }),
      setSelectedModel: async (modelId) => { window.selectedModel = modelId; window.savedModels.push(modelId); },
      getChatGptStatus: async () => window.chatGptStatus,
      getChatGptModels: async () => window.chatGptModels,
      onChatGptStatusChanged: (callback) => { window.changeChatGptStatus = callback; },
      onSelectedModelChanged: (callback) => { window.changeSelectedModel = callback; },
      templateSelected: (template) => window.executions.push(template?.name),
      templateSelectionCancelled: () => { throw new Error('Unexpected window dismissal'); }
    };
    const entryScript = document.querySelector('script[type="module"]')?.getAttribute('src');
    if (!entryScript) throw new Error('Missing bundled module entry script');
    await import(entryScript + '?verification');
  })()`);
  await settle(window);
}

/** Exercise the real provider menu, persistence and account refreshes without executing an action. */
async function verifyModels(window) {
  const initial = await window.webContents.executeJavaScript(`(() => {
    document.getElementById('selectorProviderPill').click();
    return { items: [...document.querySelectorAll('.selector-provider-item')].map((item) => ({
      id: item.dataset.modelId, label: item.textContent.trim()
    })), label: document.getElementById('selectorProviderPillText').textContent };
  })()`);
  assert.ok(initial.items.some((item) => item.id === 'provider:anthropic' && item.label === 'Claude'),
    'Quick Access must show the configured provider choices, not an empty group row');
  assert.ok(initial.items.some((item) => item.id === 'chatgpt:plan-one' && item.label === 'Plan Model One'));
  assert.ok(initial.items.every((item) => item.id && item.id !== 'undefined' && item.label));
  assert.equal(initial.label, 'Free model');
  const selected = await window.webContents.executeJavaScript(`(async () => {
    document.querySelector('.selector-provider-item[data-model-id="chatgpt:plan-two"]').click();
    await new Promise((resolve) => setTimeout(resolve, 30));
    return { saved: window.savedModels, label: document.getElementById('selectorProviderPillText').textContent,
      closed: !document.getElementById('selectorProviderDropdown').classList.contains('visible'),
      focus: document.activeElement.id, executions: window.executions.length };
  })()`);
  assert.deepEqual(selected, { saved: ['chatgpt:plan-two'], label: 'Plan Model Two',
    closed: true, focus: 'templateSearchInput', executions: 0 });
  await window.webContents.executeJavaScript(`document.getElementById('selectorProviderPill').focus()`);
  await pressKey(window, 'Down');
  await pressKey(window, 'Return');
  const keyboard = await window.webContents.executeJavaScript(`({
    saved: window.savedModels.at(-1), label: document.getElementById('selectorProviderPillText').textContent,
    focus: document.activeElement.id, executions: window.executions.length
  })`);
  assert.deepEqual(keyboard, { saved: 'chatgpt:plan-one', label: 'Plan Model One',
    focus: 'templateSearchInput', executions: 0 });
  await window.webContents.executeJavaScript(`(async () => {
    window.chatGptStatus = { connected: false, accounts: [] };
    await window.changeChatGptStatus();
    window.changeSelectedModel('provider:anthropic');
  })()`);
  const disconnected = await window.webContents.executeJavaScript(`({
    ids: [...document.querySelectorAll('.selector-provider-item')].map((item) => item.dataset.modelId),
    label: document.getElementById('selectorProviderPillText').textContent
  })`);
  assert.ok(!disconnected.ids.some((id) => id.startsWith('chatgpt:')));
  assert.ok(disconnected.ids.includes('openrouter/free') && disconnected.ids.includes('provider:google'));
  assert.equal(disconnected.label, 'Claude');
  await window.webContents.executeJavaScript(`(async () => {
    window.chatGptStatus = { connected: true, hasPlanUse: true, activeAccountId: 'other-fixture' };
    window.chatGptModels = [{ slug: 'other-plan', displayName: 'Other Account Model' }];
    await window.changeChatGptStatus();
    window.changeSelectedModel('chatgpt:other-plan');
  })()`);
  const switched = await window.webContents.executeJavaScript(`({
    ids: [...document.querySelectorAll('.selector-provider-item')].map((item) => item.dataset.modelId),
    label: document.getElementById('selectorProviderPillText').textContent
  })`);
  assert.ok(switched.ids.includes('chatgpt:other-plan') && !switched.ids.includes('chatgpt:plan-one'));
  assert.equal(switched.label, 'Other Account Model');
  const custom = await window.webContents.executeJavaScript(`(async () => {
    window.changeSelectedModel('vendor/custom-model');
    await new Promise((resolve) => setTimeout(resolve, 0));
    return [...document.querySelectorAll('.selector-provider-item')].map((item) => item.dataset.modelId);
  })()`);
  assert.ok(custom.includes('vendor/custom-model') && custom.includes('provider:anthropic'));
}

/** Verify shared fonts and pointer feedback on both selected and ordinary action rows. */
async function verifyStyles(window) {
  for (const theme of ['light', 'dark']) {
    await window.webContents.executeJavaScript(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
    const backgrounds = [];
    for (const selector of ['.selector-item:not(.is-selected)', '.selector-item.is-selected']) {
      const point = await window.webContents.executeJavaScript(`(() => {
        const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
        return { x: Math.round(rect.left + 60), y: Math.round(rect.top + rect.height / 2) };
      })()`);
      window.webContents.sendInputEvent({ type: 'mouseMove', ...point });
      await window.webContents.executeJavaScript('new Promise((resolve) => setTimeout(resolve, 200))');
      const style = await window.webContents.executeJavaScript(`(() => {
        const row = document.querySelector(${JSON.stringify(selector)});
        return { hovered: row.matches(':hover'), background: getComputedStyle(row).backgroundColor,
          font: getComputedStyle(row.querySelector('.selector-item-name')).fontFamily };
      })()`);
      assert.ok(style.hovered);
      assert.ok(style.font.includes('Inter'));
      backgrounds.push(style.background);
    }
    assert.equal(backgrounds[0], backgrounds[1], theme + ' selection must not mask action hover');
  }
  window.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
  await window.webContents.executeJavaScript('document.documentElement.dataset.theme = "light"');
}

/** Verify long lists scroll inside selectorListContainer while keeping the search bar pinned in view. */
async function verifyScrolling() {
  const scrollWindow = new BrowserWindow({
    width: 850,
    height: 320,
    show: false,
    webPreferences: { partition: 'quick-access-scroll-verification', offscreen: true, backgroundThrottling: false }
  });
  try {
    scrollWindow.webContents.session.webRequest.onBeforeRequest((details, callback) => {
      const isInitialEntry = details.url.includes('/assets/template-selector-') && details.url.endsWith('.js');
      callback({ cancel: isInitialEntry });
    });
    await scrollWindow.loadFile(path.join(__dirname, '../dist/renderer/template-selector.html'));
    scrollWindow.webContents.focus();
    await scrollWindow.webContents.executeJavaScript(`(async () => {
      const manyTemplates = Array.from({ length: 18 }, (_, index) => ({
        id: index + 1,
        name: 'Scroll Action ' + (index + 1),
        prompt: index === 5 ? 'Prompt {{Tone: Neutral, Formal, Casual}}' : 'Prompt ' + (index + 1)
      }));
      window.electronAPI = {
        getAppTheme: async () => 'light',
        getTemplates: async () => manyTemplates,
        getDefaultTemplateId: async () => '',
        setDefaultTemplateId: async () => ({ success: true, id: '' }),
        getLlmSettings: async () => ({ selectedModel: 'openrouter/free' }),
        setSelectedModel: async () => {},
        getChatGptStatus: async () => ({ connected: false }),
        getChatGptModels: async () => [],
        onChatGptStatusChanged: () => {},
        onSelectedModelChanged: () => {},
        templateSelected: () => {},
        templateSelectionCancelled: () => {}
      };
      const entryScript = document.querySelector('script[type="module"]')?.getAttribute('src');
      await import(entryScript + '?scrollVerification');
    })()`);
    await settle(scrollWindow);

    const before = await scrollWindow.webContents.executeJavaScript(`(() => {
      const container = document.getElementById('selectorContainer');
      const listContainer = document.getElementById('selectorListContainer');
      const searchRect = document.querySelector('.selector-search-row').getBoundingClientRect();
      return {
        containerHeight: Math.round(container.getBoundingClientRect().height),
        viewportHeight: window.innerHeight,
        scrollable: listContainer.scrollHeight > listContainer.clientHeight,
        searchTop: Math.round(searchRect.top)
      };
    })()`);
    assert.equal(before.containerHeight, before.viewportHeight, 'Quick Access container must fit viewport height');
    assert.ok(before.scrollable, 'Long action list must overflow inside selectorListContainer');
    assert.ok(before.searchTop > 0, 'Search bar must start visible below nav bar');

    for (let step = 0; step < 14; step += 1) {
      await pressKey(scrollWindow, 'Down');
    }

    const after = await scrollWindow.webContents.executeJavaScript(`(() => {
      const listContainer = document.getElementById('selectorListContainer');
      const searchRect = document.querySelector('.selector-search-row').getBoundingClientRect();
      const selectedRect = document.querySelector('.selector-item.is-selected').getBoundingClientRect();
      const listRect = listContainer.getBoundingClientRect();
      return {
        listScrollTop: listContainer.scrollTop,
        bodyScrollTop: document.body.scrollTop,
        docScrollTop: document.documentElement.scrollTop,
        searchTop: Math.round(searchRect.top),
        selectedVisible: selectedRect.top >= listRect.top - 1 && selectedRect.bottom <= listRect.bottom + 1
      };
    })()`);
    assert.ok(after.listScrollTop > 0, 'ArrowDown must scroll selectorListContainer');
    assert.equal(after.bodyScrollTop, 0, 'Body must not scroll');
    assert.equal(after.docScrollTop, 0, 'Document element must not scroll');
    assert.equal(after.searchTop, before.searchTop, 'Search bar must remain pinned in place while scrolling');
    assert.ok(after.selectedVisible, 'Selected action row must stay visible within list viewport');

    const clippedOpen = await scrollWindow.webContents.executeJavaScript(`(async () => {
      const listContainer = document.getElementById('selectorListContainer');
      const targetRow = [...document.querySelectorAll('.selector-item')].find(
        (row) => row.querySelector('.selector-item-name')?.textContent === 'Scroll Action 6'
      );
      if (!targetRow) throw new Error('Missing parameterized scroll row');
      const initialListRect = listContainer.getBoundingClientRect();
      const initialRowRect = targetRow.getBoundingClientRect();
      listContainer.scrollTop += Math.round(initialRowRect.bottom - initialListRect.bottom - 10);
      await new Promise((resolve) => setTimeout(resolve, 40));
      const listRect = listContainer.getBoundingClientRect();
      const rowRect = targetRow.getBoundingClientRect();
      const wasClipped = rowRect.top < listRect.bottom && rowRect.bottom > listRect.bottom;
      const scrollTopBefore = listContainer.scrollTop;
      targetRow.querySelector('.param-dropdown-pill').click();
      await new Promise((resolve) => setTimeout(resolve, 80));
      return {
        wasClipped,
        openMenus: document.querySelectorAll('.param-dropdown-menu.is-open').length,
        selectedName: document.querySelector('.selector-item.is-selected .selector-item-name')?.textContent,
        scrollTopUnchanged: listContainer.scrollTop === scrollTopBefore
      };
    })()`);
    assert.deepEqual(clippedOpen, {
      wasClipped: true,
      openMenus: 1,
      selectedName: 'Scroll Action 6',
      scrollTopUnchanged: true
    }, 'Clicking a parameter dropdown on a partially-clipped row must keep it open');

    const closedOnManualScroll = await scrollWindow.webContents.executeJavaScript(`(async () => {
      const listContainer = document.getElementById('selectorListContainer');
      listContainer.scrollTop += 12;
      await new Promise((resolve) => setTimeout(resolve, 40));
      return document.querySelectorAll('.param-dropdown-menu.is-open').length;
    })()`);
    assert.equal(closedOnManualScroll, 0, 'Manual list scrolling must still close open parameter dropdowns');
  } finally {
    scrollWindow.destroy();
  }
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
  await verifyModels(window);
  await verifyStyles(window);
  const names = await window.webContents.executeJavaScript(`[...document.querySelectorAll('.selector-item-name')].map((item) => item.textContent)`);
  assert.deepEqual(names, ['Pinned Research', 'Chat', 'Zeta Action', 'Translation Service', 'Alpha Action']);
  const expectedInitialShortcut = process.platform === 'darwin' ? '| Cmd+Shift+T' : '| Ctrl+Shift+T';
  assert.equal(await window.webContents.executeJavaScript(`document.querySelector('.selector-item-shortcut').textContent`), expectedInitialShortcut);
  const shortcutLabels = await window.webContents.executeJavaScript(`(async () => {
    const labels = [];
    for (const [platform, userAgent, hotkey] of [
      ['MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'CommandOrControl+Shift+T'],
      ['MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'Control+T'],
      ['MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'Command+T'],
      ['Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'CommandOrControl+Shift+T']
    ]) {
      Object.defineProperty(navigator, 'platform', { configurable: true, value: platform });
      Object.defineProperty(navigator, 'userAgent', { configurable: true, value: userAgent });
      window.fixtures[1].templateHotkey = hotkey;
      document.getElementById('templateSearchInput').dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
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

  await window.webContents.executeJavaScript(`(async () => {
    window.translationRow.querySelector('.param-dropdown-pill').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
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
  await window.webContents.executeJavaScript(`(async () => {
    const input = document.getElementById('templateSearchInput');
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    document.querySelector('.selector-star-btn').click();
  })()`);
  await settle(window);
  const unpinnedNames = await window.webContents.executeJavaScript(`[...document.querySelectorAll('.selector-item-name')].map((item) => item.textContent)`);
  assert.deepEqual(unpinnedNames, ['Chat', 'Zeta Action', 'Translation Service', 'Alpha Action', 'Pinned Research']);

  await window.webContents.executeJavaScript(`document.getElementById('templateSearchInput').focus()`);
  assert.equal((await readNavigation(window)).selected, 'Translation Service');
  for (let step = 0; step < 2; step += 1) {
    await pressKey(window, 'Down');
  }
  assert.equal((await readNavigation(window)).selected, 'Pinned Research');
  await window.webContents.executeJavaScript(`(async () => {
    const input = document.getElementById('templateSearchInput');
    input.value = 'no-matching-action-query';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 20));
  })()`);
  assert.equal((await readNavigation(window)).selected, 'Run prompt: "no-matching-action-query"');
  await window.webContents.executeJavaScript(`(async () => {
    const input = document.getElementById('templateSearchInput');
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 20));
  })()`);
  assert.equal((await readNavigation(window)).selected, 'Chat', 'Widening search filter must keep clamped selection at index 0');

  await verifyScrolling();
  console.log('Quick Access passed: grouped model options, labels, mouse/keyboard model selection and persistence, account refresh/sign-out, custom current model, hover editing, focus handoff, action execution, sidebar ordering and list scrolling.');
  window.destroy();
  app.quit();
}

verify().catch((error) => {
  console.error(error);
  app.exit(1);
});
