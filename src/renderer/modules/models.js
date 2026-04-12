import { MODEL_OPTIONS } from '../config/model-options.js';
import { getSelectedModel, setSelectedModel } from './state.js';

/**
 * Populate the custom model dropdown with options.
 * @param {HTMLElement} dropdownEl 
 * @param {Array<{id: string, label: string}>} options 
 * @param {string} currentModel 
 */
function populateDropdown(dropdownEl, options, currentModel) {
  if (!dropdownEl) return;
  dropdownEl.innerHTML = '';

  const knownIds = new Set(options.map((opt) => opt.id));
  const finalOptions = [...options];

  if (currentModel && !knownIds.has(currentModel)) {
    finalOptions.unshift({ id: currentModel, label: `Custom: ${currentModel}` });
  }

  finalOptions.forEach((option) => {
    const item = document.createElement('div');
    item.className = `model-dropdown-item${option.id === currentModel ? ' active' : ''}`;
    item.innerHTML = `
      <span class="check">${option.id === currentModel ? '✓' : ''}</span>
      <span class="label">${option.label}</span>
    `;
    item.dataset.modelId = option.id;
    dropdownEl.appendChild(item);
  });
}

/**
 * Initialize the custom model selector with dropdown.
 * @returns {Promise<void>}
 */
export async function initModelSelector() {
  const modelPill = document.getElementById('modelPill');
  const modelPillText = document.getElementById('modelPillText');
  const modelDropdown = document.getElementById('modelDropdown');
  
  if (!modelPill || !modelPillText || !modelDropdown) return;

  let currentModel = getSelectedModel();
  if (!currentModel) {
    try {
      const settings = await window.electronAPI.getLlmSettings();
      currentModel = settings?.selectedModel;
      if (currentModel) setSelectedModel(currentModel);
    } catch (err) {
      console.warn('[Models] Failed to load selected model:', err?.message || err);
    }
  }

  // Update pill text
  const currentModelObj = MODEL_OPTIONS.find((opt) => opt.id === currentModel);
  modelPillText.textContent = currentModelObj?.label || currentModel || 'Select Model';

  // Populate dropdown
  populateDropdown(modelDropdown, MODEL_OPTIONS, currentModel);

  // Handle model selection
  modelDropdown.addEventListener('click', async (e) => {
    const item = e.target.closest('.model-dropdown-item');
    if (!item) return;

    const modelId = item.dataset.modelId;
    if (!modelId) return;

    setSelectedModel(modelId);
    const modelObj = MODEL_OPTIONS.find((opt) => opt.id === modelId);
    modelPillText.textContent = modelObj?.label || modelId;

    // Update active state
    modelDropdown.querySelectorAll('.model-dropdown-item').forEach((el) => {
      el.classList.toggle('active', el.dataset.modelId === modelId);
      const check = el.querySelector('.check');
      if (check) check.textContent = el.dataset.modelId === modelId ? '✓' : '';
    });

    // Close dropdown
    modelDropdown.classList.remove('visible');

    try {
      await window.electronAPI.setSelectedModel(modelId);
    } catch (err) {
      console.warn('[Models] Failed to persist selected model:', err?.message || err);
    }
  });

  if (window.electronAPI?.onSelectedModelChanged) {
    window.electronAPI.onSelectedModelChanged((modelId) => {
      if (!modelId || modelId === getSelectedModel()) return;

      setSelectedModel(modelId);
      const modelObj = MODEL_OPTIONS.find((opt) => opt.id === modelId);
      modelPillText.textContent = modelObj?.label || modelId;
      populateDropdown(modelDropdown, MODEL_OPTIONS, modelId);
    });
  }
}
