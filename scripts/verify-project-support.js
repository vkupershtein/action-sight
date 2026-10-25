const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/** Load production markup with isolated IPC and actual support event handlers. */
async function initialize(window) {
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: details.url.endsWith('/app.js') || /^https?:/.test(details.url) });
  });
  await window.loadFile(path.join(__dirname, '../src/renderer/index.html'));
  const partials = ['settings-modal', 'onboarding'].map((name) =>
    fs.readFileSync(path.join(__dirname, '../src/renderer/modals', `${name}.html`), 'utf8')
  ).join('\n');
  await window.webContents.executeJavaScript(`(async () => {
    document.getElementById('modalRoot').insertAdjacentHTML('beforeend', ${JSON.stringify(partials)});
    window.supportCalls = 0;
    window.supportFails = false;
    window.finished = 0;
    window.electronAPI = {
      getSupportCheckoutUrl: async () => 'https://polar.sh/checkout/project-support',
      openProjectSupport: async () => {
        window.supportCalls += 1;
        return { success: !window.supportFails, error: 'Browser unavailable' };
      },
      getHotkey: async () => 'Control+Space',
      getLaunchAtLogin: async () => ({ enabled: false }),
      getAppTheme: async () => 'light',
      getOpenRouterAuthStatus: async () => ({ hasKey: true }),
      getOpenRouterKeyStatus: async () => ({ hasKey: true }),
      getSyncStatus: async () => ({ connected: false }),
      getProviderModelOverrides: async () => ({}),
      getProviderModelCatalog: async () => ({ modelCatalog: { providers: {}, free: [] } }),
      checkAccessibilityPermission: async () => { window.finished += 1; },
      setOnboardingSeen: async () => {},
      onShowOnboarding: (callback) => { window.showOnboarding = callback; }
    };
    const settings = await import('./modules/modals/settings-modal.js');
    const { MainWindowEventBinder } = await import('./modules/main-window/main-window-event-binder.js');
    const { MainWindowRenderer } = await import('./modules/main-window/main-window-renderer.js');
    const { showNotification } = await import('./modules/notifications.js');
    settings.setupSettingsModalListeners();
    const binder = new MainWindowEventBinder({ windowRef: window, documentRef: document, electronAPI: window.electronAPI });
    binder.bindNavigationListeners({ openSettingsModal: settings.openSettingsModal, showNotification });
    binder.bindOnboardingListeners({ showNotification, formatHotkeyForDisplay: (value) => value });
    window.copiedMessages = [];
    window.editedMessages = [];
    binder.bindChatActionListeners({
      showNotification,
      copyMessage: (id) => window.copiedMessages.push(id),
      toggleMessageEdit: (id) => window.editedMessages.push(id)
    });
    const renderer = new MainWindowRenderer({ documentRef: document });
    window.renderSupportMessages = () => renderer.renderChatView({
      hasMessages: true,
      messages: [
        { id: 'user', role: 'user', content: 'A user message' },
        { id: 'answer-one', role: 'assistant', content: 'The first assistant response.' },
        { id: 'status', role: 'status', content: 'A transient status' },
        { id: 'answer-two', role: 'assistant', content: 'The second assistant response.' }
      ]
    });
    window.openSupportSettings = () => settings.openSettingsModal({ section: 'support' });
  })()`);
}

/** Verify actual hover visibility, right alignment and delegated assistant message actions. */
async function verifyMessageSupport(window) {
  await window.webContents.executeJavaScript('window.renderSupportMessages()');
  window.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
  await window.webContents.executeJavaScript('new Promise((resolve) => setTimeout(resolve, 180))');
  const initial = await window.webContents.executeJavaScript(`(() => {
    const message = document.querySelector('.chat-msg.assistant');
    const rect = message.querySelector('.chat-msg-body').getBoundingClientRect();
    return {
      count: document.querySelectorAll('.chat-msg.assistant .msg-support-btn').length,
      otherRoles: document.querySelectorAll('.chat-msg.user .msg-support-btn, .chat-msg.status .msg-support-btn').length,
      opacity: getComputedStyle(message.querySelector('.chat-msg-toolbar')).opacity,
      x: Math.round(rect.left + 20),
      y: Math.round(rect.top + rect.height / 2)
    };
  })()`);
  assert.equal(initial.count, 2);
  assert.equal(initial.otherRoles, 0);
  assert.equal(initial.opacity, '0');
  window.webContents.sendInputEvent({ type: 'mouseMove', x: initial.x, y: initial.y });
  await window.webContents.executeJavaScript('new Promise((resolve) => setTimeout(resolve, 180))');
  const hovered = await window.webContents.executeJavaScript(`(async () => {
    const message = document.querySelector('.chat-msg.assistant');
    const toolbar = message.querySelector('.chat-msg-toolbar');
    const support = message.querySelector('.msg-support-btn');
    const edit = message.querySelector('.msg-edit-btn');
    const copy = message.querySelector('.msg-copy-btn');
    const before = window.supportCalls;
    const result = {
      hovered: message.matches(':hover'),
      opacity: getComputedStyle(toolbar).opacity,
      rightGap: toolbar.getBoundingClientRect().right - support.getBoundingClientRect().right,
      copyOnLeft: copy.getBoundingClientRect().right < support.getBoundingClientRect().left,
      label: support.textContent,
      otherOpacity: getComputedStyle(document.querySelectorAll('.chat-msg.assistant .chat-msg-toolbar')[1]).opacity
    };
    support.click();
    copy.click();
    edit.click();
    await Promise.resolve();
    result.calls = window.supportCalls - before;
    result.copied = window.copiedMessages.at(-1);
    result.edited = window.editedMessages.at(-1);
    return result;
  })()`);
  assert.equal(hovered.hovered, true);
  assert.equal(hovered.opacity, '1');
  assert.equal(hovered.otherOpacity, '0');
  assert.ok(Math.abs(hovered.rightGap) < 1);
  assert.equal(hovered.copyOnLeft, true);
  assert.equal(hovered.label, 'Support the Project');
  assert.equal(hovered.calls, 1);
  assert.equal(hovered.copied, 'answer-one');
  assert.equal(hovered.edited, 'answer-one');
}

/** Exercise each support entry point and optional onboarding in the production renderer. */
async function verify() {
  await app.whenReady();
  const window = new BrowserWindow({
    width: 1200,
    height: 850,
    show: false,
    webPreferences: { partition: 'project-support-verification', offscreen: true, backgroundThrottling: false }
  });
  try {
    await initialize(window);
    for (const theme of ['light', 'dark']) {
      for (const width of [700, 1200]) {
        window.setSize(width, 850);
        const result = await window.webContents.executeJavaScript(`(async () => {
          document.documentElement.dataset.theme = ${JSON.stringify(theme)};
          const initialCalls = window.supportCalls;
          document.getElementById('supportProjectPill').click();
          await window.openSupportSettings();
          document.getElementById('supportProjectBtn').click();
          document.getElementById('closeSettingsModal').click();
          await window.showOnboarding({ hotkey: 'Control+Space' });
          document.querySelectorAll('.step-nav-item')[3].click();
          const overlay = document.getElementById('onboardingOverlay');
          document.getElementById('onboardingSupportProjectBtn').click();
          await new Promise((resolve) => setTimeout(resolve, 30));
          const finish = document.getElementById('onboardingGotItBtn');
          const support = document.getElementById('onboardingSupportProjectBtn');
          const finishStyle = getComputedStyle(finish);
          const supportStyle = getComputedStyle(support);
          const result = {
            calls: window.supportCalls - initialCalls,
            staysOpen: overlay.classList.contains('active'),
            finishVisible: finishStyle.display !== 'none' && !finish.disabled,
            equalProminence: finishStyle.fontSize === supportStyle.fontSize && finishStyle.color === supportStyle.color,
            checkoutLink: support.tagName === 'A' && support.href === 'https://polar.sh/checkout/project-support',
            checkoutVisible: support.getBoundingClientRect().height > 0 && supportStyle.visibility === 'visible',
            obsoleteControls: Boolean(document.querySelector('#licenseKeyInput, #licenseStatusPill, #onboardingActivateLicenseBtn')),
            supportLabel: document.getElementById('supportProjectPill').textContent.trim(),
            forbiddenCopy: /donation|free trial|activate license|get license/i.test(document.body.innerText),
            finishedBefore: window.finished
          };
          finish.click();
          await Promise.resolve();
          result.finishedAfter = window.finished;
          result.closed = !overlay.classList.contains('active');
          return result;
        })()`);
        assert.equal(result.calls, 3);
        assert.equal(result.staysOpen, true);
        assert.equal(result.finishVisible, true);
        assert.equal(result.equalProminence, true);
        assert.equal(result.checkoutLink, true, 'Onboarding must include a real link to the configured checkout page');
        assert.equal(result.checkoutVisible, true, 'The onboarding checkout link must be visible');
        assert.equal(result.obsoleteControls, false);
        assert.match(result.supportLabel, /Support the Project/);
        assert.equal(result.forbiddenCopy, false);
        assert.equal(result.finishedAfter, result.finishedBefore + 1);
        assert.equal(result.closed, true);
        await verifyMessageSupport(window);
      }
    }
    const errorText = await window.webContents.executeJavaScript(`(async () => {
      window.supportFails = true;
      document.getElementById('supportProjectPill').click();
      await new Promise((resolve) => setTimeout(resolve, 30));
      return document.getElementById('notification-banner')?.textContent;
    })()`);
    assert.match(errorText, /Browser unavailable/);
    console.log('Project support renderer checks passed: all entry points, assistant message hover/alignment/actions, both themes, two widths, optional completion and browser errors.');
  } finally {
    window.destroy();
  }
}

verify().then(() => app.exit(0)).catch((error) => {
  console.error(error);
  app.exit(1);
});
