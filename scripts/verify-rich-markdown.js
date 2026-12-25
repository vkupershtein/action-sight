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

    const tableAssistantMarkdown = [
      'Before *Elsinore*, Andrew Scott appeared in films across several genres. Some notable examples are:',
      '',
      '| Film | Year | His role |',
      '|---|---:|---|',
      '| *Pride* | 2014 | Gethin, a bookshop owner involved in a campaign supporting striking miners |',
      '| *Spectre* | 2015 | C, a British intelligence official in the James Bond film |',
      '| *Denial* | 2016 | Anthony Julius, a lawyer in a historical courtroom drama |',
      '| *1917* | 2019 | Lieutenant Leslie, a British officer in the World War I drama |',
      '| *Catherine Called Birdy* | 2022 | Sir Rollo, the title character’s father |',
      '| *All of Us Strangers* | 2023 | Adam, a screenwriter confronting memories of his parents |',
      '| *Blue Moon* | 2025 | Composer Richard Rodgers |',
      '| *Wake Up Dead Man: A Knives Out Mystery* | 2025 | Lee Ross, a character in the ensemble murder mystery |',
      '| *Pressure* | 2026 | James Stagg, a meteorologist involved in planning D-Day |',
      '',
      'These are selected highlights, not a complete filmography. ([fandango.com](https://www.fandango.com/people/andrew-scott-955016/film-credits?utm_source=openai))'
    ].join('\\n');

    chatStore.getState().setDetailMessages([
      { id: 'user-1', role: 'user', content: 'Show math, diagram, and previews.', timestampIso: '2026-12-21T12:00:00Z' },
      { id: 'assistant-1', role: 'assistant', content: richAssistantMarkdown, timestampIso: '2026-12-21T12:00:05Z' },
      { id: 'assistant-2', role: 'assistant', content: tableAssistantMarkdown, timestampIso: '2026-12-21T12:00:10Z' }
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

  const tableCheck = await window.webContents.executeJavaScript(`(() => {
    const wrapper = document.querySelector('.chat-msg-content .chat-table-wrapper');
    if (!wrapper) return { found: false };
    wrapper.scrollIntoView({ block: 'center' });
    const wrapperStyle = getComputedStyle(wrapper);
    const ths = Array.from(wrapper.querySelectorAll('thead th'));
    const rows = Array.from(wrapper.querySelectorAll('tbody tr'));
    const th0Style = ths[0] ? getComputedStyle(ths[0]) : null;
    const th1Style = ths[1] ? getComputedStyle(ths[1]) : null;
    const firstRowCells = rows[0] ? Array.from(rows[0].querySelectorAll('td')) : [];
    const td1Style = firstRowCells[1] ? getComputedStyle(firstRowCells[1]) : null;
    const td1Rect = firstRowCells[1] ? firstRowCells[1].getBoundingClientRect() : null;
    const td2Rect = firstRowCells[2] ? firstRowCells[2].getBoundingClientRect() : null;
    return {
      found: true,
      overflowX: wrapperStyle.overflowX,
      borderRadius: wrapperStyle.borderRadius,
      thCount: ths.length,
      rowCount: rows.length,
      th0Align: th0Style?.textAlign,
      th0PadLeft: parseFloat(th0Style?.paddingLeft || '0'),
      th0PadRight: parseFloat(th0Style?.paddingRight || '0'),
      th1Align: th1Style?.textAlign,
      td1AlignAttr: firstRowCells[1]?.getAttribute('align'),
      td1Align: td1Style?.textAlign,
      td1VerticalAlign: td1Style?.verticalAlign,
      td1PadLeft: parseFloat(td1Style?.paddingLeft || '0'),
      td1PadRight: parseFloat(td1Style?.paddingRight || '0'),
      td1Right: td1Rect?.right || 0,
      td2Left: td2Rect?.left || 0
    };
  })()`);

  assert.equal(tableCheck.found, true, `${theme}: expected .chat-table-wrapper`);
  assert.equal(tableCheck.overflowX, 'auto', `${theme}: expected overflowX auto`);
  assert.equal(tableCheck.borderRadius, '8px', `${theme}: expected borderRadius 8px`);
  assert.equal(tableCheck.thCount, 3, `${theme}: expected 3 header columns`);
  assert.equal(tableCheck.rowCount, 9, `${theme}: expected 9 body rows`);
  assert.equal(tableCheck.th0Align, 'left', `${theme}: expected Film header left-aligned`);
  assert.ok(tableCheck.th0PadLeft >= 12 && tableCheck.th0PadRight >= 12, `${theme}: expected >=12px header horizontal padding`);
  assert.equal(tableCheck.th1Align, 'right', `${theme}: expected Year header right-aligned`);
  assert.equal(tableCheck.td1AlignAttr, 'right', `${theme}: expected DOMPurify to preserve align="right"`);
  assert.equal(tableCheck.td1Align, 'right', `${theme}: expected Year cell right-aligned`);
  assert.equal(tableCheck.td1VerticalAlign, 'top', `${theme}: expected Year cell top-aligned`);
  assert.ok(tableCheck.td1PadLeft >= 12 && tableCheck.td1PadRight >= 12, `${theme}: expected >=12px cell horizontal padding`);
  assert.ok(tableCheck.td2Left >= tableCheck.td1Right - 0.5, `${theme}: expected no cell overlap`);

  await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const previewDir = path.join(__dirname, '../.artifacts/table-preview');
  fs.mkdirSync(previewDir, { recursive: true });
  const image = await window.webContents.capturePage();
  fs.writeFileSync(path.join(previewDir, `table-${theme}.png`), image.toPNG());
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
