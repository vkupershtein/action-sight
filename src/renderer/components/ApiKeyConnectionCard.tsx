import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import {
  ALIBABA_REGION_LABELS,
  ALIBABA_SEARCH_STRATEGIES,
  getOpenAiCompatiblePreset,
  OPENAI_COMPATIBLE_PRESETS,
  resolveAlibabaBaseUrl,
  type AlibabaRegion,
  type AlibabaSearchStrategy,
  type OpenAiCompatiblePresetId
} from '../../shared/openai-compatible-presets';
import type { OpenAiCompatProfile } from '../../types/electron-api';
import type { SettingsStore } from '../stores/settings-store';
import { useVanillaStore } from '../stores/use-store';

export type ApiProviderChoice = 'openrouter' | OpenAiCompatiblePresetId;

export interface ApiKeyConnectionCardProps {
  store: SettingsStore;
  mode: 'settings' | 'onboarding';
  openRouterInputId: string;
  openRouterSaveBtnId: string;
}

const CLOUD_PRESETS = OPENAI_COMPATIBLE_PRESETS.filter((preset) => preset.group === 'cloud');
const LOCAL_PRESETS = OPENAI_COMPATIBLE_PRESETS.filter((preset) => preset.group === 'local');
const CUSTOM_PRESETS = OPENAI_COMPATIBLE_PRESETS.filter((preset) => preset.group === 'custom');

/**
 * Render the unified compact API Key & Local Model connection form and saved endpoints list.
 * @param {ApiKeyConnectionCardProps} props - Component props.
 * @returns {JSX.Element}
 */
export function ApiKeyConnectionCard({
  store,
  mode,
  openRouterInputId,
  openRouterSaveBtnId
}: ApiKeyConnectionCardProps): JSX.Element {
  const openRouterStatus = useVanillaStore(store, (state) => state.openRouterStatus);
  const profiles = useVanillaStore(store, (state) => state.openAiCompatProfiles);
  const saving = useVanillaStore(store, (state) => state.openAiCompatSaving);
  const testing = useVanillaStore(store, (state) => state.openAiCompatTesting);
  const testResult = useVanillaStore(store, (state) => state.openAiCompatTestResult);
  const errorMessage = useVanillaStore(store, (state) => state.openAiCompatError);

  const [selectedChoice, setSelectedChoice] = useState<ApiProviderChoice>('openrouter');
  const [openRouterKeyInput, setOpenRouterKeyInput] = useState<string>('');
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [profileName, setProfileName] = useState<string>('');
  const [baseUrl, setBaseUrl] = useState<string>('');
  const [apiKeyInput, setApiKeyInput] = useState<string>('');
  const [manualModelsInput, setManualModelsInput] = useState<string>('');
  const [alibabaRegion, setAlibabaRegion] = useState<AlibabaRegion>('intl');
  const [alibabaSearchStrategy, setAlibabaSearchStrategy] = useState<AlibabaSearchStrategy>('turbo');
  const [editingHasKey, setEditingHasKey] = useState<boolean>(false);

  const applyPresetDefaults = (choice: ApiProviderChoice): void => {
    setSelectedChoice(choice);
    setEditingProfileId(null);
    setEditingHasKey(false);
    setApiKeyInput('');
    setManualModelsInput('');
    store.getState().clearOpenAiCompatFeedback();

    if (choice === 'openrouter') {
      return;
    }

    const preset = getOpenAiCompatiblePreset(choice);
    setProfileName(preset.defaultName);
    setAlibabaRegion('intl');
    setAlibabaSearchStrategy('turbo');
    setBaseUrl(choice === 'alibaba' ? resolveAlibabaBaseUrl('intl') : preset.defaultBaseUrl);
  };

  const startEditingProfile = (profile: OpenAiCompatProfile): void => {
    setSelectedChoice(profile.presetId);
    setEditingProfileId(profile.id);
    setProfileName(profile.name);
    setBaseUrl(profile.baseUrl);
    setApiKeyInput('');
    setEditingHasKey(profile.hasApiKey);
    setManualModelsInput(profile.manualModels.join(', '));
    setAlibabaRegion(profile.alibabaRegion ?? 'intl');
    setAlibabaSearchStrategy(profile.alibabaSearchStrategy ?? 'turbo');
    store.getState().clearOpenAiCompatFeedback();
  };

  const handleSaveOpenRouterKey = async (): Promise<void> => {
    const saved = await store.getState().saveManualOpenRouterKey(openRouterKeyInput, mode);
    if (saved) {
      setOpenRouterKeyInput('');
    }
  };

  const handleTestConnection = async (): Promise<void> => {
    if (selectedChoice === 'openrouter') return;
    await store.getState().testOpenAiCompatConnection({
      profileId: editingProfileId,
      presetId: selectedChoice,
      baseUrl,
      apiKey: apiKeyInput
    });
  };

  const handleSaveProfile = async (): Promise<void> => {
    if (selectedChoice === 'openrouter') return;
    const saved = await store.getState().saveOpenAiCompatProfile({
      id: editingProfileId,
      presetId: selectedChoice,
      name: profileName,
      baseUrl,
      apiKey: apiKeyInput || undefined,
      manualModels: manualModelsInput,
      ...(selectedChoice === 'alibaba' ? { alibabaRegion, alibabaSearchStrategy } : {})
    });
    if (saved) {
      setEditingProfileId(null);
      setEditingHasKey(false);
      setApiKeyInput('');
      if (mode === 'settings') {
        const preset = getOpenAiCompatiblePreset(selectedChoice);
        setProfileName(preset.defaultName);
        setManualModelsInput('');
      }
    }
  };

  const activePreset = selectedChoice === 'openrouter' ? null : getOpenAiCompatiblePreset(selectedChoice);
  const selectId = mode === 'settings' ? 'settingsApiKeyProviderSelect' : 'onboardingApiKeyProviderSelect';

  return (
    <div className="api-key-unified-card">
      <div className="api-key-provider-row">
        <label htmlFor={selectId} className="settings-subtext">Provider</label>
        <select
          id={selectId}
          className="api-key-provider-select"
          value={selectedChoice}
          onChange={(event) => applyPresetDefaults(event.currentTarget.value as ApiProviderChoice)}
        >
          <optgroup label="Cloud APIs">
            <option value="openrouter">OpenRouter API Key</option>
            {CLOUD_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>{preset.label}</option>
            ))}
          </optgroup>
          <optgroup label="Local Models">
            {LOCAL_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>{preset.label}</option>
            ))}
          </optgroup>
          <optgroup label="Custom">
            {CUSTOM_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>{preset.label}</option>
            ))}
          </optgroup>
        </select>
      </div>

      {selectedChoice === 'openrouter' ? (
        <div className="api-key-provider-fields">
          <div className="manual-key-row">
            <input
              type="password"
              id={openRouterInputId}
              placeholder="sk-or-v1-..."
              autoComplete="off"
              className={mode === 'settings' ? 'settings-input' : 'input-field'}
              value={openRouterKeyInput}
              onInput={(event) => setOpenRouterKeyInput(event.currentTarget.value)}
            />
            <button
              type="button"
              id={openRouterSaveBtnId}
              className="btn btn-secondary"
              onClick={() => {
                void handleSaveOpenRouterKey();
              }}
            >
              Save Key
            </button>
          </div>
          {mode === 'settings' && openRouterStatus.hasKey ? (
            <div className="settings-subtext" style={{ marginTop: '6px' }}>
              OpenRouter key is saved and encrypted locally.
            </div>
          ) : null}
        </div>
      ) : (
        <div className="api-key-provider-fields">
          <div className="api-compat-grid">
            <div className="api-compat-field">
              <label className="settings-subtext">Profile Name</label>
              <input
                type="text"
                className="settings-input"
                placeholder={activePreset?.defaultName || 'Endpoint name'}
                value={profileName}
                onInput={(event) => setProfileName(event.currentTarget.value)}
              />
            </div>

            {selectedChoice === 'alibaba' ? (
              <div className="api-compat-field">
                <label className="settings-subtext">Region</label>
                <select
                  className="api-key-provider-select"
                  value={alibabaRegion}
                  onChange={(event) => {
                    const nextRegion = event.currentTarget.value as AlibabaRegion;
                    setAlibabaRegion(nextRegion);
                    setBaseUrl(resolveAlibabaBaseUrl(nextRegion));
                  }}
                >
                  {(Object.keys(ALIBABA_REGION_LABELS) as AlibabaRegion[]).map((regionKey) => (
                    <option key={regionKey} value={regionKey}>{ALIBABA_REGION_LABELS[regionKey]}</option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="api-compat-field api-compat-field-full">
              <label className="settings-subtext">Base URL</label>
              <input
                type="text"
                className="settings-input"
                placeholder="http://localhost:11434/v1"
                value={baseUrl}
                onInput={(event) => setBaseUrl(event.currentTarget.value)}
              />
            </div>

            <div className="api-compat-field">
              <label className="settings-subtext">
                {activePreset?.apiKeyRequired ? 'API Key (Required)' : 'API Key (Optional)'}
              </label>
              <input
                type="password"
                autoComplete="off"
                className="settings-input"
                placeholder={editingHasKey ? 'Saved (leave blank to keep)' : (activePreset?.apiKeyPlaceholder || 'Optional')}
                value={apiKeyInput}
                onInput={(event) => setApiKeyInput(event.currentTarget.value)}
              />
            </div>

            {selectedChoice === 'alibaba' ? (
              <div className="api-compat-field">
                <label className="settings-subtext">Web Search Strategy</label>
                <select
                  className="api-key-provider-select"
                  value={alibabaSearchStrategy}
                  onChange={(event) => setAlibabaSearchStrategy(event.currentTarget.value as AlibabaSearchStrategy)}
                >
                  {ALIBABA_SEARCH_STRATEGIES.map((strategy) => (
                    <option key={strategy} value={strategy}>{strategy}</option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="api-compat-field api-compat-field-full">
              <label className="settings-subtext">Manual Model IDs (optional, comma-separated)</label>
              <input
                type="text"
                className="settings-input"
                placeholder="e.g. llama3.2:latest, qwen2.5:14b"
                value={manualModelsInput}
                onInput={(event) => setManualModelsInput(event.currentTarget.value)}
              />
            </div>
          </div>

          <div className="api-compat-actions">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={testing || saving}
              onClick={() => {
                void handleTestConnection();
              }}
            >
              {testing ? 'Testing...' : 'Test Connection'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || testing}
              onClick={() => {
                void handleSaveProfile();
              }}
            >
              {saving ? 'Saving...' : (editingProfileId ? 'Update Endpoint' : 'Save Endpoint')}
            </button>
            {editingProfileId ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => applyPresetDefaults(selectedChoice)}
              >
                Cancel
              </button>
            ) : null}
          </div>

          {testResult ? (
            <div className={testResult.ok ? 'api-compat-feedback is-success' : 'api-compat-feedback is-error'}>
              {testResult.ok
                ? `Connected — ${testResult.modelCount} model${testResult.modelCount === 1 ? '' : 's'} discovered (${testResult.latencyMs}ms)`
                : (testResult.error || 'Connection failed.')}
            </div>
          ) : errorMessage ? (
            <div className="api-compat-feedback is-error">{errorMessage}</div>
          ) : null}
        </div>
      )}

      {mode === 'settings' && profiles.length > 0 ? (
        <div className="api-compat-saved-list" id="savedOpenAiCompatList">
          <div className="settings-subtext" style={{ marginBottom: '6px', fontWeight: 600 }}>
            Saved Endpoints
          </div>
          {profiles.map((profile) => (
            <div key={profile.id} className="api-compat-saved-row" data-profile-id={profile.id}>
              <div className="api-compat-saved-meta">
                <div className="api-compat-saved-title">
                  <span>{profile.name}</span>
                  <span className="api-compat-badge">
                    {profile.hasApiKey ? 'Key Saved' : 'No Key'}
                  </span>
                </div>
                <div className="settings-subtext api-compat-saved-url">{profile.baseUrl}</div>
              </div>
              <div className="api-compat-saved-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => startEditingProfile(profile)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    void store.getState().deleteOpenAiCompatProfile(profile.id);
                  }}
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
