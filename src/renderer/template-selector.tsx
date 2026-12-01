import { render } from 'preact';
import { setupDebugLogging } from './modules/debug-logging.js';
import { loadAndApplyTheme, subscribeToThemeChanges } from './modules/theme.js';
import { createModelCatalogStore } from './stores/model-catalog-store';
import { QuickAccessApp } from './components/QuickAccessApp';

/**
 * Bootstrap the Preact Quick Access window, theme sync, and Model Catalog store.
 * @returns {Promise<void>}
 */
async function bootstrapQuickAccess(): Promise<void> {
  setupDebugLogging({ label: 'Quick Access' });
  await loadAndApplyTheme();
  subscribeToThemeChanges();

  const urlParams = new URLSearchParams(window.location.search);
  const encodedText = urlParams.get('text') || '';
  const capturedText = encodedText ? decodeURIComponent(encodedText) : '';

  const modelStore = createModelCatalogStore(window.electronAPI);
  const mountNode = document.getElementById('app');
  if (!mountNode) {
    return;
  }

  render(<QuickAccessApp modelStore={modelStore} capturedText={capturedText} />, mountNode);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    void bootstrapQuickAccess();
  });
} else {
  void bootstrapQuickAccess();
}
