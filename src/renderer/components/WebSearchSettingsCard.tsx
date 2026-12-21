import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import {
  getWebSearchProviderMeta,
  isWebSearchMode,
  isWebSearchProviderId,
  WEB_SEARCH_MODE_OPTIONS,
  type WebSearchMode,
  type WebSearchProviderId
} from '../../shared/web-search-providers';
import type { SettingsStore } from '../stores/settings-store';
import { useVanillaStore } from '../stores/use-store';

export interface WebSearchSettingsCardProps {
  store: SettingsStore;
  mode: 'settings' | 'onboarding';
}

/**
 * Determine which provider ID should be tested when the user clicks Test Search.
 * @param activeMode Active WebSearchMode.
 * @returns Concrete WebSearchProviderId to test.
 */
function resolveTestProviderId(activeMode: WebSearchMode): WebSearchProviderId {
  if (isWebSearchProviderId(activeMode)) {
    return activeMode;
  }
  return 'duckduckgo';
}

/**
 * Render the shared Web Search configuration card used in both Settings and Onboarding.
 * @param {WebSearchSettingsCardProps} props - Component props.
 * @returns {JSX.Element}
 */
export function WebSearchSettingsCard({ store, mode }: WebSearchSettingsCardProps): JSX.Element {
  const webSearchStatus = useVanillaStore(store, (state) => state.webSearchStatus);
  const saving = useVanillaStore(store, (state) => state.webSearchSaving);
  const testing = useVanillaStore(store, (state) => state.webSearchTesting);
  const testResult = useVanillaStore(store, (state) => state.webSearchTestResult);
  const errorMessage = useVanillaStore(store, (state) => state.webSearchError);
  const statusMessage = useVanillaStore(store, (state) => state.webSearchStatusMessage);

  const activeMode = webSearchStatus.activeMode;
  const selectedProviderMeta = isWebSearchProviderId(activeMode)
    ? getWebSearchProviderMeta(activeMode)
    : null;

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [searxngUrlInput, setSearxngUrlInput] = useState(
    webSearchStatus.providers.searxng?.baseUrl || 'http://localhost:8080'
  );

  useEffect(() => {
    const savedUrl = webSearchStatus.providers.searxng?.baseUrl;
    if (savedUrl) {
      setSearxngUrlInput(savedUrl);
    }
  }, [webSearchStatus.providers.searxng?.baseUrl]);

  const handleModeChange = (nextRaw: string): void => {
    if (!isWebSearchMode(nextRaw)) {
      return;
    }
    setApiKeyInput('');
    store.getState().clearWebSearchFeedback();
    void store.getState().setWebSearchMode(nextRaw);
  };

  const handleSaveProvider = async (): Promise<void> => {
    if (!isWebSearchProviderId(activeMode)) {
      return;
    }
    if (activeMode === 'searxng') {
      await store.getState().saveWebSearchProviderConfig('searxng', { baseUrl: searxngUrlInput });
      return;
    }
    const saved = await store.getState().saveWebSearchProviderConfig(activeMode, { apiKey: apiKeyInput });
    if (saved) {
      setApiKeyInput('');
    }
  };

  const handleClearProvider = async (): Promise<void> => {
    if (!isWebSearchProviderId(activeMode)) {
      return;
    }
    setApiKeyInput('');
    await store.getState().clearWebSearchProviderConfig(activeMode);
  };

  const handleTestSearch = async (): Promise<void> => {
    const targetId = resolveTestProviderId(activeMode);
    if (targetId === 'searxng') {
      await store.getState().testWebSearchProvider('searxng', {
        baseUrl: searxngUrlInput.trim() || undefined
      });
      return;
    }
    if (targetId === 'tavily' || targetId === 'brave' || targetId === 'exa') {
      await store.getState().testWebSearchProvider(targetId, {
        apiKey: apiKeyInput.trim() || undefined
      });
      return;
    }
    await store.getState().testWebSearchProvider('duckduckgo');
  };

  const providerConfigStatus = isWebSearchProviderId(activeMode)
    ? webSearchStatus.providers[activeMode]
    : null;
  const hasSavedKey = Boolean(providerConfigStatus?.hasKey);
  const hasSavedUrl = Boolean(providerConfigStatus?.baseUrl);
  const selectId = mode === 'onboarding' ? 'onboardingWebSearchModeSelect' : 'settingsWebSearchModeSelect';
  const testBtnId = mode === 'onboarding' ? 'onboardingTestWebSearchBtn' : 'settingsTestWebSearchBtn';

  return (
    <div className="web-search-settings-card">
      <div className="settings-form-group" style={{ marginBottom: '10px' }}>
        <label htmlFor={selectId} className="settings-subtext" style={{ display: 'block', marginBottom: '4px', fontWeight: 600 }}>
          Search Provider
        </label>
        <select
          id={selectId}
          className="settings-input"
          value={activeMode}
          disabled={saving}
          onChange={(event) => handleModeChange(event.currentTarget.value)}
        >
          {WEB_SEARCH_MODE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      {selectedProviderMeta?.authKind === 'api-key' && (
        <div style={{ marginBottom: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
            <span className="settings-subtext" style={{ fontWeight: 600 }}>
              {selectedProviderMeta.label} API Key
            </span>
            <span className={hasSavedKey ? 'status-badge connected' : 'status-badge disconnected'}>
              {hasSavedKey ? 'Key Saved' : 'Not Configured'}
            </span>
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <input
              type="password"
              className="settings-input"
              style={{ flex: 1 }}
              placeholder={hasSavedKey ? 'Enter new API key to replace...' : (selectedProviderMeta.placeholder || 'API key')}
              value={apiKeyInput}
              onInput={(event) => {
                setApiKeyInput(event.currentTarget.value);
                store.getState().clearWebSearchFeedback();
              }}
            />
            <button
              type="button"
              className="btn btn-primary btn-solid-accent"
              disabled={saving || !apiKeyInput.trim()}
              onClick={() => {
                void handleSaveProvider();
              }}
            >
              Save
            </button>
            {hasSavedKey && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={saving}
                onClick={() => {
                  void handleClearProvider();
                }}
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

      {selectedProviderMeta?.authKind === 'url' && (
        <div style={{ marginBottom: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
            <span className="settings-subtext" style={{ fontWeight: 600 }}>
              SearXNG Instance URL
            </span>
            <span className={hasSavedUrl ? 'status-badge connected' : 'status-badge disconnected'}>
              {hasSavedUrl ? 'URL Saved' : 'Not Configured'}
            </span>
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <input
              type="url"
              className="settings-input"
              style={{ flex: 1 }}
              placeholder={selectedProviderMeta.placeholder || 'http://localhost:8080'}
              value={searxngUrlInput}
              onInput={(event) => {
                setSearxngUrlInput(event.currentTarget.value);
                store.getState().clearWebSearchFeedback();
              }}
            />
            <button
              type="button"
              className="btn btn-primary btn-solid-accent"
              disabled={saving || !searxngUrlInput.trim()}
              onClick={() => {
                void handleSaveProvider();
              }}
            >
              Save
            </button>
            {hasSavedUrl && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={saving}
                onClick={() => {
                  void handleClearProvider();
                }}
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

      {activeMode !== 'disabled' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '8px' }}>
          <button
            id={testBtnId}
            type="button"
            className="btn btn-outline"
            disabled={testing || saving}
            onClick={() => {
              void handleTestSearch();
            }}
          >
            {testing
              ? 'Testing...'
              : (activeMode === 'default' ? 'Test DuckDuckGo Fallback' : `Test ${selectedProviderMeta?.label || 'Search'}`)}
          </button>
        </div>
      )}

      {statusMessage && !errorMessage && (
        <div className="settings-subtext" style={{ marginTop: '8px', color: 'var(--accent)' }}>
          {statusMessage}
        </div>
      )}

      {errorMessage && (
        <div className="settings-subtext" style={{ marginTop: '8px', color: 'var(--danger, #e5484d)' }}>
          {errorMessage}
        </div>
      )}

      {testResult?.ok && (
        <div className="settings-subtext" style={{ marginTop: '8px' }}>
          {testResult.providerLabel}: {testResult.resultCount} result{testResult.resultCount === 1 ? '' : 's'} in {testResult.latencyMs}ms
          {testResult.results[0]?.title ? ` — "${testResult.results[0].title}"` : ''}
        </div>
      )}
    </div>
  );
}
