const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/** Read the visible original asset and accessible theme state. */
async function inspect(window) {
  return window.webContents.executeJavaScript(`(() => {
    const button = document.getElementById('themeToggleBtn');
    const images = [...button.querySelectorAll('img')].filter(image => image.getBoundingClientRect().width > 0);
    const image = images[0], rect = image.getBoundingClientRect(), style = getComputedStyle(button);
    return { theme: document.documentElement.dataset.theme, count: images.length, src: image.src,
      imgClass: image.className,
      size: [rect.width, rect.height], natural: [image.naturalWidth, image.naturalHeight],
      label: button.getAttribute('aria-label'), pressed: button.getAttribute('aria-pressed'),
      background: style.backgroundColor, transform: style.transform, opacity: style.opacity,
      focused: button.matches(':focus-visible'), outline: style.outlineStyle, writes: window.themeWrites.length };
  })()`);
}

/** Dispatch actual input and let Chromium paint the result. */
async function input(window, event) {
  window.webContents.sendInputEvent(event);
  await window.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 60))');
}

/** Verify original geometry, transparent treatment and persisted accessibility. */
function check(state, theme, assetTheme, hover = false) {
  assert.equal(state.count, 1);
  assert.equal(state.theme, theme);
  assert.match(state.src, /ic_theme-switcher(?:-hover)?(?:-[A-Za-z0-9_-]+)?\.svg$/, state.src);
  const expectedClass = hover
    ? (assetTheme === 'day' ? 'theme-switcher-preview-dark' : 'theme-switcher-preview-light')
    : (assetTheme === 'day' ? 'theme-switcher-light' : 'theme-switcher-dark');
  assert.equal(state.imgClass, expectedClass, `expected ${expectedClass} for ${state.src}`);
  assert.deepEqual(state.size, [24, 24]);
  assert.deepEqual(state.natural, [24, 24]);
  assert.equal(state.background, 'rgba(0, 0, 0, 0)');
  assert.equal(state.transform, 'none');
  assert.equal(state.opacity, '1');
  assert.equal(state.pressed, String(theme === 'dark'));
  assert.equal(state.label, `Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`);
}

/** Locate both colored halves independently of background-dependent antialiasing. */
function artworkPixels(image) {
  const bitmap = image.toBitmap();
  const width = image.getSize().width;
  const halves = [new Set(), new Set()];
  for (let index = 0; index < bitmap.length; index += 4) {
    const channels = [...bitmap.subarray(index, index + 3)].sort((a, b) => a - b).join(',');
    if (channels === '46,130,255' || channels === '107,120,199') {
      halves[(index / 4) % width < width / 2 ? 0 : 1].add(channels);
    }
  }
  assert.ok(halves.every(half => half.size === 1), 'one original color is painted per half');
  return halves.map(half => [...half][0]);
}

/** Exercise bundled production listeners and persistence with isolated IPC and no real user settings. */
async function verify() {
  await app.whenReady();
  const window = new BrowserWindow({ show: false, width: 700, height: 900, useContentSize: true,
    webPreferences: { offscreen: true, contextIsolation: false, nodeIntegration: false,
      backgroundThrottling: false, partition: `theme-switcher-${process.pid}` } });
  const directory = path.join(__dirname, '../.artifacts/theme-switcher');
  fs.mkdirSync(directory, { recursive: true });
  try {
    window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
      const isInitialEntry = details.url.includes('/assets/index-') && details.url.endsWith('.js');
      callback({ cancel: isInitialEntry || /^https?:/.test(details.url) });
    });
    await window.loadFile(path.join(__dirname, '../dist/renderer/index.html'));
    window.webContents.debugger.attach('1.3');
    await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    await window.webContents.executeJavaScript(`(async () => {
      window.themeWrites = [];
      window.savedTheme = 'light';
      window.electronAPI = {
        platform: 'win32',
        getTemplates: async () => [{ id: 1, name: 'Chat', prompt: '{{input}}' }],
        getDefaultTemplateId: async () => '',
        getConversationsCount: async () => 0,
        getConversationsMetadata: async () => [],
        getLlmSettings: async () => ({ selectedModel: 'openrouter/free' }),
        getAppVersion: async () => '1.3.2',
        checkOnboarding: async () => ({ onboardingShown: true }),
        getPromptTemplateCatalog: async () => ({ templates: [], categories: [] }),
        getSupportCheckoutUrl: async () => 'https://polar.sh/checkout/fixture',
        getHotkey: async () => 'Control+Space',
        getLaunchAtLogin: async () => ({ enabled: false }),
        getOpenRouterAuthStatus: async () => ({ hasKey: false }),
        getOpenRouterKeyStatus: async () => ({ hasKey: false }),
        getChatGptStatus: async () => ({ connected: false, accounts: [] }),
        getChatGptModels: async () => [],
        getSyncStatus: async () => ({ connected: false }),
        getProviderModelOverrides: async () => ({}),
        getProviderModelCatalog: async () => ({ modelCatalog: { providers: {}, free: [] } }),
        setAppTheme: async theme => {
          window.themeWrites.push(theme);
          await new Promise(resolve => setTimeout(resolve, 10));
          if (window.rejectTheme) return { success: false, error: 'Fixture failure' };
          window.savedTheme = theme;
          return { success: true, theme };
        },
        getAppTheme: async () => window.savedTheme
      };
      const entryScript = document.querySelector('script[type="module"]')?.getAttribute('src');
      if (!entryScript) throw new Error('Missing bundled module entry script');
      await import(entryScript + '?verification');
      for (let i = 0; i < 40 && !window.__actionSightApp; i += 1) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      window.workspaceStore = window.__actionSightApp.workspaceStore;
      await Promise.all([...document.querySelectorAll('#themeToggleBtn img')].map(image => image.decode()));
    })()`);
    for (const width of [700, 1440]) for (const theme of ['light', 'dark']) for (const collapsed of [false, true]) {
      window.setContentSize(width, 900);
      const next = theme === 'dark' ? 'light' : 'dark';
      const assetTheme = theme === 'dark' ? 'night' : 'day';
      await input(window, { type: 'mouseMove', x: 350, y: 400 });
      await window.webContents.executeJavaScript(`(async () => {
        document.activeElement.blur();
        window.workspaceStore.getState().applyTheme('${theme}');
        window.workspaceStore.getState().setSidebarCollapsed(${collapsed}, false);
        await new Promise(resolve => setTimeout(resolve, 20));
      })()`);
      const normal = await inspect(window);
      check(normal, theme, assetTheme);
      const point = await window.webContents.executeJavaScript(`(() => {
        const rect = document.getElementById('themeToggleBtn').getBoundingClientRect();
        return { x: Math.round(rect.x + 12), y: Math.round(rect.y + 12) };
      })()`);
      await input(window, { type: 'mouseMove', ...point });
      check(await inspect(window), theme, assetTheme, true);
      assert.equal((await inspect(window)).writes, normal.writes, 'hover never persists');
      await input(window, { type: 'mouseMove', x: 350, y: 400 });
      check(await inspect(window), theme, assetTheme);
      await input(window, { type: 'mouseMove', ...point });
      const preview = await window.webContents.capturePage({ x: point.x - 12, y: point.y - 12, width: 24, height: 24 });
      await input(window, { type: 'mouseDown', button: 'left', clickCount: 1, ...point });
      await input(window, { type: 'mouseUp', button: 'left', clickCount: 1, ...point });
      check(await inspect(window), next, assetTheme, true);
      const committed = await window.webContents.capturePage({ x: point.x - 12, y: point.y - 12, width: 24, height: 24 });
      fs.writeFileSync(path.join(directory, 'preview.png'), preview.toPNG());
      fs.writeFileSync(path.join(directory, 'committed.png'), committed.toPNG());
      assert.deepEqual(artworkPixels(committed), artworkPixels(preview), 'click keeps colored halves in place');
      assert.equal((await inspect(window)).writes, normal.writes + 1);
      await input(window, { type: 'mouseMove', x: 350, y: 400 });
      check(await inspect(window), next, next === 'dark' ? 'night' : 'day');
      await window.webContents.executeJavaScript(`(async () => {
        window.workspaceStore.getState().applyTheme('${theme}');
        const saved = await window.electronAPI.getAppTheme();
        window.workspaceStore.getState().applyTheme(saved === 'dark' ? 'dark' : 'light');
        await new Promise(resolve => setTimeout(resolve, 20));
      })()`);
      check(await inspect(window), next, next === 'dark' ? 'night' : 'day');
      await window.webContents.executeJavaScript("document.getElementById('modelPill').focus()");
      await input(window, { type: 'keyDown', keyCode: 'Tab' });
      await input(window, { type: 'keyUp', keyCode: 'Tab' });
      assert.equal((await inspect(window)).focused, true);
      assert.equal((await inspect(window)).outline, 'solid');
      for (const keyCode of ['Enter', ' ']) {
        await input(window, { type: 'keyDown', keyCode });
        await input(window, { type: 'char', keyCode: keyCode === 'Enter' ? '\r' : ' ' });
        await input(window, { type: 'keyUp', keyCode });
        const expected = keyCode === 'Enter' ? theme : next;
        check(await inspect(window), expected, expected === 'dark' ? 'night' : 'day');
      }
      check(await inspect(window), next, next === 'dark' ? 'night' : 'day');
      await window.webContents.executeJavaScript('document.activeElement.blur()');
      fs.writeFileSync(path.join(directory, `${theme}-${width}-${collapsed}.png`), (await window.webContents.capturePage()).toPNG());
      await input(window, { type: 'mouseMove', ...point });
      await window.webContents.executeJavaScript('window.rejectTheme = true');
      await input(window, { type: 'mouseDown', button: 'left', clickCount: 1, ...point });
      await input(window, { type: 'mouseUp', button: 'left', clickCount: 1, ...point });
      check(await inspect(window), next, next === 'dark' ? 'day' : 'night', true);
      await window.webContents.executeJavaScript('window.rejectTheme = false');
    }
    console.log('Theme switcher passed: both themes, widths and rail states; original assets/geometry, hover cancellation, stable click pixels, persisted reload, keyboard and rejected saves.');
  } finally {
    window.destroy();
  }
}

verify().then(() => app.exit(0)).catch(error => { console.error(error); app.exit(1); });
