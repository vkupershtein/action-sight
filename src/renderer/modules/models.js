import { MODEL_OPTIONS } from '../config/model-options.js';
import { getDomElements } from './dom.js';
import { getSelectedModel, setSelectedModel } from './state.js';

function populateOptions(selectEl, options, currentModel) {
  selectEl.innerHTML = '';

  const knownIds = new Set(options.map((opt) => opt.id));
  const finalOptions = [...options];

  if (currentModel && !knownIds.has(currentModel)) {
    finalOptions.unshift({ id: currentModel, label: `Custom: ${currentModel}` });
  }

  finalOptions.forEach((option) => {
    const opt = document.createElement('option');
    opt.value = option.id;
    opt.textContent = option.label;
    selectEl.appendChild(opt);
  });
}

export async function initModelSelector() {
  const dom = getDomElements();
  if (!dom.modelSelect) return;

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

  populateOptions(dom.modelSelect, MODEL_OPTIONS, currentModel);

  if (currentModel) {
    dom.modelSelect.value = currentModel;
  }

  dom.modelSelect.addEventListener('change', async (e) => {
    const modelId = e.target.value;
    setSelectedModel(modelId);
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
      populateOptions(dom.modelSelect, MODEL_OPTIONS, modelId);
      dom.modelSelect.value = modelId;
    });
  }
}
