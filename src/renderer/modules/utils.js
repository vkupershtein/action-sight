// Utility functions

/**
 * Escape HTML characters to prevent XSS
 * @param {string} text - Text to escape
 * @returns {string} - Escaped HTML
 */
export function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

/**
 * Format hotkey for user-friendly display
 * @param {string} hotkey - Electron accelerator format
 * @returns {string} - User-friendly format
 */
export function formatHotkeyForDisplay(hotkey) {
  return hotkey
    .replace('CommandOrControl', 'Ctrl')
    .replace('Command', 'Cmd')
    .replace('Control', 'Ctrl');
}

/**
 * Input placeholder matching.
 *
 * Supports variants like:
 * - {{input}}
 * - {{ input }}
 * - {{  INPUT  }}
 */
export const INPUT_PLACEHOLDER_REGEX = /\{\{\s*input\s*\}\}/gi;

/**
 * Check whether a prompt contains the {{input}} placeholder (with optional spaces).
 * @param {string} prompt
 * @returns {boolean}
 */
export function containsInputPlaceholder(prompt) {
  if (typeof prompt !== 'string') return false;
  // Reset lastIndex because the regex is global and may be used multiple times.
  INPUT_PLACEHOLDER_REGEX.lastIndex = 0;
  return INPUT_PLACEHOLDER_REGEX.test(prompt);
}

/**
 * Replace all occurrences of the {{input}} placeholder (with optional spaces) with the provided text.
 * @param {string} prompt
 * @param {string} selectedText
 * @returns {string}
 */
export function replaceInputPlaceholder(prompt, selectedText) {
  if (typeof prompt !== 'string') return '';
  // Reset lastIndex because the regex is global and may be used multiple times.
  INPUT_PLACEHOLDER_REGEX.lastIndex = 0;
  return prompt.replace(INPUT_PLACEHOLDER_REGEX, selectedText ?? '');
}
