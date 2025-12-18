// Hotkey management and recording

import { getDomElements } from './dom.js';
import { showNotification } from './notifications.js';
import { formatHotkeyForDisplay } from './utils.js';
import {
  getIsRecordingHotkey,
  getRecordedHotkey,
  getCurrentSavedHotkey,
  setIsRecordingHotkey,
  setRecordedHotkey,
  setCurrentSavedHotkey
} from './state.js';

/**
 * Update the hotkey placeholder text in the selected text area
 */
export async function updateHotkeyPlaceholder() {
  try {
    const hotkey = await window.electronAPI.getHotkey();
    const formattedHotkey = formatHotkeyForDisplay(hotkey);
    const dom = getDomElements();
    dom.selectedTextArea.placeholder = `Select text in any app and press ${formattedHotkey}`;
  } catch (error) {
    console.error('Error loading hotkey for placeholder:', error);
    // Keep default placeholder on error
  }
}

/**
 * Start recording a new hotkey
 */
export async function startRecordingHotkey() {
  const dom = getDomElements();
  
  if (getIsRecordingHotkey()) {
    // Stop recording
    setIsRecordingHotkey(false);
    dom.recordHotkeyBtn.textContent = 'Record';
    dom.recordHotkeyBtn.classList.remove('recording');
    
    // Re-enable global hotkey
    await window.electronAPI.enableHotkey();
  } else {
    // Disable global hotkey to prevent it from triggering during recording
    await window.electronAPI.disableHotkey();
    
    // Start recording
    setIsRecordingHotkey(true);
    dom.recordHotkeyBtn.textContent = 'Recording...';
    dom.recordHotkeyBtn.classList.add('recording');
    dom.hotkeyInput.value = '';
    dom.hotkeyInput.focus();
    showHotkeyStatus('Press your desired key combination...', 'info');
  }
}

/**
 * Handle keydown events during hotkey recording
 * @param {KeyboardEvent} e - The keyboard event
 */
export async function handleHotkeyInput(e) {
  if (!getIsRecordingHotkey()) return;
  
  e.preventDefault();
  e.stopPropagation();
  
  const dom = getDomElements();
  
  // Build the accelerator string from the key event
  const modifiers = [];
  
  if (e.ctrlKey || e.metaKey) {
    modifiers.push('CommandOrControl');
  }
  if (e.altKey) {
    modifiers.push('Alt');
  }
  if (e.shiftKey) {
    modifiers.push('Shift');
  }
  
  // Get the key (ignore modifier keys themselves)
  const key = e.key;
  const ignoredKeys = ['Control', 'Alt', 'Shift', 'Meta', 'OS', 'Command'];
  
  if (ignoredKeys.includes(key)) {
    // Just modifiers pressed, show current combination
    if (modifiers.length > 0) {
      dom.hotkeyInput.value = modifiers.join('+');
    }
    return;
  }
  
  // Validate that we have at least one modifier
  if (modifiers.length === 0) {
    showHotkeyStatus('Please use at least one modifier key (Ctrl, Alt, Shift)', 'error');
    return;
  }
  
  // Convert key to Electron accelerator format
  let acceleratorKey = key;
  
  // Handle special keys
  const keyMap = {
    ' ': 'Space',
    'ArrowUp': 'Up',
    'ArrowDown': 'Down',
    'ArrowLeft': 'Left',
    'ArrowRight': 'Right',
    'Escape': 'Esc',
    'Delete': 'Delete',
    'Backspace': 'Backspace',
    'Enter': 'Return',
    'Tab': 'Tab'
  };
  
  if (keyMap[key]) {
    acceleratorKey = keyMap[key];
  } else if (key.length === 1) {
    // Single character - convert to uppercase
    acceleratorKey = key.toUpperCase();
  }
  
  // Build the final accelerator
  const hotkey = [...modifiers, acceleratorKey].join('+');
  
  // Forbid Ctrl+C as it interferes with programmatic copying
  if (hotkey === 'CommandOrControl+C') {
    showHotkeyStatus('Ctrl+C cannot be used as it interferes with text capture', 'error');

    // Stop recording
    setIsRecordingHotkey(false);
    dom.recordHotkeyBtn.textContent = 'Record';
    dom.recordHotkeyBtn.classList.remove('recording');
    dom.hotkeyInput.value = '';

    // Re-enable global hotkey
    await window.electronAPI.enableHotkey();

    return;
  }
  
  dom.hotkeyInput.value = hotkey;
  setRecordedHotkey(hotkey);
  
  // Stop recording
  setIsRecordingHotkey(false);
  dom.recordHotkeyBtn.textContent = 'Record';
  dom.recordHotkeyBtn.classList.remove('recording');
  
  // Re-enable global hotkey
  await window.electronAPI.enableHotkey();
  
  // Enable save button if hotkey changed
  if (hotkey !== getCurrentSavedHotkey()) {
    dom.saveHotkeyBtn.disabled = false;
    showHotkeyStatus('Press "Save Hotkey" to apply this combination', 'success');
  } else {
    dom.saveHotkeyBtn.disabled = true;
    showHotkeyStatus('This is already your current hotkey', 'info');
  }
}

/**
 * Save the recorded hotkey
 */
export async function saveHotkey() {
  const recordedHotkey = getRecordedHotkey();
  
  if (!recordedHotkey) {
    showHotkeyStatus('No hotkey recorded', 'error');
    return;
  }
  
  const dom = getDomElements();
  
  try {
    showHotkeyStatus('Saving hotkey...', 'info');
    const result = await window.electronAPI.updateHotkey(recordedHotkey);
    
    if (result.success) {
      setCurrentSavedHotkey(recordedHotkey);
      dom.saveHotkeyBtn.disabled = true;
      
      const formattedHotkey = formatHotkeyForDisplay(recordedHotkey);
      showNotification(`Global hotkey changed to: ${formattedHotkey}`, 'info');
      
      // Update the placeholder text
      await updateHotkeyPlaceholder();
      
      // Return success to signal modal can be closed
      return { success: true };
    } else {
      showHotkeyStatus(result.error || 'Failed to save hotkey', 'error');
      return { success: false };
    }
  } catch (error) {
    console.error('Error saving hotkey:', error);
    showHotkeyStatus('Error saving hotkey: ' + error.message, 'error');
    return { success: false };
  }
}

/**
 * Reset hotkey to default
 */
export async function resetHotkey() {
  const defaultHotkey = 'CommandOrControl+D';
  const dom = getDomElements();
  
  try {
    showHotkeyStatus('Resetting to default...', 'info');
    const result = await window.electronAPI.updateHotkey(defaultHotkey);
    
    if (result.success) {
      setCurrentSavedHotkey(defaultHotkey);
      setRecordedHotkey(defaultHotkey);
      dom.hotkeyInput.value = defaultHotkey;
      dom.saveHotkeyBtn.disabled = true;
      showHotkeyStatus('Reset to default hotkey', 'success');
      
      const formattedHotkey = formatHotkeyForDisplay(defaultHotkey);
      showNotification(`Global hotkey reset to: ${formattedHotkey}`, 'info');
      
      // Update the placeholder text
      await updateHotkeyPlaceholder();
    } else {
      showHotkeyStatus(result.error || 'Failed to reset hotkey', 'error');
    }
  } catch (error) {
    console.error('Error resetting hotkey:', error);
    showHotkeyStatus('Error resetting hotkey: ' + error.message, 'error');
  }
}

/**
 * Show hotkey status message
 * @param {string} message - Status message
 * @param {string} type - Status type (info, success, error)
 */
export function showHotkeyStatus(message, type = 'info') {
  const dom = getDomElements();
  dom.hotkeyStatus.textContent = message;
  dom.hotkeyStatus.className = `hotkey-status hotkey-status-${type}`;
  dom.hotkeyStatus.style.display = 'block';
}

/**
 * Clear hotkey status message
 */
export function clearHotkeyStatus() {
  const dom = getDomElements();
  dom.hotkeyStatus.textContent = '';
  dom.hotkeyStatus.style.display = 'none';
}
