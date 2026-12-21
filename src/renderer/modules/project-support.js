import { showNotification } from './notifications.js';

/** Open the configured project support page and report browser or configuration failures. */
export async function openProjectSupport(electronAPI = window.electronAPI, notify = showNotification) {
  try {
    const result = await electronAPI.openProjectSupport();
    if (!result?.success) throw new Error(result?.error || 'Unable to open project support.');
  } catch (error) {
    notify(error?.message || 'Unable to open project support.', 'error');
  }
}
