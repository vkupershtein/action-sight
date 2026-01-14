// Shared renderer debug logging
//
// When --debug-log is enabled, we forward renderer console.* output and
// uncaught errors to the main process via window.electronAPI.logToMain.

/**
 * Installs console forwarding + global error handlers in the renderer.
 * Safe to call multiple times (idempotent).
 *
 * @param {{ label?: string }} [opts]
 */
export function setupDebugLogging(opts = {}) {
  // Only install when main process enabled it
  if (!window.electronAPI?.isDebugLogEnabled) return;

  // Prevent double-patching in case multiple modules call it.
  if (window.__promptCatcherDebugLoggingInstalled) return;
  window.__promptCatcherDebugLoggingInstalled = true;

  const label = opts.label ? String(opts.label) : 'Renderer';

  const forward = (level, args) => {
    try {
      const message = args
        .map((a) => {
          if (a instanceof Error) return a.stack || a.message;
          if (typeof a === 'string') return a;
          try {
            return JSON.stringify(a);
          } catch {
            return String(a);
          }
        })
        .join(' ');

      window.electronAPI.logToMain(level, `[${label}] ${message}`);
    } catch {
      // Never break the renderer because logging failed
    }
  };

  const orig = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
  };

  console.log = (...args) => {
    orig.log(...args);
    forward('info', args);
  };
  console.info = (...args) => {
    orig.info(...args);
    forward('info', args);
  };
  console.warn = (...args) => {
    orig.warn(...args);
    forward('warn', args);
  };
  console.error = (...args) => {
    orig.error(...args);
    forward('error', args);
  };

  window.addEventListener('error', (e) => {
    try {
      window.electronAPI.logToMain('error', `[${label}] uncaught error: ${e.message}`, {
        filename: e.filename,
        lineno: e.lineno,
        colno: e.colno,
        stack: e.error?.stack,
      });
    } catch {
      // ignore
    }
  });

  window.addEventListener('unhandledrejection', (e) => {
    try {
      const reason =
        e.reason instanceof Error ? e.reason.stack || e.reason.message : String(e.reason);
      window.electronAPI.logToMain('error', `[${label}] unhandledrejection: ${reason}`);
    } catch {
      // ignore
    }
  });

  console.log(`[${label}] Debug logging enabled`);
}

