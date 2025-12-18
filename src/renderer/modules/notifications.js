// Notification system for user feedback

import { escapeHtml } from './utils.js';

let notificationTimeout = null;

/**
 * Show a notification banner
 * @param {string} message - Message to display
 * @param {string} type - Notification type: 'info', 'success', 'error'
 */
export function showNotification(message, type = 'info') {
  // Clear existing notification
  hideNotification();
  
  // Create notification element
  const notification = document.createElement('div');
  notification.id = 'notification-banner';
  notification.className = `notification notification-${type}`;
  notification.innerHTML = `
    <span>${escapeHtml(message)}</span>
    <button class="notification-close" onclick="window.hideNotification()">✕</button>
  `;
  
  // Add to document
  document.body.appendChild(notification);
  
  // Auto-hide after 8 seconds
  notificationTimeout = setTimeout(() => {
    hideNotification();
  }, 8000);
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
}

// Expose hideNotification globally for onclick handler
window.hideNotification = hideNotification;
