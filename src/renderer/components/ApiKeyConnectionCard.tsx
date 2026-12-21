import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import {
  DIRECT_BYOK_PROVIDERS,
  getDirectByokProviderMeta,
  isDirectByokProviderId,
  type DirectByokProviderId
} from '../../shared/direct-byok-providers';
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

export type ApiProviderChoice = 'openrouter' | DirectByokProviderId | OpenAiCompatiblePresetId;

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
 * Determine whether the selected provider choice is the custom endpoint preset.
 * @param {ApiProviderChoice} choice - Selected provider option.
 * @returns {boolean}
 */
function isCustomPreset(choice: ApiProviderChoice): boolean {
  return choice === 'custom';
}

/**
 * Resolve the effective profile name for saving an OpenAI-compatible endpoint.
 * @param {OpenAiCompatiblePresetId} choice - Selected OpenAI-compatible preset ID.
 * @param {string} profileName - Current profile name state.
 * @returns {string}
 */
function resolveEffectiveProfileName(choice: OpenAiCompatiblePresetId, profileName: string): string {
  if (isCustomPreset(choice)) {
    return profileName;
  }
  return profileName || getOpenAiCompatiblePreset(choice).defaultName;
}

/**
 * Resolve the effective base URL for testing or saving an OpenAI-compatible endpoint.
 * @param {OpenAiCompatiblePresetId} choice - Selected OpenAI-compatible preset ID.
 * @param {string} baseUrl - Current base URL state.
 * @param {AlibabaRegion} alibabaRegion - Selected Alibaba Cloud region.
 * @returns {string}
 */
function resolveEffectiveBaseUrl(
  choice: OpenAiCompatiblePresetId,
  baseUrl: string,
  alibabaRegion: AlibabaRegion
): string {
  if (choice === 'alibaba') {
    return resolveAlibabaBaseUrl(alibabaRegion);
  }
  const preset = getOpenAiCompatiblePreset(choice);
  if (preset.group === 'cloud') {
    return preset.defaultBaseUrl;
  }
  return baseUrl;
}

/**
 * Render the unified compact API Key & Local Model connection form and saved connections list.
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
  const compatSaving = useVanillaStore(store, (state) => state.openAiCompatSaving);
  const compatTesting = useVanillaStore(store, (state) => state.openAiCompatTesting);
  const compatTestResult = useVanillaStore(store, (state) => state.openAiCompatTestResult);
  const compatErrorMessage = useVanillaStore(store, (state) => state.openAiCompatError);

  const directByokStatus = useVanillaStore(store, (state) => state.directByokStatus);
  const directSaving = useVanillaStore(store, (state) => state.directByokSaving);
  const directTesting = useVanillaStore(store, (state) => state.directByokTesting);
  const directTestResult = useVanillaStore(store, (state) => state.directByokTestResult);
  const directErrorMessage = useVanillaStore(store, (state) => state.directByokError);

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

  const isDirectChoice = isDirectByokProviderId(selectedChoice);
  const directMeta = isDirectChoice ? getDirectByokProviderMeta(selectedChoice) : undefined;
  const directHasKey = isDirectChoice ? Boolean(directByokStatus[selectedChoice]?.hasKey) : false;

  const applyPresetDefaults = (choice: ApiProviderChoice): void => {
    setSelectedChoice(choice);
    setEditingProfileId(null);
    setEditingHasKey(false);
    setApiKeyInput('');
    setManualModelsInput('');
    store.getState().clearOpenAiCompatFeedback();
    store.getState().clearDirectByokFeedback();

    if (choice === 'openrouter' || isDirectByokProviderId(choice)) {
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
    store.getState().clearDirectByokFeedback();
  };

  const startEditingDirectProvider = (providerId: DirectByokProviderId): void => {
    setSelectedChoice(providerId);
    setEditingProfileId(null);
    setEditingHasKey(Boolean(directByokStatus[providerId]?.hasKey));
    setApiKeyInput('');
    store.getState().clearOpenAiCompatFeedback();
    store.getState().clearDirectByokFeedback();
  };

  const handleSaveOpenRouterKey = async (): Promise<void> => {
    const saved = await store.getState().saveManualOpenRouterKey(openRouterKeyInput, mode);
    if (saved) {
      setOpenRouterKeyInput('');
    }
  };

  const handleTestConnection = async (): Promise<void> => {
    if (selectedChoice === 'openrouter') return;
    if (isDirectByokProviderId(selectedChoice)) {
      await store.getState().testDirectByokConnection(selectedChoice, apiKeyInput || null);
      return;
    }
    await store.getState().testOpenAiCompatConnection({
      profileId: editingProfileId,
      presetId: selectedChoice,
      baseUrl: resolveEffectiveBaseUrl(selectedChoice, baseUrl, alibabaRegion),
      apiKey: apiKeyInput
    });
  };

  const handleSaveConnection = async (): Promise<void> => {
    if (selectedChoice === 'openrouter') return;
    if (isDirectByokProviderId(selectedChoice)) {
      const saved = await store.getState().saveDirectByokKey(selectedChoice, apiKeyInput);
      if (saved) {
        setApiKeyInput('');
        setEditingHasKey(true);
      }
      return;
    }
    const saved = await store.getState().saveOpenAiCompatProfile({
      id: editingProfileId,
      presetId: selectedChoice,
      name: resolveEffectiveProfileName(selectedChoice, profileName),
      baseUrl: resolveEffectiveBaseUrl(selectedChoice, baseUrl, alibabaRegion),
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

  const activePreset = (selectedChoice === 'openrouter' || isDirectChoice)
    ? null
    : getOpenAiCompatiblePreset(selectedChoice);
  const selectId = mode === 'settings' ? 'settingsApiKeyProviderSelect' : 'onboardingApiKeyProviderSelect';
  const showCustomFields = isCustomPreset(selectedChoice);
  const showBaseUrl = activePreset ? activePreset.group !== 'cloud' : false;
  const showAlibabaRegion = selectedChoice === 'alibaba';
  const showAlibabaSearch = selectedChoice === 'alibaba' && mode === 'settings';
  const saving = isDirectChoice ? directSaving : compatSaving;
  const testing = isDirectChoice ? directTesting : compatTesting;
  const testResult = isDirectChoice ? directTestResult : compatTestResult;
  const errorMessage = isDirectChoice ? directErrorMessage : compatErrorMessage;
  const hasSavedKeyForForm = isDirectChoice ? directHasKey : editingHasKey;
  const connectedDirectProviders = DIRECT_BYOK_PROVIDERS.filter((meta) => directByokStatus[meta.id]?.hasKey);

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
            {DIRECT_BYOK_PROVIDERS.map((meta) => (
              <option key={meta.id} value={meta.id}>{meta.label}</option>
            ))}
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
            {showCustomFields ? (
              <div className="api-compat-field">
                <label className="api-compat-label">Profile Name</label>
                <input
                  type="text"
                  className="settings-input"
                  placeholder={activePreset?.defaultName || 'Endpoint name'}
                  value={profileName}
                  onInput={(event) => setProfileName(event.currentTarget.value)}
                />
              </div>
            ) : null}

            {showAlibabaRegion ? (
              showAlibabaSearch ? (
                <div className="api-compat-row-2">
                  <div className="api-compat-field">
                    <label className="api-compat-label">Region</label>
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

                  <div className="api-compat-field">
                    <label className="api-compat-label">Web Search Strategy</label>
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
                </div>
              ) : (
                <div className="api-compat-field">
                  <label className="api-compat-label">Region</label>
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
              )
            ) : null}

            {showBaseUrl ? (
              <div className="api-compat-field">
                <label className="api-compat-label">Base URL</label>
                <input
                  type="text"
                  className="settings-input"
                  placeholder="http://localhost:11434/v1"
                  value={baseUrl}
                  onInput={(event) => setBaseUrl(event.currentTarget.value)}
                />
              </div>
            ) : null}

            <div className="api-compat-field">
              <label className="api-compat-label">
                {isDirectChoice || activePreset?.apiKeyRequired ? 'API Key (Required)' : 'API Key (Optional)'}
              </label>
              <input
                type="password"
                autoComplete="off"
                className="settings-input"
                placeholder={
                  hasSavedKeyForForm
                    ? 'Saved (leave blank to keep)'
                    : (directMeta?.apiKeyPlaceholder || activePreset?.apiKeyPlaceholder || 'Optional')
                }
                value={apiKeyInput}
                onInput={(event) => setApiKeyInput(event.currentTarget.value)}
              />
            </div>

            {showCustomFields ? (
              <div className="api-compat-field">
                <label className="api-compat-label">Manual Model IDs (optional, comma-separated)</label>
                <input
                  type="text"
                  className="settings-input"
                  placeholder="e.g. llama3.2:latest, qwen2.5:14b"
                  value={manualModelsInput}
                  onInput={(event) => setManualModelsInput(event.currentTarget.value)}
                />
              </div>
            ) : null}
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
                void handleSaveConnection();
              }}
            >
              {saving
                ? 'Saving...'
                : isDirectChoice
                  ? (directHasKey ? 'Update Key' : 'Save Key')
                  : (editingProfileId ? 'Update Endpoint' : 'Save Endpoint')}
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

      {mode === 'settings' && (connectedDirectProviders.length > 0 || profiles.length > 0) ? (
        <div className="api-compat-saved-list" id="savedOpenAiCompatList">
          <div className="settings-subtext" style={{ marginBottom: '6px', fontWeight: 600 }}>
            Saved Connections
          </div>
          {connectedDirectProviders.map((meta) => (
            <div key={meta.id} className="api-compat-saved-row" data-direct-provider-id={meta.id}>
              <div className="api-compat-saved-meta">
                <div className="api-compat-saved-title">
                  <span>{meta.label}</span>
                  <span className="api-compat-badge">Key Saved</span>
                </div>
                <div className="settings-subtext api-compat-saved-url">Direct API</div>
              </div>
              <div className="api-compat-saved-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => startEditingDirectProvider(meta.id)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    void store.getState().clearDirectByokKey(meta.id);
                  }}
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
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
