// Hotkey management and recording

import { getDomElements } from './dom.js';
import { showNotification } from './notifications.js';
import { formatHotkeyForDisplay } from './utils.js';
import { buildAcceleratorFromKeyboardEvent } from './accelerators.js';
import {
  getIsRecordingHotkey,
  getRecordedHotkey,
  getCurrentSavedHotkey,
  setIsRecordingHotkey,
  setRecordedHotkey,
  setCurrentSavedHotkey
} from './state.js';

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
  
  const parsed = buildAcceleratorFromKeyboardEvent(e);
  if (parsed.incomplete) {
    dom.hotkeyInput.value = formatHotkeyForDisplay(parsed.hotkey);
    return;
  }

  if (parsed.error) {
    showHotkeyStatus(parsed.error, 'error');

    // Stop recording
    setIsRecordingHotkey(false);
    dom.recordHotkeyBtn.textContent = 'Record';
    dom.recordHotkeyBtn.classList.remove('recording');
    dom.hotkeyInput.value = '';

    // Re-enable global hotkey
    await window.electronAPI.enableHotkey();

    return;
  }

  const hotkey = parsed.hotkey;
  if (!hotkey) return;
  
  dom.hotkeyInput.value = formatHotkeyForDisplay(hotkey);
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
      const savedHotkey = result.hotkey || recordedHotkey;
      setCurrentSavedHotkey(savedHotkey);
      setRecordedHotkey(savedHotkey);
      dom.hotkeyInput.value = formatHotkeyForDisplay(savedHotkey);
      dom.saveHotkeyBtn.disabled = true;

      // Notify app shell (status bar, onboarding, etc.)
      window.dispatchEvent(new CustomEvent('hotkey-updated', { detail: { hotkey: savedHotkey } }));
      
      const formattedHotkey = formatHotkeyForDisplay(savedHotkey);
      showNotification(`Global hotkey changed to: ${formattedHotkey}`, 'info');     
      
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
  const defaultHotkey = 'CommandOrControl+Space';
  const dom = getDomElements();
  
  try {
    showHotkeyStatus('Resetting to default...', 'info');
    const result = await window.electronAPI.updateHotkey(defaultHotkey);
    
    if (result.success) {
      const savedHotkey = result.hotkey || defaultHotkey;
      setCurrentSavedHotkey(savedHotkey);
      setRecordedHotkey(savedHotkey);
      dom.hotkeyInput.value = formatHotkeyForDisplay(savedHotkey);
      dom.saveHotkeyBtn.disabled = true;
      showHotkeyStatus('Reset to default hotkey', 'success');

      // Notify app shell (status bar, onboarding, etc.)
      window.dispatchEvent(new CustomEvent('hotkey-updated', { detail: { hotkey: savedHotkey } }));
      
      const formattedHotkey = formatHotkeyForDisplay(savedHotkey);
      showNotification(`Global hotkey reset to: ${formattedHotkey}`, 'info');     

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
