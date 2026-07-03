/**
 * Keyboard keys that should not be treated as terminal shortcut keys.
 * @type {string[]}
 */
const IGNORED_KEYS = ['Control', 'Alt', 'Shift', 'Meta', 'OS', 'Command'];

/**
 * Map browser key names to Electron accelerator key names.
 * @type {Record<string, string>}
 */
const SPECIAL_KEY_MAP = {
  ' ': 'Space',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Escape: 'Esc',
  Delete: 'Delete',
  Backspace: 'Backspace',
  Enter: 'Return',
  Tab: 'Tab'
};

/**
 * Build an Electron accelerator from a keyboard event.
 * @param {KeyboardEvent} event - Source keydown event
 * @returns {{hotkey: string|null, error: string|null, incomplete: boolean}}
 */
export function buildAcceleratorFromKeyboardEvent(event) {
  const modifiers = [];
  const isMac = /Macintosh|Mac OS X/i.test(navigator.userAgent) || (navigator.platform && navigator.platform.toUpperCase().indexOf('MAC') >= 0);

  if (isMac) {
    if (event.metaKey) modifiers.push('Command');
    if (event.ctrlKey) modifiers.push('Control');
  } else {
    if (event.ctrlKey || event.metaKey) modifiers.push('CommandOrControl');
  }
  if (event.altKey) modifiers.push('Alt');
  if (event.shiftKey) modifiers.push('Shift');

  const key = event.key;
  if (IGNORED_KEYS.includes(key)) {
    return {
      hotkey: modifiers.length ? modifiers.join('+') : null,
      error: null,
      incomplete: true
    };
  }

  if (modifiers.length === 0) {
    return {
      hotkey: null,
      error: isMac ? 'Please use at least one modifier key (Cmd, Ctrl, Alt, Shift)' : 'Please use at least one modifier key (Ctrl, Alt, Shift)',
      incomplete: false
    };
  }

  let acceleratorKey = key;
  if (SPECIAL_KEY_MAP[key]) {
    acceleratorKey = SPECIAL_KEY_MAP[key];
  } else if (typeof key === 'string' && key.length === 1) {
    acceleratorKey = key.toUpperCase();
  }

  const hotkey = [...modifiers, acceleratorKey].join('+');
  const isCopyHotkey = isMac
    ? (hotkey === 'Command+C' || hotkey === 'CommandOrControl+C')
    : (hotkey === 'CommandOrControl+C');

  if (isCopyHotkey) {
    return {
      hotkey: null,
      error: isMac ? 'Cmd+C cannot be used as it interferes with text capture' : 'Ctrl+C cannot be used as it interferes with text capture',
      incomplete: false
    };
  }

  return {
    hotkey,
    error: null,
    incomplete: false
  };
}

