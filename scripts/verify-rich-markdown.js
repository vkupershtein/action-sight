const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * Create a temporary preload script that exposes a mock electronAPI via contextBridge.
 * @returns {string}
 */
function createMockPreloadFile() {
  const preloadPath = path.join(os.tmpdir(), `actionsight-rich-md-preload-${process.pid}.js`);
  const content = `
    const { contextBridge } = require('electron');
    contextBridge.exposeInMainWorld('electronAPI', {
      platform: 'win32',
      getTemplates: async () => [{ id: 1, name: 'Chat', prompt: '{{input}}' }],
      getDefaultTemplateId: async () => '',
      getConversationsCount: async () => 0,
      getConversationsMetadata: async () => [],
      getLlmSettings: async () => ({ selectedModel: 'openrouter/free' }),
      getAppVersion: async () => '1.3.12',
      checkOnboarding: async () => ({ onboardingShown: true }),
      getPromptTemplateCatalog: async () => ({ templates: [], categories: [] }),
      getChatGptStatus: async () => ({ connected: false, accounts: [] }),
      getChatGptModels: async () => [],
      getSupportUrl: async () => '',
      getHotkey: async () => 'Control+Space',
      getLaunchAtLogin: async () => ({ enabled: false }),
      getAppTheme: async () => 'light',
      setAppTheme: async () => ({ success: true }),
      getOpenRouterAuthStatus: async () => ({ hasKey: true }),
      getOpenRouterKeyStatus: async () => ({ hasKey: true }),
      getSyncStatus: async () => ({ connected: false }),
      getProviderModelOverrides: async () => ({}),
      getProviderModelCatalog: async () => ({ modelCatalog: { providers: {}, free: [] } }),
      setOnboardingSeen: async () => {},
      onShowOnboarding: () => {}
    });
  `;
  fs.writeFileSync(preloadPath, content, 'utf8');
  return preloadPath;
}

/**
 * Load bundled production markup and inject rich markdown test fixtures.
 * @param {import('electron').BrowserWindow} window - Target hidden browser window.
 * @param {string[]} externalRequests - Collector for any external HTTP/HTTPS requests.
 * @param {string[]} consoleErrors - Collector for console error messages.
 */
async function initialize(window, externalRequests, consoleErrors) {
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    if (/^https?:/.test(details.url)) {
      externalRequests.push(details.url);
      callback({ cancel: true });
      return;
    }
    callback({ cancel: false });
  });

  window.webContents.on('console-message', (_event, level, message) => {
    if (level >= 3) {
      consoleErrors.push(message);
    }
  });
  window.webContents.session.webRequest.onErrorOccurred((details) => {
    consoleErrors.push(`NET_ERR: ${details.url} -> ${details.error}`);
  });

  await window.loadFile(path.join(__dirname, '../dist/renderer/index.html'));
  await window.webContents.executeJavaScript(`(async () => {
    for (let i = 0; i < 40 && !window.__actionSightApp; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    if (!window.__actionSightApp) {
      throw new Error('window.__actionSightApp did not initialize');
    }
    const chatStore = window.__actionSightApp.chatSessionStore;
    const richAssistantMarkdown = [
      'Inline math $E = mc^2$ and block:',
      '',
      '$$',
      '\\\\int_0^\\\\infty e^{-x} dx = 1',
      '$$',
      '',
      '\`\`\`mermaid',
      'graph TD',
      '  A[Start] --> B[End]',
      '\`\`\`',
      '',
      '\`\`\`html',
      '<div style="padding:8px;color:#ff822e">Hello Preview</div>',
      '\`\`\`',
      '',
      '\`\`\`svg',
      '<svg width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="15" fill="#ff822e"/></svg>',
      '\`\`\`',
      '',
      '\`\`\`mermaid',
      'graph LR',
      '  X -->'
    ].join('\\n');

    chatStore.getState().setDetailMessages([
      { id: 'user-1', role: 'user', content: 'Show math, diagram, and previews.', timestampIso: '2026-12-21T12:00:00Z' },
      { id: 'assistant-1', role: 'assistant', content: richAssistantMarkdown, timestampIso: '2026-12-21T12:00:05Z' }
    ]);
  })()`);
}

/**
 * Verify KaTeX, Mermaid, and sandboxed HTML/SVG previews in a specific theme.
 * @param {import('electron').BrowserWindow} window - Target hidden browser window.
 * @param {'light' | 'dark'} theme - Theme to verify.
 */
async function verifyTheme(window, theme) {
  await window.webContents.executeJavaScript(`(async () => {
    window.__actionSightApp.workspaceStore.setState({ theme: '${theme}' });
    document.documentElement.dataset.theme = '${theme}';
    for (let i = 0; i < 60; i += 1) {
      const svg = document.querySelector('.rich-mermaid-canvas svg');
      if (svg) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  })()`);

  const state = await window.webContents.executeJavaScript(`(() => {
    const katexInline = document.querySelectorAll('.katex-inline-wrapper .katex').length;
    const katexBlock = document.querySelectorAll('.katex-block-wrapper .katex-display').length;
    const mermaidSvgs = document.querySelectorAll('.rich-mermaid-canvas svg').length;
    const labels = Array.from(document.querySelectorAll('.rich-block-label')).map((el) => el.textContent.trim());
    const previewButtons = Array.from(document.querySelectorAll('.rich-block-preview .rich-block-btn'));
    return { katexInline, katexBlock, mermaidSvgs, labels, previewButtonCount: previewButtons.length };
  })()`);

  assert.equal(state.katexInline, 1, `${theme}: expected 1 inline KaTeX formula`);
  assert.equal(state.katexBlock, 1, `${theme}: expected 1 block KaTeX formula`);
  assert.equal(state.mermaidSvgs, 1, `${theme}: expected 1 rendered Mermaid SVG for complete block`);
  assert.ok(state.labels.includes('Mermaid'), `${theme}: expected complete Mermaid label`);
  assert.ok(state.labels.includes('Mermaid (streaming...)'), `${theme}: expected streaming Mermaid label`);

  await window.webContents.executeJavaScript(`(async () => {
    const sourceToggle = Array.from(document.querySelectorAll('.rich-block-mermaid .rich-block-btn'))
      .find((btn) => btn.textContent.trim() === 'Source');
    if (!sourceToggle) throw new Error('Missing Mermaid Source toggle');
    sourceToggle.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
  })()`);

  const afterSourceToggle = await window.webContents.executeJavaScript(`(() => {
    const hasSvg = document.querySelectorAll('.rich-mermaid-canvas svg').length;
    const codeText = document.querySelector('.rich-block-mermaid .rich-block-code')?.textContent || '';
    const diagramToggle = Array.from(document.querySelectorAll('.rich-block-mermaid .rich-block-btn'))
      .find((btn) => btn.textContent.trim() === 'Diagram');
    if (diagramToggle) diagramToggle.click();
    return { hasSvg, codeText };
  })()`);

  assert.equal(afterSourceToggle.hasSvg, 0, `${theme}: toggling Source should hide SVG`);
  assert.ok(afterSourceToggle.codeText.includes('A[Start] --> B[End]'), `${theme}: toggling Source should reveal Mermaid code`);

  const defaultIframes = await window.webContents.executeJavaScript(`(() => {
    return Array.from(document.querySelectorAll('iframe.rich-preview-frame')).map((frame) => ({
      sandboxAttr: frame.getAttribute('sandbox'),
      srcdoc: frame.getAttribute('srcdoc') || ''
    }));
  })()`);

  assert.equal(defaultIframes.length, 2, `${theme}: expected 2 sandboxed preview iframes (HTML and SVG) by default`);
  for (const frame of defaultIframes) {
    assert.equal(frame.sandboxAttr, '', `${theme}: iframe sandbox attribute must be strictly empty`);
    assert.ok(frame.srcdoc.includes("default-src 'none'"), `${theme}: iframe srcdoc must include strict CSP`);
  }

  await window.webContents.executeJavaScript(`(async () => {
    const codeBtns = Array.from(document.querySelectorAll('.rich-block-preview .rich-block-btn'))
      .filter((btn) => btn.textContent.trim() === 'Code');
    codeBtns.forEach((btn) => btn.click());
    await new Promise((resolve) => setTimeout(resolve, 20));
  })()`);

  const afterCodeToggle = await window.webContents.executeJavaScript(`(() => {
    return {
      iframeCount: document.querySelectorAll('iframe.rich-preview-frame').length,
      codeBlockCount: document.querySelectorAll('.rich-block-preview .rich-block-code').length
    };
  })()`);

  assert.equal(afterCodeToggle.iframeCount, 0, `${theme}: toggling Code should hide preview iframes`);
  assert.equal(afterCodeToggle.codeBlockCount, 2, `${theme}: toggling Code should show raw HTML and SVG code blocks`);

  await window.webContents.executeJavaScript(`(async () => {
    const previewBtns = Array.from(document.querySelectorAll('.rich-block-preview .rich-block-btn'))
      .filter((btn) => btn.textContent.trim() === 'Preview');
    previewBtns.forEach((btn) => btn.click());
    await new Promise((resolve) => setTimeout(resolve, 30));
  })()`);
}

app.whenReady().then(async () => {
  const externalRequests = [];
  const consoleErrors = [];
  const preloadPath = createMockPreloadFile();
  const window = new BrowserWindow({
    show: false,
    width: 1200,
    height: 900,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  try {
    await initialize(window, externalRequests, consoleErrors);
    await verifyTheme(window, 'light');
    await verifyTheme(window, 'dark');
    assert.equal(externalRequests.length, 0, `Unexpected external requests: ${externalRequests.join(', ')}`);
    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    console.log('Rich markdown verification passed in both light and dark themes.');
  } finally {
    window.destroy();
    fs.rmSync(preloadPath, { force: true });
    app.quit();
  }
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
