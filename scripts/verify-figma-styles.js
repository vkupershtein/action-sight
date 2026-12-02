const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/** Allow styles, fonts and pointer transitions to finish in the real renderer. */
async function settle(window) {
  await window.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
  await window.webContents.executeJavaScript('new Promise((resolve) => setTimeout(resolve, 180))');
}

/** Exercise bundled production rendering and onboarding navigation without accounts or storage. */
async function initialize(window) {
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    const isInitialEntry = details.url.includes('/assets/index-') && details.url.endsWith('.js');
    callback({ cancel: isInitialEntry || /^https?:/.test(details.url) });
  });
  await window.loadFile(path.join(__dirname, '../dist/renderer/index.html'));
  await window.webContents.executeJavaScript(`(async () => {
    window.electronAPI = {
      platform: 'win32',
      getTemplates: async () => [
        { id: 4242, name: 'Fixture', prompt: '{{Tone: Formal, Casual}}' }
      ],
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
      getAppTheme: async () => 'light',
      getOpenRouterAuthStatus: async () => ({ hasKey: true }),
      getOpenRouterKeyStatus: async () => ({ hasKey: true }),
      getChatGptStatus: async () => ({ connected: false, accounts: [] }),
      getChatGptModels: async () => [],
      getSyncStatus: async () => ({ connected: false }),
      getProviderModelOverrides: async () => ({}),
      getProviderModelCatalog: async () => ({ modelCatalog: { providers: {}, free: [] } }),
      checkAccessibilityPermission: async () => ({}),
      setOnboardingSeen: async () => ({}),
      onShowOnboarding: (callback) => { window.showOnboarding = callback; }
    };
    const entryScript = document.querySelector('script[type="module"]')?.getAttribute('src');
    if (!entryScript) throw new Error('Missing bundled module entry script');
    await import(entryScript + '?verification');
    for (let i = 0; i < 40 && (!window.__actionSightApp || !window.__actionSightModals); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const app = window.__actionSightApp;
    app.workspaceStore.setState({
      templates: [
        { id: 1, name: 'Translation Service', prompt: '{{Tone: Formal, Casual}}', templateHotkey: 'Ctrl+T', allowPreSendInput: false, allowScreenshotInput: false, enableWebSearch: false, enableWebFetch: false },
        { id: 2, name: 'Text Improvement Service', prompt: 'Improve {{input}}', templateHotkey: 'Ctrl+K', allowPreSendInput: false, allowScreenshotInput: false, enableWebSearch: false, enableWebFetch: false },
        { id: 3, name: 'Chat', sync_id: 'chat-basic', prompt: '{{input}}', allowPreSendInput: true, allowScreenshotInput: false, enableWebSearch: false, enableWebFetch: false }
      ],
      selectedToolId: 1,
      defaultTemplateId: 1,
      historyConversations: [
        { id: 'one', turns: [], latest: { conversation_id: 'one', title: 'Text Improvement Service', model: 'provider:anthropic', created_at: '2026-10-28T14:32:00Z' }, latestTime: 2 },
        { id: 'two', turns: [], latest: { conversation_id: 'two', title: 'Translation Service', model: 'provider:anthropic', created_at: '2026-10-27T14:32:00Z' }, latestTime: 1 }
      ],
      selectedHistoryConversationId: 'one'
    });
    app.chatSessionStore.getState().setDetailMessages([
      { id: 'question', role: 'user', content: 'Could you improve this text and keep its meaning?', timestampIso: '2026-10-28T14:30:00Z' },
      { id: 'answer', role: 'assistant', content: 'Here is the revised text, keeping your original meaning.', timestampIso: '2026-10-28T14:31:00Z' },
      { id: 'followup', role: 'user', content: 'Make it shorter, please.', timestampIso: '2026-10-28T14:32:00Z' }
    ]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const dropdown = document.getElementById('modelDropdown');
    if (dropdown) {
      dropdown.innerHTML = '<div class="model-dropdown-item active" data-value="selected">Selected model</div><div class="model-dropdown-item" data-value="other">Other model</div>';
    }
  })()`);
  await settle(window);
}

/** Move the actual pointer over an element and read the resulting rendered styles. */
async function hover(window, selector) {
  const point = await window.webContents.executeJavaScript(`(() => {
    const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: Math.round(rect.left + 10), y: Math.round(rect.top + rect.height / 2) };
  })()`);
  window.webContents.sendInputEvent({ type: 'mouseMove', ...point });
  await settle(window);
  await window.webContents.executeJavaScript(`Promise.all(
    document.querySelector(${JSON.stringify(selector)}).getAnimations({ subtree: true })
      .map((animation) => animation.finished.catch(() => {}))
  ).then(() => true)`);
  return window.webContents.executeJavaScript(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    const style = getComputedStyle(element);
    return { hovered: element.matches(':hover'), background: style.backgroundColor,
      radius: style.borderRadius, color: style.color };
  })()`);
}

/** Read message geometry and the actual loaded font faces. */
async function inspectMessages(window) {
  return window.webContents.executeJavaScript(`(() => {
    const bubble = document.querySelector('.chat-msg.user .chat-msg-body');
    const style = getComputedStyle(bubble);
    const content = getComputedStyle(bubble.querySelector('.chat-msg-content'));
    return { radii: [style.borderTopLeftRadius, style.borderTopRightRadius,
      style.borderBottomRightRadius, style.borderBottomLeftRadius], border: style.borderLeftWidth,
      fontSize: content.fontSize, color: content.color,
      actionWeight: getComputedStyle(document.querySelector('.tool-item-name')).fontWeight,
      historyWeight: getComputedStyle(document.querySelector('.history-item-title')).fontWeight,
      fonts: [...document.fonts].map((font) => ({ family: font.family, weight: font.weight, status: font.status })) };
  })()`);
}

/** Check that selection cannot mask pointer feedback in actual model, parameter and Settings menus. */
async function inspectMenus(window) {
  const menus = [
    { open: '#modelDropdown', visible: 'visible', items: '#modelDropdown .model-dropdown-item', selected: '.active' },
    { open: '#paramsPopover', visible: 'is-visible', items: '#paramsPopover .param-dropdown-item', selected: '.is-selected' },
    { open: '#settingsModal', visible: 'active', items: '#settingsNav .settings-nav-item', selected: '.is-active' }
  ];
  const result = [];
  for (const menu of menus) {
    await window.webContents.executeJavaScript(`(async () => {
      if (${JSON.stringify(menu.open)} === '#settingsModal') {
        await window.__actionSightModals.openSettingsModal({ section: 'hotkey' });
        await new Promise((resolve) => setTimeout(resolve, 20));
      } else {
        if (${JSON.stringify(menu.open)} === '#paramsPopover') {
          window.__actionSightApp.openParamsPopover();
          await new Promise((resolve) => setTimeout(resolve, 20));
        } else {
          document.querySelector(${JSON.stringify(menu.open)}).classList.add(${JSON.stringify(menu.visible)});
        }
        document.querySelector('#paramsPopover .param-dropdown-menu').classList.add('is-open');
      }
    })()`);
    const normal = await hover(window, menu.items + ':not(' + menu.selected + ')');
    const selected = await hover(window, menu.items + menu.selected);
    result.push({ menu: menu.open, normal, selected });
    await window.webContents.executeJavaScript(`(async () => {
      if (${JSON.stringify(menu.open)} === '#settingsModal') {
        await window.__actionSightModals.closeSettingsModal();
      } else {
        document.querySelector(${JSON.stringify(menu.open)}).classList.remove(${JSON.stringify(menu.visible)});
      }
    })()`);
  }
  return result;
}

/** Check every onboarding step's icons at their rendered sizes and navigation states. */
async function inspectOnboarding(window) {
  return window.webContents.executeJavaScript(`(async () => {
    await window.showOnboarding();
    await new Promise((resolve) => setTimeout(resolve, 30));
    const states = [];
    for (let index = 0; index < 4; index += 1) {
      document.getElementById('stepNav' + index).click();
      await new Promise((resolve) => setTimeout(resolve, 30));
      const navs = [...document.querySelectorAll('.step-nav-item')];
      const icons = [...document.querySelectorAll('.step-bracket-box img')];
      await Promise.all(icons.map((icon) => icon.decode().catch(() => {})));
      states.push({ index, active: navs.findIndex((nav) => nav.classList.contains('active')),
        completed: navs.filter((nav) => nav.classList.contains('completed')).length,
        icons: icons.filter((icon) => icon.getBoundingClientRect().width > 0).map((icon) => {
          const rect = icon.getBoundingClientRect();
          return { loaded: icon.complete && icon.naturalWidth > 0, width: rect.width, height: rect.height };
        }) });
    }
    document.getElementById('stepNav2').click();
    await new Promise((resolve) => setTimeout(resolve, 30));
    const features = [...document.querySelectorAll('.guide-icon img')];
    await Promise.all(features.map((icon) => icon.decode().catch(() => {})));
    const card = document.querySelector('.onboarding-card').getBoundingClientRect();
    return { states, features: features.map((icon) => ({ loaded: icon.complete && icon.naturalWidth > 0,
      width: icon.getBoundingClientRect().width, height: icon.getBoundingClientRect().height })),
      fits: card.top >= 0 && card.bottom <= innerHeight && card.left >= 0 && card.right <= innerWidth,
      overflow: document.querySelector('.onboarding-card').scrollWidth > document.querySelector('.onboarding-card').clientWidth };
  })()`);
}

/** Verify local design exports load at their intrinsic geometry while preserving intentional app structure. */
async function inspectAssets(window) {
  return window.webContents.executeJavaScript(`(async () => {
    await window.__actionSightModals.closeOnboardingModal();
    await new Promise((resolve) => setTimeout(resolve, 20));
    document.querySelector('.tool-edit-btn').focus();
    const icons = [...document.querySelectorAll('.tool-item-icon-btn img, .onboarding-card img')];
    await Promise.all(icons.map((icon) => icon.decode().catch(() => {})));
    return { icons: icons.map((icon) => {
      const rect = icon.getBoundingClientRect();
      return { local: new URL(icon.src).protocol === 'file:', loaded: icon.complete && icon.naturalWidth > 0,
        intrinsic: rect.width === 0 || (Math.abs(rect.width - icon.naturalWidth) < 0.1 && Math.abs(rect.height - icon.naturalHeight) < 0.1) };
    }), headerControls: ['floatingNewChatBtn', 'floatingActionParamsBtn'].every((id) =>
      Boolean(document.getElementById(id).closest('.menubar'))),
      projectSupport: Boolean(document.getElementById('supportProjectPill')) &&
        document.getElementById('stepNav3').textContent.includes('Support the Project') &&
        !document.getElementById('licenseStatusPill') };
  })()`);
}

/** Compare production styles with the retrieved Figma references in both themes and sizes. */
async function verify() {
  await app.whenReady();
  const window = new BrowserWindow({ show: false, width: 1440, height: 900, useContentSize: true,
    webPreferences: { contextIsolation: false, nodeIntegration: false, offscreen: true,
      backgroundThrottling: false, partition: `figma-styles-${process.pid}` } });
  const failures = [];
  const artifactDirectory = path.join(__dirname, '../.artifacts/figma-styles');
  fs.mkdirSync(artifactDirectory, { recursive: true });
  try {
    await initialize(window);
    for (const theme of ['light', 'dark']) {
      for (const width of [700, 1440]) {
        window.setContentSize(width, 900);
        await window.webContents.executeJavaScript(`(async () => {
          document.documentElement.dataset.theme = ${JSON.stringify(theme)};
          await window.__actionSightModals.closeOnboardingModal();
        })()`);
        const message = await inspectMessages(window);
        const action = await hover(window, '.tool-item:nth-child(2)');
        const activeAction = await hover(window, '.tool-item.is-active');
        const chat = await hover(window, '.history-item:nth-child(2)');
        const activeChat = await hover(window, '.history-item.is-active');
        fs.writeFileSync(path.join(artifactDirectory, `${theme}-${width}-chat.png`), (await window.webContents.capturePage()).toPNG());
        const menus = await inspectMenus(window);
        const onboarding = await inspectOnboarding(window);
        await settle(window);
        fs.writeFileSync(path.join(artifactDirectory, `${theme}-${width}-onboarding.png`), (await window.webContents.capturePage()).toPNG());
        const assets = await inspectAssets(window);
        const checks = [
          ['user message corners', () => assert.deepEqual(message.radii, ['18px', '18px', '18px', '18px'])],
          ['user message border', () => assert.equal(message.border, '0px')],
          ['chat typography', () => assert.equal(message.fontSize, '14px')],
          ['sidebar typography', () => {
            assert.equal(message.actionWeight, '600');
            assert.equal(message.historyWeight, '400');
            assert.equal(message.color, theme === 'dark' ? 'rgb(203, 213, 233)' : 'rgb(47, 51, 75)');
          }],
          ['Inter weight range', () => assert.ok(message.fonts.some((font) => font.family === 'Inter' && font.weight === '100 900' && font.status === 'loaded'))],
          ['action hover', () => assert.equal(action.background, theme === 'dark' ? 'rgb(93, 72, 73)' : 'rgb(255, 230, 213)')],
          ['active action hover', () => assert.equal(activeAction.background, action.background)],
          ['chat hover', () => assert.equal(chat.background, theme === 'dark' ? 'rgb(81, 88, 122)' : 'rgb(225, 230, 241)')],
          ['active chat hover', () => assert.equal(activeChat.background, theme === 'dark' ? 'rgb(93, 72, 73)' : 'rgb(255, 230, 213)')],
          ['selected menu hover', () => menus.forEach((menu) => {
            assert.ok(menu.normal.hovered && menu.selected.hovered, menu.menu + ' must receive actual pointer input');
            assert.equal(menu.selected.background, menu.normal.background, menu.menu + ' selection must not mask hover');
          })],
          ['onboarding icons', () => onboarding.states.forEach((state) => {
            assert.equal(state.active, state.index);
            assert.equal(state.completed, state.index);
            assert.equal(state.icons.length, 4);
            state.icons.forEach((icon) => assert.ok(icon.loaded && icon.width === 16 && icon.height === 16));
          })],
          ['guide assets', () => { assert.equal(onboarding.features.length, 5); onboarding.features.forEach((icon) => assert.ok(icon.loaded && icon.width > 0 && icon.height > 0)); }],
          ['onboarding bounds', () => assert.ok(onboarding.fits && !onboarding.overflow)],
          ['local design assets', () => assets.icons.forEach((icon) => assert.ok(icon.local && icon.loaded && icon.intrinsic))],
          ['intentional structure', () => assert.ok(assets.headerControls && assets.projectSupport)]
        ];
        for (const [name, check] of checks) {
          try { check(); } catch (error) { failures.push(`${theme} ${width}px ${name}: ${error.message}`); }
        }
      }
    }
  } finally { window.destroy(); }
  assert.equal(failures.length, 0, failures.join('\n'));
  console.log('Figma style checks passed: rounded messages, real hover states including selected rows, loaded Inter weights, all onboarding steps and local guide icons in both themes at 700px/1440px.');
}

verify().then(() => app.exit(0)).catch((error) => { console.error(error); app.exit(1); });
