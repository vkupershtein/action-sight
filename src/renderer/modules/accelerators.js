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
  if (event.ctrlKey || event.metaKey) modifiers.push('CommandOrControl');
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
      error: 'Please use at least one modifier key (Ctrl, Alt, Shift)',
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
  if (hotkey === 'CommandOrControl+C') {
    return {
      hotkey: null,
      error: 'Ctrl+C cannot be used as it interferes with text capture',
      incomplete: false
    };
  }

  return {
    hotkey,
    error: null,
    incomplete: false
  };
}

