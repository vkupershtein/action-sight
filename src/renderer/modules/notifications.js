// Notification system for user feedback

import { escapeHtml } from './utils.js';

let notificationTimeout = null;
let notificationActionCleanup = null;

/**
 * Show a notification banner
 * @param {string} message - Message to display
 * @param {string} type - Notification type: 'info', 'success', 'error'
 * @param {{ actionLabel?: string, onAction?: Function, durationMs?: number }} options
 */
export function showNotification(message, type = 'info', options = {}) {
  // Clear existing notification
  hideNotification();

  // Create notification element
  const notification = document.createElement('div');
  notification.id = 'notification-banner';
  notification.className = `notification notification-${type}`;

  const actionLabel = typeof options.actionLabel === 'string' ? options.actionLabel.trim() : '';
  notification.innerHTML = `
    <span>${escapeHtml(message)}</span>
    <div class="notification-actions">
      ${actionLabel ? `<button class="notification-action-btn" id="notification-action-btn">${escapeHtml(actionLabel)}</button>` : ''}
      <button class="notification-close" id="notification-close-btn" type="button">x</button>
    </div>
  `;

  if (actionLabel && typeof options.onAction === 'function') {
    const actionBtn = notification.querySelector('#notification-action-btn');
    if (actionBtn) {
      const clickHandler = async () => {
        // Close the current notification first, so follow-up notifications
        // from the action (success/error) remain visible.
        hideNotification();
        await options.onAction();
      };
      actionBtn.addEventListener('click', clickHandler);
      notificationActionCleanup = () => {
        actionBtn.removeEventListener('click', clickHandler);
      };
    }
  }

  const closeButton = notification.querySelector('#notification-close-btn');
  if (closeButton) {
    closeButton.addEventListener('click', () => hideNotification());
  }

  const modalRoot = document.getElementById('modalRoot');
  if (modalRoot) {
    modalRoot.appendChild(notification);
  } else {
    document.body.appendChild(notification);
  }

  // Auto-hide after 8 seconds
  const durationMs = Number.isFinite(options.durationMs) ? Number(options.durationMs) : 8000;
  notificationTimeout = setTimeout(() => {
    hideNotification();
  }, durationMs);
}

/**
 * Hide the current notification
 */
export function hideNotification() {
  const notification = document.getElementById('notification-banner');
  if (notification) {
    notification.remove();
  }
  if (notificationTimeout) {
    clearTimeout(notificationTimeout);
    notificationTimeout = null;
  }
  if (notificationActionCleanup) {
    notificationActionCleanup();
    notificationActionCleanup = null;
  }
}
