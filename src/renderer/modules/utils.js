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
 * Format shortcut labels, matching the app's macOS Control+Space normalization.
 * @param {string} hotkey - Electron accelerator format
 * @returns {string} - User-friendly format
 */
export function formatHotkeyForDisplay(hotkey) {
  if (typeof hotkey !== 'string') return '';
  const isMac = /Macintosh|Mac OS X/i.test(navigator.userAgent) || (navigator.platform && navigator.platform.toUpperCase().indexOf('MAC') >= 0);
  const normalized = isMac && hotkey === 'CommandOrControl+Space' ? 'Control+Space' : hotkey;
  const labels = {
    CommandOrControl: isMac ? 'Cmd' : 'Ctrl',
    CmdOrCtrl: isMac ? 'Cmd' : 'Ctrl',
    Command: 'Cmd',
    Cmd: 'Cmd',
    Control: isMac ? 'Control' : 'Ctrl',
    Ctrl: isMac ? 'Control' : 'Ctrl'
  };
  return normalized.split('+').map((key) => labels[key] || key).join('+');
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

// Parameter handling

/**
 * Extract parameters from prompt.
 * Matches {{ParamName: Option1, Option2, Option3}}
 * @param {string} prompt
 * @returns {Array<{name: string, options: string[], originalMatch: string}>}
 */
export function extractParameters(prompt) {
  if (typeof prompt !== 'string') return [];
  
  const regex = /\{\{(?!\s*input\s*\})(.+?):\s*(.+?)\}\}/g;
  const params = [];
  let match;
  
  while ((match = regex.exec(prompt)) !== null) {
    const list = match[2].split(',').map(s => s.trim()).filter(s => s.length > 0);
    if (list.length > 0) {
      params.push({
        name: match[1].trim(),
        options: list,
        originalMatch: match[0]
      });
    }
  }
  
  return params;
}

/**
 * Replace parameters in prompt with selected values.
 * @param {string} prompt 
 * @param {Object} paramValues - Map of param name to selected value
 * @returns {string}
 */
export function replaceParameters(prompt, paramValues) {
  if (typeof prompt !== 'string') return '';
  if (!paramValues) return prompt;
  
  let newPrompt = prompt;
  const params = extractParameters(prompt);
  
  params.forEach(param => {
    // If value exists and is valid option, use it. Otherwise use first option (default).
    const selectedValue = paramValues[param.name] && param.options.includes(paramValues[param.name])
      ? paramValues[param.name]
      : param.options[0];
      
    // Global replace for this specific parameter match
    // We use split/join to avoid regex special char issues with the match string
    newPrompt = newPrompt.split(param.originalMatch).join(selectedValue);
  });
  
  return newPrompt;
}

/**
 * Mask all characters before "@" in an email address except the first character.
 * @param {string} email - Email address to mask.
 * @returns {string} Masked email address, or empty string when invalid.
 */
export function maskEmail(email) {
  if (typeof email !== 'string' || !email) return '';
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 1) return trimmed;
  return `${trimmed[0]}${'*'.repeat(atIndex - 1)}${trimmed.slice(atIndex)}`;
}

/**
 * Mask any email address appearing inside a saved account label.
 * @param {string} label - Account display label.
 * @returns {string} Label with masked email address, or empty string when invalid.
 */
export function maskAccountLabel(label) {
  if (typeof label !== 'string' || !label) return '';
  return label.replace(/([^\s@]+)@([^\s@]+)/g, (match) => maskEmail(match));
}
