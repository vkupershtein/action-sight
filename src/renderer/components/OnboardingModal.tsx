import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { formatHotkeyForDisplay, maskEmail } from '../modules/utils.js';
import type { SettingsStore } from '../stores/settings-store';
import { useVanillaStore } from '../stores/use-store';

export interface OnboardingModalProps {
  store: SettingsStore;
}

/**
 * Render the 4-step Onboarding Setup Wizard modal backed by SettingsStore.
 * @param {OnboardingModalProps} props - Component props.
 * @returns {JSX.Element}
 */
export function OnboardingModal({ store }: OnboardingModalProps): JSX.Element {
  const isOpen = useVanillaStore(store, (state) => state.onboardingOpen);
  const currentStep = useVanillaStore(store, (state) => state.onboardingStep);
  const onboardingHotkey = useVanillaStore(store, (state) => state.onboardingHotkey);
  const dontShowAgain = useVanillaStore(store, (state) => state.dontShowOnboardingAgain);
  const tourActive = useVanillaStore(store, (state) => state.onboardingTourActive);
  const openRouterStatus = useVanillaStore(store, (state) => state.openRouterStatus);
  const chatGptStatus = useVanillaStore(store, (state) => state.chatGptStatus);
  const syncStatus = useVanillaStore(store, (state) => state.syncStatus);
  const supportCheckoutUrl = useVanillaStore(store, (state) => state.supportCheckoutUrl);
  const customEndpoint = useVanillaStore(store, (state) => state.customEndpoint);

  const [apiKeyInput, setApiKeyInput] = useState<string>('');
  const [endpointBaseUrl, setEndpointBaseUrl] = useState<string>('');
  const [endpointApiKey, setEndpointApiKey] = useState<string>('');
  const [endpointModel, setEndpointModel] = useState<string>('');

  useEffect(() => {
    setEndpointBaseUrl(customEndpoint.baseUrl);
    setEndpointModel(customEndpoint.model);
  }, [customEndpoint.baseUrl, customEndpoint.model]);

  const handleBackdropClick = (event: MouseEvent): void => {
    if (event.target === event.currentTarget) {
      void store.getState().closeOnboarding();
    }
  };

  const handleSaveApiKey = async (): Promise<void> => {
    const saved = await store.getState().saveManualOpenRouterKey(apiKeyInput, 'onboarding');
    if (saved) {
      setApiKeyInput('');
    }
  };

  const handleSaveCustomEndpoint = async (): Promise<void> => {
    const saved = await store.getState().saveCustomEndpoint({
      baseUrl: endpointBaseUrl,
      apiKey: endpointApiKey,
      model: endpointModel
    });
    if (saved) {
      setEndpointApiKey('');
    }
  };

  const stepClass = (index: number): string => {
    const classes = ['step-nav-item'];
    if (index === currentStep) classes.push('active');
    if (index < currentStep) classes.push('completed');
    return classes.join(' ');
  };

  const chatGptButtonText = chatGptStatus.connected
    ? (chatGptStatus.hasPlanUse ? 'ChatGPT Connected' : 'Enable ChatGPT plan usage')
    : (chatGptStatus.authInProgress ? 'Connecting...' : 'Continue with ChatGPT');

  const chatGptButtonDisabled = chatGptStatus.connected
    ? Boolean(chatGptStatus.hasPlanUse || chatGptStatus.authInProgress)
    : Boolean(chatGptStatus.authInProgress);

  const chatGptBadgeText = chatGptStatus.connected
    ? (chatGptStatus.hasPlanUse
      ? `Connected (${maskEmail(chatGptStatus.email || '') || 'ChatGPT Plan'})`
      : 'Signed in (plan usage not enabled)')
    : 'Not Connected';

  const openRouterBadgeText = openRouterStatus.hasKey ? 'Connected (Key Saved)' : 'Not Connected';
  const customEndpointConnected = Boolean(customEndpoint.baseUrl && customEndpoint.model);
  const customEndpointBadgeText = customEndpointConnected
    ? `Connected (${customEndpoint.model})`
    : 'Not Connected';
  const syncBadgeText = syncStatus.connected
    ? `Connected (${maskEmail(syncStatus.userEmail || '') || 'Google Drive'})`
    : 'Not Connected';

  const formattedHotkey = onboardingHotkey
    ? formatHotkeyForDisplay(onboardingHotkey)
    : 'your hotkey';

  return (
    <div
      id="onboardingOverlay"
      className={isOpen ? 'onboarding-overlay active' : 'onboarding-overlay'}
      aria-hidden={isOpen ? 'false' : 'true'}
      style={tourActive ? { display: 'none' } : undefined}
      onClick={handleBackdropClick}
    >
      <div className="onboarding-card wizard-card" role="dialog" aria-modal="true" aria-labelledby="onboardingTitle">
        <div className="onboarding-header">
          <div className="onboarding-brand" id="onboardingTitle">
            <span className="onboarding-wordmark" aria-label="ActionSight">
              <span className="brand-dark">Action</span>
              <span className="brand-accent">Sight</span>
            </span>
            <span className="brand-sep">&bull;</span>
            <span className="brand-guide-title">Getting Started</span>
          </div>
          <button
            type="button"
            className="close-btn"
            id="closeOnboardingBtn"
            title="Close"
            aria-label="Close dialog"
            onClick={() => {
              void store.getState().closeOnboarding();
            }}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
              <path d="M1 1L9 9M9 1L1 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="onboarding-steps-bar" role="tablist">
          <button
            type="button"
            className={stepClass(0)}
            data-step-index="0"
            id="stepNav0"
            role="tab"
            aria-selected={currentStep === 0 ? 'true' : 'false'}
            aria-controls="stepPane0"
            aria-label="Step 1: AI Connection"
            onClick={() => store.getState().setOnboardingStep(0)}
          >
            <span className="step-bracket-box" aria-hidden="true">
              <span className="step-icon-active">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_onbording_step-1(2).svg" alt="" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_onbording_step-1(2).svg" alt="" />
              </span>
              <span className="step-icon-completed">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_onbording_step-1(3).svg" alt="" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_onbording_step-1(3).svg" alt="" />
              </span>
            </span>
            <span className="step-label">AI Connection</span>
          </button>

          <div className="step-connector" />

          <button
            type="button"
            className={stepClass(1)}
            data-step-index="1"
            id="stepNav1"
            role="tab"
            aria-selected={currentStep === 1 ? 'true' : 'false'}
            aria-controls="stepPane1"
            aria-label="Step 2: Cloud Sync"
            onClick={() => store.getState().setOnboardingStep(1)}
          >
            <span className="step-bracket-box" aria-hidden="true">
              <span className="step-icon-default">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_onbording_step-2(1).svg" alt="" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_onbording_step-2(1).svg" alt="" />
              </span>
              <span className="step-icon-active">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_onbording_step-2(2).svg" alt="" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_onbording_step-2(2).svg" alt="" />
              </span>
              <span className="step-icon-completed">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_onbording_step-2(3).svg" alt="" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_onbording_step-2(3).svg" alt="" />
              </span>
            </span>
            <span className="step-label">Cloud Sync</span>
          </button>

          <div className="step-connector" />

          <button
            type="button"
            className={stepClass(2)}
            data-step-index="2"
            id="stepNav2"
            role="tab"
            aria-selected={currentStep === 2 ? 'true' : 'false'}
            aria-controls="stepPane2"
            aria-label="Step 3: App Guide"
            onClick={() => store.getState().setOnboardingStep(2)}
          >
            <span className="step-bracket-box" aria-hidden="true">
              <span className="step-icon-default">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_onbording_step-3(1).svg" alt="" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_onbording_step-3(1).svg" alt="" />
              </span>
              <span className="step-icon-active">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_onbording_step-3(2).svg" alt="" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_onbording_step-3(2).svg" alt="" />
              </span>
              <span className="step-icon-completed">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_onbording_step-3(3).svg" alt="" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_onbording_step-3(3).svg" alt="" />
              </span>
            </span>
            <span className="step-label">App Guide</span>
          </button>

          <div className="step-connector" />

          <button
            type="button"
            className={stepClass(3)}
            data-step-index="3"
            id="stepNav3"
            role="tab"
            aria-selected={currentStep === 3 ? 'true' : 'false'}
            aria-controls="stepPane3"
            aria-label="Step 4: Support the Project"
            onClick={() => store.getState().setOnboardingStep(3)}
          >
            <span className="step-bracket-box" aria-hidden="true">
              <span className="step-icon-default">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_onbording_step-4(1).svg" alt="" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_onbording_step-4(1).svg" alt="" />
              </span>
              <span className="step-icon-active">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_onbording_step-4(2).svg" alt="" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_onbording_step-4(2).svg" alt="" />
              </span>
            </span>
            <span className="step-label">Support the Project</span>
          </button>
        </div>

        <div className="onboarding-body">
          <div className={currentStep === 0 ? 'onboarding-step-pane active' : 'onboarding-step-pane'} data-step-pane="0" id="stepPane0">
            <div className="onboarding-step-card">
              <h4 className="step-pane-title">AI Provider Connection</h4>
              <p className="step-pane-desc">Connect your ChatGPT plan, OpenRouter, or a local OpenAI-compatible server to start generating responses.</p>

              <div style={{ marginBottom: '14px', padding: '12px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--bg-surface)' }}>
                <div style={{ fontWeight: 600, fontSize: '13px', marginBottom: '4px' }}>ChatGPT Plus / Pro</div>
                <div className="settings-subtext" style={{ marginBottom: '8px' }}>Use your active ChatGPT subscription models directly.</div>
                <button
                  type="button"
                  id="onboardingConnectChatGptBtn"
                  className="btn btn-outline"
                  style={{ width: '100%' }}
                  disabled={chatGptButtonDisabled}
                  onClick={() => {
                    void store.getState().connectChatGpt({ source: 'onboarding' });
                  }}
                >
                  {chatGptButtonText}
                </button>
                <div
                  id="onboardingChatGptStatusBadge"
                  className={chatGptStatus.connected ? 'status-badge connected' : 'status-badge disconnected'}
                  style={{ display: chatGptStatus.connected ? 'inline-block' : 'none', marginTop: '8px' }}
                >
                  {chatGptBadgeText}
                </div>
              </div>

              <div className="auth-divider"><span>or</span></div>

              <div style={{ marginTop: '12px', padding: '12px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--bg-surface)' }}>
                <div style={{ fontWeight: 600, fontSize: '13px', marginBottom: '4px' }}>OpenRouter</div>
                <div className="settings-subtext" style={{ marginBottom: '8px' }}>Access additional providers and audio voice transcription.</div>
                <div className="step-action-row" style={{ marginBottom: '8px' }}>
                  <button
                    type="button"
                    id="onboardingConnectOpenRouterBtn"
                    className="btn btn-primary btn-solid-accent"
                    style={{ width: '100%' }}
                    onClick={() => {
                      void store.getState().connectOpenRouterOAuth('onboarding');
                    }}
                  >
                    Connect via OpenRouter OAuth
                  </button>
                </div>
                <div
                  id="onboardingOpenRouterStatusBadge"
                  className={openRouterStatus.hasKey ? 'status-badge connected' : 'status-badge disconnected'}
                  style={{ display: 'none', marginBottom: '8px' }}
                >
                  {openRouterBadgeText}
                </div>
                <div className="onboarding-input-group">
                  <input
                    type="password"
                    id="onboardingApiKeyInput"
                    className="input-field"
                    placeholder="sk-or-v1..."
                    autoComplete="off"
                    value={apiKeyInput}
                    onInput={(event) => setApiKeyInput(event.currentTarget.value)}
                  />
                  <button
                    type="button"
                    id="onboardingSaveApiKeyBtn"
                    className="btn btn-secondary"
                    onClick={() => {
                      void handleSaveApiKey();
                    }}
                  >
                    Save Key
                  </button>
                </div>
              </div>

              <div className="auth-divider"><span>or</span></div>

              <div style={{ marginTop: '12px', padding: '12px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--bg-surface)' }}>
                <div style={{ fontWeight: 600, fontSize: '13px', marginBottom: '4px' }}>Custom Endpoint (OpenAI-compatible)</div>
                <div className="settings-subtext" style={{ marginBottom: '8px' }}>
                  Run local models on Ollama, LM Studio or llama.cpp, or any hosted provider with an OpenAI-compatible API.
                </div>
                <div className="onboarding-input-group">
                  <input
                    type="text"
                    id="onboardingCustomEndpointBaseUrlInput"
                    className="input-field"
                    placeholder="http://localhost:11434/v1"
                    autoComplete="off"
                    value={endpointBaseUrl}
                    onInput={(event) => setEndpointBaseUrl(event.currentTarget.value)}
                  />
                </div>
                <div className="onboarding-input-group">
                  <input
                    type="password"
                    id="onboardingCustomEndpointApiKeyInput"
                    className="input-field"
                    placeholder="API key (optional)"
                    autoComplete="off"
                    value={endpointApiKey}
                    onInput={(event) => setEndpointApiKey(event.currentTarget.value)}
                  />
                </div>
                <div className="onboarding-input-group">
                  <input
                    type="text"
                    id="onboardingCustomEndpointModelInput"
                    className="input-field"
                    placeholder="Model (for example llama3.2)"
                    autoComplete="off"
                    value={endpointModel}
                    onInput={(event) => setEndpointModel(event.currentTarget.value)}
                  />
                  <button
                    type="button"
                    id="onboardingSaveCustomEndpointBtn"
                    className="btn btn-secondary"
                    disabled={customEndpoint.saving}
                    onClick={() => {
                      void handleSaveCustomEndpoint();
                    }}
                  >
                    {customEndpoint.saving ? 'Saving...' : 'Save & Use'}
                  </button>
                </div>
                <div
                  id="onboardingCustomEndpointStatusBadge"
                  className={customEndpointConnected ? 'status-badge connected' : 'status-badge disconnected'}
                  style={{ display: customEndpointConnected ? 'inline-block' : 'none' }}
                >
                  {customEndpointBadgeText}
                </div>
                {customEndpoint.error ? (
                  <div className="settings-subtext" role="status">
                    {customEndpoint.error}
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <div className={currentStep === 1 ? 'onboarding-step-pane active' : 'onboarding-step-pane'} data-step-pane="1" id="stepPane1">
            <div className="onboarding-step-card">
              <h4 className="step-pane-title">Google Drive Sync</h4>
              <p className="step-pane-desc">Sync actions and chat history through Google Drive.</p>

              <div className="step-action-row">
                <button
                  type="button"
                  id="onboardingConnectSyncBtn"
                  className="btn btn-primary btn-solid-accent"
                  onClick={() => {
                    void store.getState().connectGoogleSync('onboarding');
                  }}
                >
                  Connect Google Drive
                </button>
              </div>

              <div
                id="onboardingSyncStatusBadge"
                className={syncStatus.connected ? 'status-badge connected' : 'status-badge disconnected'}
                style={{ display: 'none' }}
              >
                {syncBadgeText}
              </div>

              <p className="onboarding-card-subtext">Local settings and secrets stay on this device.</p>
            </div>
          </div>

          <div className={currentStep === 2 ? 'onboarding-step-pane active' : 'onboarding-step-pane'} data-step-pane="2" id="stepPane2">
            <div className="onboarding-step-card">
              <h4 className="step-pane-title">App Guide</h4>
              <p className="step-pane-desc">Learn the main ways to use ActionSight.</p>

              <div className="step-action-row">
                <button
                  type="button"
                  id="onboardingStartTourBtn"
                  className="btn btn-outline"
                  onClick={() => store.getState().startOnboardingTour()}
                >
                  Start Guided Tour
                </button>
              </div>

              <div className="guide-feature-list">
                <div className="guide-feature-row">
                  <span className="guide-icon" aria-hidden="true">
                    <img src="../../assets/icons/day/ic_onbording-1.svg" alt="" />
                  </span>
                  <strong className="guide-label">Keyboard Shortcuts</strong>
                  <span className="guide-divider" aria-hidden="true">|</span>
                  <span className="guide-desc">Run actions from anywhere.</span>
                  <span id="onboardingHotkey" style={{ display: 'none' }}>{formattedHotkey}</span>
                </div>

                <div className="guide-feature-row">
                  <span className="guide-icon" aria-hidden="true">
                    <img src="../../assets/icons/day/ic_onbording-2.svg" alt="" />
                  </span>
                  <strong className="guide-label">Chat Mode</strong>
                  <span className="guide-divider" aria-hidden="true">|</span>
                  <span className="guide-desc">Start freeform conversations.</span>
                </div>

                <div className="guide-feature-row">
                  <span className="guide-icon" aria-hidden="true">
                    <img src="../../assets/icons/day/ic_onbording-3.svg" alt="" />
                  </span>
                  <strong className="guide-label">Screenshot Mode</strong>
                  <span className="guide-divider" aria-hidden="true">|</span>
                  <span className="guide-desc">Capture screen regions as visual context.</span>
                </div>

                <div className="guide-feature-row">
                  <span className="guide-icon" aria-hidden="true">
                    <img src="../../assets/icons/day/ic_onbording-4.svg" alt="" />
                  </span>
                  <strong className="guide-label">Web Access</strong>
                  <span className="guide-divider" aria-hidden="true">|</span>
                  <span className="guide-desc">Search and interact with web pages.</span>
                </div>

                <div className="guide-feature-row">
                  <span className="guide-icon" aria-hidden="true">
                    <img src="../../assets/icons/day/ic_onbording-5.svg" alt="" />
                  </span>
                  <strong className="guide-label">Voice Input</strong>
                  <span className="guide-divider" aria-hidden="true">|</span>
                  <span className="guide-desc">Turn spoken instructions into text.</span>
                </div>
              </div>
            </div>
          </div>

          <div className={currentStep === 3 ? 'onboarding-step-pane active' : 'onboarding-step-pane'} data-step-pane="3" id="stepPane3">
            <div className="onboarding-step-card">
              <h4 className="step-pane-title">Support the Project</h4>
              <p className="step-pane-desc">ActionSight is free and open source. All features are available to everyone.</p>
              <p className="step-pane-desc">If you find it useful, you can help fund continued development. Sponsorship is entirely optional.</p>

              <div className="step-action-row">
                <a
                  id="onboardingSupportProjectBtn"
                  className="btn-text btn-text-accent onboarding-checkout-link"
                  href={supportCheckoutUrl || undefined}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => {
                    event.preventDefault();
                    void store.getState().openProjectSupport();
                  }}
                >
                  Sponsor the Development <span aria-hidden="true">&#8599;</span>
                </a>
              </div>
              <p className="onboarding-card-subtext">Opens the Polar checkout page in your browser.</p>

              <div className="onboarding-checkbox-row" style={{ marginTop: '14px' }}>
                <label className="custom-checkbox-row">
                  <input
                    type="checkbox"
                    id="dontShowOnboardingAgain"
                    className="custom-checkbox-input"
                    checked={dontShowAgain}
                    onChange={(event) => store.getState().setDontShowOnboardingAgain(event.currentTarget.checked)}
                  />
                  <span className="custom-checkbox-mark" aria-hidden="true">
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="check-svg">
                      <path d="M2.5 6L5 8.5L9.5 3.5" stroke="#FF822E" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                  <span className="custom-checkbox-label">Don&apos;t show on startup again</span>
                </label>
              </div>
            </div>
          </div>
        </div>

        <div className="onboarding-footer">
          <div className="onboarding-actions-nav">
            <button
              type="button"
              id="onboardingBackBtn"
              className="btn-text btn-text-nav"
              disabled={currentStep === 0}
              onClick={() => store.getState().setOnboardingStep(currentStep - 1)}
            >
              &#8249; Back
            </button>
            <button
              type="button"
              id="onboardingNextBtn"
              className="btn-text btn-text-accent"
              style={{ display: currentStep === 3 ? 'none' : 'inline-flex' }}
              onClick={() => store.getState().setOnboardingStep(currentStep + 1)}
            >
              Next &#8250;
            </button>
            <button
              type="button"
              id="onboardingGotItBtn"
              className="btn-text btn-text-accent"
              style={{ display: currentStep === 3 ? 'inline-flex' : 'none' }}
              onClick={() => {
                void store.getState().closeOnboarding();
              }}
            >
              Finish &#8250;
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
