const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');

/** Load the bundled Settings modal and handlers with isolated, credential-free IPC. */
async function initialize(window) {
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    const isInitialEntry = details.url.includes('/assets/index-') && details.url.endsWith('.js');
    callback({ cancel: isInitialEntry || /^https?:/.test(details.url) });
  });
  await window.loadFile(path.join(__dirname, '../dist/renderer/index.html'));
  await window.webContents.executeJavaScript(`(async () => {
    window.authStatus = { connected: false, accounts: [], authInProgress: false };
    window.authListeners = [];
    window.authCalls = [];
    window.authFails = false;
    window.emitAuthStatus = (status) => {
      window.authStatus = status;
      window.authListeners.forEach((callback) => callback(status));
    };
    window.electronAPI = {
      platform: 'win32',
      getTemplates: async () => [],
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
      getOpenRouterAuthStatus: async () => ({ hasKey: false }),
      getOpenRouterKeyStatus: async () => ({ hasKey: false }),
      getSyncStatus: async () => ({ connected: false }),
      getProviderModelOverrides: async () => ({}),
      getProviderModelCatalog: async () => ({ modelCatalog: { providers: {}, free: [] } }),
      getChatGptStatus: async () => window.authStatus,
      getChatGptModels: async () => [],
      onChatGptStatusChanged: (callback) => window.authListeners.push(callback),
      startChatGptAuth: async (options) => {
        window.authCalls.push(options);
        if (window.authFails) return { success: false, error: 'Test sign-in failure' };
        window.emitAuthStatus({ ...window.authStatus, authInProgress: true });
        return new Promise((resolve) => { window.finishAuth = resolve; });
      },
      cancelChatGptAuth: async () => {
        window.emitAuthStatus({ ...window.authStatus, authInProgress: false });
        window.finishAuth({ success: false, code: 'AUTH_CANCELLED' });
        return { success: true };
      },
      disconnectChatGpt: async () => {
        const status = { ...window.authStatus, connected: false, error: 'Remote revocation was not confirmed.' };
        window.emitAuthStatus(status);
        return { success: true, status };
      }
    };
    const entryScript = document.querySelector('script[type="module"]')?.getAttribute('src');
    if (!entryScript) throw new Error('Missing bundled module entry script');
    await import(entryScript + '?verification');
    for (let i = 0; i < 40 && !window.__actionSightModals; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await window.__actionSightModals.openSettingsModal({ section: 'chatgpt' });
    await new Promise((resolve) => setTimeout(resolve, 20));
  })()`);
}

/** Exercise actual click handlers, account options and status transitions in both themes. */
async function verify() {
  await app.whenReady();
  const window = new BrowserWindow({ show: false, width: 1100, height: 900,
    webPreferences: { contextIsolation: false, nodeIntegration: false, partition: `chatgpt-auth-ui-${process.pid}` } });
  try {
    await initialize(window);
    for (const theme of ['light', 'dark']) {
      for (const width of [700, 1200]) {
        window.setSize(width, 900);
        const result = await window.webContents.executeJavaScript(`(async () => {
          const tick = () => new Promise((resolve) => setTimeout(resolve, 10));
          document.documentElement.dataset.theme = ${JSON.stringify(theme)};
          window.emitAuthStatus({ connected: false, accounts: [], authInProgress: false });
          await tick();
          const connect = document.getElementById('connectChatGptBtn');
          const cancel = document.getElementById('cancelChatGptAuthBtn');
          connect.click();
          await tick();
          const pending = connect.disabled && cancel.style.display !== 'none';
          cancel.click();
          await tick();
          const cancelled = !connect.disabled && cancel.style.display === 'none';
          window.authFails = true;
          connect.click();
          await tick();
          const failureVisible = document.getElementById('notification-banner')?.textContent.includes('Test sign-in failure');
          window.authFails = false;
          const status = {
            connected: true, email: 'tester@example.com', hasPlanUse: true, activeAccountId: 'account-one',
            accounts: [{ id: 'account-one', label: 'tester@example.com (Account 1)' }, { id: 'account-two', label: 'tester@example.com (Account 2)' }]
          };
          window.emitAuthStatus(status);
          await tick();
          const accountVisible = document.getElementById('chatGptAccountEmail').textContent === 'Account: t*****@example.com';
          const select = document.getElementById('chatGptAccountSelect');
          const accountOptionMasked = select.options[0]?.textContent === 't*****@example.com (Account 1)';
          select.value = 'account-two';
          select.dispatchEvent(new Event('change', { bubbles: true }));
          await tick();
          document.getElementById('reconnectChatGptBtn').click();
          await tick();
          const selectedAccount = window.authCalls.at(-1).accountId;
          window.emitAuthStatus(status);
          window.finishAuth({ success: true, status });
          await tick();
          document.getElementById('addChatGptAccountBtn').click();
          await tick();
          const addingAccount = window.authCalls.at(-1).newAccount;
          window.emitAuthStatus({ ...status, hasPlanUse: false });
          window.finishAuth({ success: true, status: { ...status, hasPlanUse: false } });
          await tick();
          const permissionVisible = document.getElementById('chatGptStatusText').textContent.includes('reconnect to enable');
          window.emitAuthStatus({ ...status, disconnecting: true });
          await tick();
          const signingOut = document.getElementById('reconnectChatGptBtn').disabled && cancel.style.display === 'none';
          window.emitAuthStatus(status);
          await tick();
          document.getElementById('disconnectChatGptBtn').click();
          await tick();
          const revocationVisible = document.getElementById('notification-banner')?.textContent.includes('Remote revocation was not confirmed');
          return { pending, cancelled, failureVisible, accountVisible, accountOptionMasked, selectedAccount, addingAccount, permissionVisible, signingOut, revocationVisible };
        })()`);
        for (const key of ['pending', 'cancelled', 'failureVisible', 'accountVisible', 'accountOptionMasked', 'addingAccount', 'permissionVisible', 'signingOut', 'revocationVisible']) {
          assert.equal(result[key], true, `${theme} ${width}px: ${key}`);
        }
        assert.equal(result.selectedAccount, 'account-two');
      }
    }
    console.log('ChatGPT Settings UI passed: pending/cancel, errors, saved accounts, add account, identity-only grant and revocation notice in both themes at 700px/1200px.');
  } finally { window.destroy(); }
}

verify().then(() => app.exit(0)).catch((error) => { console.error(error); app.exit(1); });
