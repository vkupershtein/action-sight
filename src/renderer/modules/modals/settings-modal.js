// Settings modal management

import { getDomElements } from '../dom.js';
import {
  updateHotkeyPlaceholder,
  startRecordingHotkey,
  handleHotkeyInput,
  saveHotkey,
  resetHotkey,
  clearHotkeyStatus
} from '../hotkey.js';
import { setCurrentSavedHotkey, setRecordedHotkey } from '../state.js';

/**
 * Open settings modal
 */
export async function openSettingsModal() {
  // Load current hotkey
  try {
    const currentHotkey = await window.electronAPI.getHotkey();
    const dom = getDomElements();
    dom.hotkeyInput.value = currentHotkey;
    setCurrentSavedHotkey(currentHotkey);
    setRecordedHotkey(currentHotkey);
    dom.settingsModal.classList.add('active');
    clearHotkeyStatus();
  } catch (error) {
    console.error('Error loading hotkey:', error);
    // Still open modal, but show error
    const dom = getDomElements();
    dom.settingsModal.classList.add('active');
  }
}

/**
 * Close settings modal
 */
export function closeSettingsModal() {
  const dom = getDomElements();
  dom.settingsModal.classList.remove('active');
  dom.recordHotkeyBtn.textContent = 'Record';
  dom.recordHotkeyBtn.classList.remove('recording');
  dom.saveHotkeyBtn.disabled = true;
  setRecordedHotkey(null);
  clearHotkeyStatus();
}

/**
 * Handle save hotkey button click
 */
async function handleSaveHotkey() {
  const result = await saveHotkey();
  if (result && result.success) {
    // Close modal on success
    closeSettingsModal();
  }
}

/**
 * Setup settings modal event listeners
 */
export function setupSettingsModalListeners() {
  const dom = getDomElements();
  
  // Settings button
  dom.settingsBtn.addEventListener('click', openSettingsModal);
  
  // Close button
  dom.closeSettingsModalBtn.addEventListener('click', closeSettingsModal);
  
  // Click outside modal to close
  dom.settingsModal.addEventListener('click', (e) => {
    if (e.target === dom.settingsModal) {
      closeSettingsModal();
    }
  });
  
  // Record hotkey button
  dom.recordHotkeyBtn.addEventListener('click', startRecordingHotkey);
  
  // Save hotkey button
  dom.saveHotkeyBtn.addEventListener('click', handleSaveHotkey);
  
  // Reset hotkey button
  dom.resetHotkeyBtn.addEventListener('click', resetHotkey);
  
  // Hotkey input keydown listener
  dom.hotkeyInput.addEventListener('keydown', handleHotkeyInput);
}
