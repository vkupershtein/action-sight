const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');

/** Let Chromium process layout and input in the hidden window. */
async function settle(window) {
  await window.webContents.executeJavaScript('new Promise((resolve) => setTimeout(resolve, 100))');
}

/** Load bundled production markup and controllers with isolated history and model fixtures. */
async function initialize(window) {
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    const isInitialEntry = details.url.includes('/assets/index-') && details.url.endsWith('.js');
    callback({ cancel: isInitialEntry || /^https?:/.test(details.url) });
  });
  await window.loadFile(path.join(__dirname, '../dist/renderer/index.html'));
  await window.webContents.executeJavaScript(`(async () => {
    window.uiErrors = [];
    window.addEventListener('error', (event) => window.uiErrors.push(event.message));
    window.historyRows = [
      { id: 'recent', title: 'Recent conversation', template_name: 'Chat', model: 'chatgpt:gpt-5.4', latest_time: '2026-10-28T12:00:00Z' },
      { id: 'match', title: 'Search match', template_name: 'Chat', model: 'test', latest_time: '2026-10-27T12:00:00Z' }
    ];
    window.templatesList = [
      { id: 1, name: 'Chat', prompt: '{{input}}' },
      { id: 2, name: 'Summarize', prompt: 'Summarize: {{input}}' }
    ];
    window.chatGptStatus = { connected: false, accounts: [] };
    window.chatGptModels = [];
    window.savedOverrides = {};
    window.electronAPI = {
      platform: 'win32',
      getTemplates: async () => window.templatesList,
      updateTemplate: async (id, patch) => {
        window.templatesList = window.templatesList.map((item) => (
          item.id === id ? { ...item, ...patch } : item
        ));
        return { success: true };
      },
      getDefaultTemplateId: async () => '',
      getLlmSettings: async () => ({ selectedModel: 'openrouter/free' }),
      getAppVersion: async () => '1.3.2',
      checkOnboarding: async () => ({ onboardingShown: true }),
      getPromptTemplateCatalog: async () => ({ templates: [], categories: [] }),
      getSupportUrl: async () => 'https://buymeacoffee.com/fixture',
      getConversationsCount: async () => window.historyRows.length,
      getConversationsMetadata: async () => window.historyRows,
      searchInteractions: async () => ({ interactions: [{
        id: 2, conversation_id: 'match', title: 'Search match', template_name: 'Chat', model: 'test',
        created_at: '2026-10-27T12:00:00Z', turn_index: 1
      }] }),
      getHotkey: async () => 'Control+Space',
      getLaunchAtLogin: async () => ({ enabled: false }),
      getAppTheme: async () => 'light',
      getOpenRouterAuthStatus: async () => ({ hasKey: false }),
      getOpenRouterKeyStatus: async () => ({ hasKey: false }),
      getSyncStatus: async () => ({ connected: false }),
      getChatGptStatus: async () => window.chatGptStatus,
      getChatGptModels: async () => window.chatGptModels,
      onChatGptStatusChanged: (callback) => { window.changeChatGptStatus = callback; },
      getProviderModelOverrides: async () => window.savedOverrides,
      getProviderModelCatalog: async () => ({ source: 'api', modelCatalog: { providers: {
        openai: Array.from({ length: 24 }, (_, index) => ({ id: 'openai/test-' + index, created: 1700000000 }))
      }, free: [] } }),
      setProviderModelOverride: async (provider, model) => {
        window.savedOverrides[provider] = model;
        return { success: true, overrides: { ...window.savedOverrides } };
      }
    };
    const entryScript = document.querySelector('script[type="module"]')?.getAttribute('src');
    if (!entryScript) throw new Error('Missing bundled module entry script');
    await import(entryScript + '?verification');
    for (let i = 0; i < 40 && (!window.__actionSightApp || !window.__actionSightModals); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    window.workspaceStore = window.__actionSightApp.workspaceStore;
    window.settings = window.__actionSightModals;
    await window.workspaceStore.getState().refreshTemplates();
    await window.workspaceStore.getState().refreshHistoryList('');
  })()`);
  await settle(window);
}

/** Exercise typing, the close button and Escape through actual navigation listeners. */
async function verifyHistory(window) {
  return window.webContents.executeJavaScript(`(async () => {
    const results = [];
    for (const dismissal of ['close', 'escape', 'erase']) {
      document.getElementById('sidebarHistorySearchBtn').click();
      await new Promise((resolve) => setTimeout(resolve, 20));
      const input = document.getElementById('railHistorySearchInput');
      input.value = 'match';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));
      const filtered = window.workspaceStore.getState().historyConversations.map((row) => row.id);
      if (dismissal === 'close') document.getElementById('chatSearchCloseBtn').click();
      if (dismissal === 'escape') input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      if (dismissal === 'erase') {
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await new Promise((resolve) => setTimeout(resolve, 30));
      const st = window.workspaceStore.getState();
      results.push({ dismissal, filtered, restored: st.historyConversations.map((row) => row.id),
        rendered: [...document.querySelectorAll('#railHistoryList .history-item')].map((row) => row.dataset.conversationId),
        query: st.activeHistoryQuery, value: input.value,
        hidden: document.getElementById('chatSearchInlineWrap').classList.contains('hidden') });
    }
    return { results, errors: window.uiErrors };
  })()`);
}

/** Ensure responses started before closing search cannot replace or append to recent chats. */
async function verifyHistoryRequests(window) {
  return window.webContents.executeJavaScript(`(async () => {
    const results = [];
    const search = window.electronAPI.searchInteractions;
    for (const operation of ['refresh', 'pagination']) {
      await window.workspaceStore.getState().refreshHistoryList('match');
      let release;
      let started;
      const began = new Promise((resolve) => { started = resolve; });
      window.electronAPI.searchInteractions = () => {
        started();
        return new Promise((resolve) => { release = resolve; });
      };
      window.workspaceStore.getState().setHistoryHasMore(true);
      const request = operation === 'refresh'
        ? window.workspaceStore.getState().refreshHistoryList('match') : window.workspaceStore.getState().loadMoreHistory();
      await began;
      await window.workspaceStore.getState().closeInlineSearch();
      await new Promise((resolve) => setTimeout(resolve, 20));
      const restoredBeforeResponse = window.workspaceStore.getState().historyConversations.map((row) => row.id);
      release({ interactions: [{ id: 3, conversation_id: 'stale', title: 'Stale search result',
        created_at: '2026-10-26T12:00:00Z', template_name: 'Chat', model: 'test' }] });
      await request;
      await new Promise((resolve) => setTimeout(resolve, 20));
      const st = window.workspaceStore.getState();
      results.push({ operation, restoredBeforeResponse,
        restoredAfterResponse: st.historyConversations.map((row) => row.id),
        rendered: [...document.querySelectorAll('#railHistoryList .history-item')].map((row) => row.dataset.conversationId),
        query: st.activeHistoryQuery, offset: st.historyPageOffset,
        loading: st.historyLoading });
      window.electronAPI.searchInteractions = search;
    }
    await window.workspaceStore.getState().refreshHistoryList('');
    return results;
  })()`);
}

/** Scroll the actual model menu with mouse-wheel input and select its final option. */
async function verifyModels(window) {
  await window.webContents.executeJavaScript(`(async () => {
    await window.settings.openSettingsModal({ section: 'provider-models' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    document.querySelector('[data-provider-picker="openai"]').scrollIntoView({ block: 'center' });
  })()`);
  await settle(window);
  await window.webContents.executeJavaScript('document.querySelector(\'[data-provider-picker="openai"]\').click()');
  await settle(window);
  const before = await window.webContents.executeJavaScript(`(() => {
    const grid = document.getElementById('providerModelPopoverGrid');
    const rect = document.getElementById('providerModelPickerPopover').getBoundingClientRect();
    return { client: grid.clientHeight, scroll: grid.scrollHeight, x: Math.round(rect.left + 50), y: Math.round(rect.top + 120) };
  })()`);
  window.webContents.sendInputEvent({ type: 'mouseMove', x: before.x, y: before.y });
  window.webContents.sendInputEvent({ type: 'mouseWheel', x: before.x, y: before.y, deltaY: -3000, deltaX: 0 });
  await settle(window);
  const after = await window.webContents.executeJavaScript(`(() => {
    const grid = document.getElementById('providerModelPopoverGrid');
    const last = grid.lastElementChild.getBoundingClientRect();
    const popover = document.getElementById('providerModelPickerPopover').getBoundingClientRect();
    const x = Math.round(last.left + last.width / 2);
    const y = Math.round(last.top + last.height / 2);
    return { top: grid.scrollTop, visible: last.top >= popover.top && last.bottom <= popover.bottom,
      hittable: grid.lastElementChild.contains(document.elementFromPoint(x, y)), x, y };
  })()`);
  if (after.visible && after.hittable) {
    window.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', x: after.x, y: after.y, clickCount: 1 });
    window.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', x: after.x, y: after.y, clickCount: 1 });
    await settle(window);
  }
  const selected = await window.webContents.executeJavaScript('window.savedOverrides.openai');
  await window.webContents.executeJavaScript('window.settings.closeSettingsModal()');
  return { before, after, selected };
}

/** Check cleanup controls stay on two deliberate rows when custom dates are enabled. */
async function verifyCleanupLayout(window) {
  return window.webContents.executeJavaScript(`(async () => {
    await window.settings.openSettingsModal({ section: 'history-cleanup' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const preset = document.getElementById('settingsHistoryBulkPreset');
    const preview = document.getElementById('settingsHistoryBulkPreviewBtn');
    const from = document.getElementById('settingsHistoryBulkFromDate');
    const to = document.getElementById('settingsHistoryBulkToDate');
    const results = [];
    for (const value of ['older-30d', 'older-180d', '30d', 'custom', '7d']) {
      preset.value = value;
      preset.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 10));
      const section = preset.closest('.settings-section');
      section.scrollIntoView({ block: 'end' });
      const rects = [preset, preview, from, to].map((element) => {
        const rect = element.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, height: rect.height };
      });
      results.push({ value, rects, right: section.getBoundingClientRect().right });
    }
    await window.settings.closeSettingsModal();
    return results;
  })()`);
}

/** Report history, model menu and cleanup regressions in both production themes and sizes. */
async function verify() {
  await app.whenReady();
  const window = new BrowserWindow({ show: false, width: 1100, height: 900,
    webPreferences: { contextIsolation: false, nodeIntegration: false, offscreen: true,
      backgroundThrottling: false, partition: `history-settings-ui-${process.pid}` } });
  const failures = [];
  try {
    await initialize(window);
    for (const theme of ['light', 'dark']) {
      for (const width of [700, 1200]) {
        window.setSize(width, 900);
        await window.webContents.executeJavaScript(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
        const history = await verifyHistory(window);
        const historyRequests = await verifyHistoryRequests(window);
        const models = await verifyModels(window);
        const cleanup = await verifyCleanupLayout(window);
        const staleUi = await window.webContents.executeJavaScript(`(async () => {
          const beforeModelMeta = document.querySelector('#railHistoryList .history-item[data-conversation-id="recent"] .history-item-meta')?.textContent || '';
          window.chatGptStatus = { connected: true, hasPlanUse: true, activeAccountId: 'acct-1' };
          window.chatGptModels = [{ slug: 'gpt-5.4', displayName: 'GPT-5.4' }];
          await window.changeChatGptStatus();
          await new Promise((resolve) => setTimeout(resolve, 40));
          const afterModelMeta = document.querySelector('#railHistoryList .history-item[data-conversation-id="recent"] .history-item-meta')?.textContent || '';

          const summarizeItem = [...document.querySelectorAll('#toolsList .tool-item')].find(
            (row) => row.querySelector('.tool-item-name')?.textContent === 'Summarize'
          );
          if (!summarizeItem) {
            throw new Error('Missing Summarize tool item: ' + JSON.stringify([...document.querySelectorAll('#toolsList .tool-item-name')].map((el) => el.textContent)));
          }
          summarizeItem.click();
          await new Promise((resolve) => setTimeout(resolve, 60));
          const titleBeforeRename = document.getElementById('activeChatTitle')?.textContent || '';
          const summarizeTool = window.workspaceStore.getState().templates.find((item) => item.id === 2);
          window.__actionSightModals.openEditTemplateModal(summarizeTool);
          await new Promise((resolve) => setTimeout(resolve, 20));
          const nameInput = document.getElementById('templateName');
          nameInput.value = 'TL;DR';
          nameInput.dispatchEvent(new Event('input', { bubbles: true }));
          document.getElementById('templateSubmitBtn')?.click();
          await new Promise((resolve) => setTimeout(resolve, 50));
          const titleAfterRename = document.getElementById('activeChatTitle')?.textContent || '';
          window.chatGptStatus = { connected: false, accounts: [] };
          window.chatGptModels = [];
          await window.changeChatGptStatus();
          window.templatesList = [
            { id: 1, name: 'Chat', prompt: '{{input}}' },
            { id: 2, name: 'Summarize', prompt: 'Summarize: {{input}}' }
          ];
          await window.workspaceStore.getState().refreshTemplates();
          const chatItem = [...document.querySelectorAll('#toolsList .tool-item')].find(
            (row) => row.querySelector('.tool-item-name')?.textContent === 'Chat'
          );
          chatItem?.click();
          await new Promise((resolve) => setTimeout(resolve, 20));
          return { beforeModelMeta, afterModelMeta, titleBeforeRename, titleAfterRename };
        })()`);
        try {
          assert.ok(staleUi.beforeModelMeta.includes('gpt-5.4') && !staleUi.beforeModelMeta.includes('GPT-5.4'), 'Initial history meta should show raw slug before discovery');
          assert.ok(staleUi.afterModelMeta.includes('GPT-5.4'), 'Sidebar history meta must update after ChatGPT model discovery');
          assert.equal(staleUi.titleBeforeRename, 'Summarize');
          assert.equal(staleUi.titleAfterRename, 'TL;DR', 'WorkspaceHeader title must update when active action is renamed');
        } catch (error) { failures.push(`${theme} ${width}px staleUi: ${error.message}; ${JSON.stringify(staleUi)}`); }
        try {
          for (const { value, rects: [preset, preview, from, to], right } of cleanup) {
            assert.ok(Math.abs(preset.top - preview.top) < 1, 'cleanup preset and Preview must share a row');
            if (value === 'custom') {
              assert.ok(from.height > 0 && to.height > 0, 'custom date fields must be visible');
              assert.ok(from.top > preset.bottom && to.top > preview.bottom, 'both custom dates must be below the controls');
              assert.ok(Math.abs(from.top - to.top) < 1, 'custom dates must share a row');
              assert.ok(from.right <= to.left && to.right <= right, 'custom dates must fit without overlapping');
            } else {
              assert.equal(from.height + to.height, 0, 'preset periods must hide custom dates');
            }
          }
        } catch (error) { failures.push(`${theme} ${width}px cleanup: ${error.message}`); }
        try {
          for (const result of history.results) {
            assert.deepEqual(result.filtered, ['match']);
            assert.deepEqual(result.restored, ['recent', 'match'], result.dismissal + ' must restore recent history');
            assert.deepEqual(result.rendered, ['recent', 'match']);
            assert.equal(result.query, '');
            assert.equal(result.value, '');
            assert.equal(result.hidden, result.dismissal !== 'erase');
          }
          assert.deepEqual(history.errors, []);
        } catch (error) { failures.push(`${theme} ${width}px history: ${error.message}; errors=${JSON.stringify(history.errors)}`); }
        try {
          for (const result of historyRequests) {
            assert.deepEqual(result.restoredBeforeResponse, ['recent', 'match']);
            assert.deepEqual(result.restoredAfterResponse, ['recent', 'match'], result.operation + ' response must not restore stale search results');
            assert.deepEqual(result.rendered, ['recent', 'match']);
            assert.equal(result.query, '');
            assert.equal(result.offset, 0);
            assert.equal(result.loading, false);
          }
        } catch (error) { failures.push(`${theme} ${width}px delayed history: ${error.message}`); }
        try {
          assert.ok(models.before.scroll > models.before.client, 'model list must have a scrollable viewport');
          assert.ok(models.after.top > 0, 'wheel must scroll model options');
          assert.ok(models.after.visible && models.after.hittable, 'last model must be visible and clickable');
          assert.equal(models.selected, 'openai/test-23');
        } catch (error) { failures.push(`${theme} ${width}px models: ${error.message}; ${JSON.stringify(models)}`); }
      }
    }
  } finally { window.destroy(); }
  assert.equal(failures.length, 0, failures.join('\n'));
  console.log('History and Settings UI passed: history restoration, delayed responses, model menu scrolling and custom cleanup rows in both themes at 700px/1200px.');
}

verify().then(() => app.exit(0)).catch((error) => { console.error(error); app.exit(1); });
