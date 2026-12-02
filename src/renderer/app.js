import { MainWindowController } from './modules/main-window/main-window-controller.js';
import { showNotification } from './modules/notifications.js';

/**
 * Start main-window controller runtime.
 * @returns {Promise<void>}
 */
async function startMainWindowRuntime() {
  const controller = new MainWindowController();
  window.__mainWindowController = controller;
  await controller.init();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    void startMainWindowRuntime().catch((error) => {
      const message = error?.message || 'Failed to initialize main window.';
      showNotification(message, 'error');
      console.error('[MainWindow] Startup failed:', error);
    });
  });
} else {
  void startMainWindowRuntime().catch((error) => {
    const message = error?.message || 'Failed to initialize main window.';
    showNotification(message, 'error');
    console.error('[MainWindow] Startup failed:', error);
  });
}
