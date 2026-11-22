const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/** Load the actual Settings modal and handlers with isolated, credential-free IPC. */
async function initialize(window) {
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: details.url.endsWith('/app.js') || /^https?:/.test(details.url) });
  });
  await window.loadFile(path.join(__dirname, '../src/renderer/index.html'));
  const markup = fs.readFileSync(path.join(__dirname, '../src/renderer/modals/settings-modal.html'), 'utf8');
  await window.webContents.executeJavaScript(`(async () => {
    document.getElementById('modalRoot').insertAdjacentHTML('beforeend', ${JSON.stringify(markup)});
    window.authStatus = { connected: false, accounts: [], authInProgress: false };
    window.authListeners = [];
    window.authCalls = [];
    window.authFails = false;
    window.emitAuthStatus = (status) => {
      window.authStatus = status;
      window.authListeners.forEach((callback) => callback(status));
    };
    window.electronAPI = {
      getHotkey: async () => 'Control+Space',
      getLaunchAtLogin: async () => ({ enabled: false }),
      getAppTheme: async () => 'light',
      getOpenRouterAuthStatus: async () => ({ hasKey: false }),
      getOpenRouterKeyStatus: async () => ({ hasKey: false }),
      getSyncStatus: async () => ({ connected: false }),
      getProviderModelOverrides: async () => ({}),
      getProviderModelCatalog: async () => ({ modelCatalog: { providers: {}, free: [] } }),
      getChatGptStatus: async () => window.authStatus,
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
    const settings = await import('./modules/modals/settings-modal.js');
    settings.setupSettingsModalListeners();
    await settings.openSettingsModal({ section: 'chatgpt' });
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
          document.documentElement.dataset.theme = ${JSON.stringify(theme)};
          window.emitAuthStatus({ connected: false, accounts: [], authInProgress: false });
          const connect = document.getElementById('connectChatGptBtn');
          const cancel = document.getElementById('cancelChatGptAuthBtn');
          connect.click();
          await Promise.resolve();
          const pending = connect.disabled && cancel.style.display !== 'none';
          cancel.click();
          await new Promise((resolve) => setTimeout(resolve, 10));
          const cancelled = !connect.disabled && cancel.style.display === 'none';
          window.authFails = true;
          connect.click();
          await new Promise((resolve) => setTimeout(resolve, 10));
          const failureVisible = document.getElementById('notification-banner')?.textContent.includes('Test sign-in failure');
          window.authFails = false;
          const status = {
            connected: true, email: 'tester@example.com', hasPlanUse: true, activeAccountId: 'account-one',
            accounts: [{ id: 'account-one', label: 'tester@example.com (Account 1)' }, { id: 'account-two', label: 'tester@example.com (Account 2)' }]
          };
          window.emitAuthStatus(status);
          const accountVisible = document.getElementById('chatGptAccountEmail').textContent === 'Account: t*****@example.com';
          const select = document.getElementById('chatGptAccountSelect');
          const accountOptionMasked = select.options[0]?.textContent === 't*****@example.com (Account 1)';
          select.value = 'account-two';
          document.getElementById('reconnectChatGptBtn').click();
          await Promise.resolve();
          const selectedAccount = window.authCalls.at(-1).accountId;
          window.emitAuthStatus(status);
          window.finishAuth({ success: true, status });
          await Promise.resolve();
          document.getElementById('addChatGptAccountBtn').click();
          await Promise.resolve();
          const addingAccount = window.authCalls.at(-1).newAccount;
          window.emitAuthStatus({ ...status, hasPlanUse: false });
          window.finishAuth({ success: true, status: { ...status, hasPlanUse: false } });
          await new Promise((resolve) => setTimeout(resolve, 10));
          const permissionVisible = document.getElementById('chatGptStatusText').textContent.includes('reconnect to enable');
          window.emitAuthStatus({ ...status, disconnecting: true });
          const signingOut = document.getElementById('reconnectChatGptBtn').disabled && cancel.style.display === 'none';
          window.emitAuthStatus(status);
          document.getElementById('disconnectChatGptBtn').click();
          await new Promise((resolve) => setTimeout(resolve, 10));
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
