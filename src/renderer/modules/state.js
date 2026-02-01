// Application state management

// State variables
let templates = [];
let selectedTemplate = null;
let currentSelectedText = '';
let editingTemplateId = null;

// Hotkey recording state
let isRecordingHotkey = false;
let recordedHotkey = null;
let currentSavedHotkey = null;
let isMonitoringActive = false;
let selectedModel = null;
let temperature = null;
let maxTokens = null;

/**
 * Get the current application state
 * @returns {Object} - Current state
 */
export function getState() {
  return {
    templates,
    selectedTemplate,
    currentSelectedText,
    editingTemplateId,
    isRecordingHotkey,
    recordedHotkey,
    currentSavedHotkey,
    isMonitoringActive,
    selectedModel,
    temperature,
    maxTokens
  };
}

/**
 * Update state values
 * @param {Object} updates - State updates
 */
export function updateState(updates) {
  if ('templates' in updates) templates = updates.templates;
  if ('selectedTemplate' in updates) selectedTemplate = updates.selectedTemplate;
  if ('currentSelectedText' in updates) currentSelectedText = updates.currentSelectedText;
  if ('editingTemplateId' in updates) editingTemplateId = updates.editingTemplateId;
  if ('isRecordingHotkey' in updates) isRecordingHotkey = updates.isRecordingHotkey;
  if ('recordedHotkey' in updates) recordedHotkey = updates.recordedHotkey;
  if ('currentSavedHotkey' in updates) currentSavedHotkey = updates.currentSavedHotkey;
  if ('isMonitoringActive' in updates) isMonitoringActive = updates.isMonitoringActive;
  if ('selectedModel' in updates) selectedModel = updates.selectedModel;
  if ('temperature' in updates) temperature = updates.temperature;
  if ('maxTokens' in updates) maxTokens = updates.maxTokens;
}

// Individual getters for convenience
export function getTemplates() { return templates; }
export function getSelectedTemplate() { return selectedTemplate; }
export function getCurrentSelectedText() { return currentSelectedText; }
export function getEditingTemplateId() { return editingTemplateId; }
export function getIsRecordingHotkey() { return isRecordingHotkey; }
export function getRecordedHotkey() { return recordedHotkey; }
export function getCurrentSavedHotkey() { return currentSavedHotkey; }
export function getIsMonitoringActive() { return isMonitoringActive; }
export function getSelectedModel() { return selectedModel; }
export function getTemperature() { return temperature; }
export function getMaxTokens() { return maxTokens; }

// Individual setters for convenience
export function setTemplates(value) { templates = value; }
export function setSelectedTemplate(value) { selectedTemplate = value; }
export function setCurrentSelectedText(value) { currentSelectedText = value; }
export function setEditingTemplateId(value) { editingTemplateId = value; }
export function setIsRecordingHotkey(value) { isRecordingHotkey = value; }
export function setRecordedHotkey(value) { recordedHotkey = value; }
export function setCurrentSavedHotkey(value) { currentSavedHotkey = value; }
export function setIsMonitoringActive(value) { isMonitoringActive = value; }
export function setSelectedModel(value) { selectedModel = value; }
export function setTemperature(value) { temperature = value; }
export function setMaxTokens(value) { maxTokens = value; }

/**
 * Get parameters for a specific template
 * @param {number|string} templateId 
 * @returns {Object} Key-value map of selected parameters
 */
export function getTemplateParams(templateId) {
  if (!templateId) return {};
  try {
    const key = `templateParams_${templateId}`;
    const stored = localStorage.getItem(key);
    return stored ? JSON.parse(stored) : {};
  } catch (e) {
    console.warn(`[State] Failed to load params for template ${templateId}`, e);
    return {};
  }
}

/**
 * Set parameters for a specific template
 * @param {number|string} templateId 
 * @param {Object} params 
 */
export function setTemplateParams(templateId, params) {
  if (!templateId) return;
  try {
    const key = `templateParams_${templateId}`;
    localStorage.setItem(key, JSON.stringify(params));
  } catch (e) {
    console.warn(`[State] Failed to save params for template ${templateId}`, e);
  }
}
