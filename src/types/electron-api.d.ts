import type { AppUpdatePhase, AppUpdateState } from '../shared/app-updates';
import type {
  ToolApprovalDecision,
  ToolApprovalSettings,
  ToolLifecycleEvent
} from '../shared/tool-runtime';

export type { AppUpdatePhase, AppUpdateState, ToolApprovalDecision, ToolApprovalSettings, ToolLifecycleEvent };

export type AppTheme = 'light' | 'dark';

export interface UsageDisplaySettings {
  showPerMessageUsage: boolean;
  showConversationUsage: boolean;
}

export type WebSearchProviderId = 'duckduckgo' | 'tavily' | 'brave' | 'exa' | 'searxng';

export type WebSearchMode = 'default' | WebSearchProviderId | 'disabled';

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
}

export interface WebSearchProviderConfigStatus {
  hasKey?: boolean;
  baseUrl?: string | null;
  updatedAt: string | null;
}

export interface WebSearchStatus {
  activeMode: WebSearchMode;
  providers: Record<WebSearchProviderId, WebSearchProviderConfigStatus>;
}

export interface WebSearchSaveConfigInput {
  apiKey?: string;
  baseUrl?: string;
}

export interface WebSearchTestResult {
  ok: boolean;
  providerId: WebSearchProviderId;
  providerLabel: string;
  resultCount: number;
  results: WebSearchResultItem[];
  latencyMs: number;
  error?: string;
}

export type ReasoningEffort = 'none' | 'low' | 'medium' | 'high' | 'xhigh';

export type DirectByokProviderId = 'openai' | 'anthropic' | 'google';

export interface DirectByokProviderStatus {
  hasKey: boolean;
  updatedAt: string | null;
}

export type DirectByokStatusMap = Record<DirectByokProviderId, DirectByokProviderStatus>;

export interface DirectByokModelEntry {
  id: string;
  name: string;
  source: 'discovered' | 'curated';
}

export interface DirectByokProviderModels {
  providerId: DirectByokProviderId;
  providerLabel: string;
  models: DirectByokModelEntry[];
  discoveryError?: string;
}

export interface DirectByokTestResult {
  ok: boolean;
  modelCount: number;
  models: DirectByokModelEntry[];
  latencyMs: number;
  error?: string;
}

export interface OpenAiCompatProfile {
  id: string;
  name: string;
  presetId: 'ollama' | 'lmstudio' | 'llamacpp' | 'alibaba' | 'xai' | 'deepseek' | 'custom';
  baseUrl: string;
  hasApiKey: boolean;
  manualModels: string[];
  alibabaRegion?: 'intl' | 'cn' | 'us';
  alibabaSearchStrategy?: 'turbo' | 'max' | 'agent';
  createdAt: string;
  updatedAt: string;
}

export interface OpenAiCompatSaveInput {
  id?: string | null;
  name?: string;
  presetId?: string;
  baseUrl?: string;
  apiKey?: string | null;
  clearApiKey?: boolean;
  manualModels?: string[] | string;
  alibabaRegion?: 'intl' | 'cn' | 'us';
  alibabaSearchStrategy?: 'turbo' | 'max' | 'agent';
}

export interface OpenAiCompatModelEntry {
  id: string;
  name: string;
  source: 'discovered' | 'manual';
}

export interface OpenAiCompatProfileModels {
  profileId: string;
  profileName: string;
  presetId: OpenAiCompatProfile['presetId'];
  models: OpenAiCompatModelEntry[];
  discoveryError?: string;
}

export interface OpenAiCompatTestResult {
  ok: boolean;
  modelCount: number;
  models: OpenAiCompatModelEntry[];
  latencyMs: number;
  error?: string;
}

export interface ActionTemplate {
  id: number;
  sync_id?: string | null;
  name: string;
  prompt: string;
  template_hotkey?: string | null;
  templateHotkey?: string | null;
  allow_pre_send_input?: number | boolean;
  allow_screenshot_input?: number | boolean;
  allow_image_input?: number | boolean;
  allow_pdf_input?: number | boolean;
  enable_web_search?: number | boolean;
  enable_web_fetch?: number | boolean;
  reasoning_effort?: ReasoningEffort | null;
  deleted_at?: string | null;
  last_modified_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export type ActionTemplateInput = Omit<ActionTemplate, 'id' | 'created_at' | 'updated_at'>;

export interface InteractionRecord {
  id: number;
  conversation_id: string | null;
  turn_index: number;
  template_id: number | null;
  template_name: string | null;
  title?: string | null;
  model: string;
  prompt_text: string;
  input_text?: string | null;
  response_text?: string | null;
  attachments_json?: string | null;
  usage_json?: string | null;
  tool_activity_json?: string | null;
  status: string;
  error?: string | null;
  deleted_at?: string | null;
  last_modified_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ConversationMetadata {
  id?: string;
  conversation_id: string;
  template_id: number | null;
  template_name: string | null;
  title?: string | null;
  model: string;
  turn_count?: number;
  latest_time?: string;
  created_at?: string;
  updated_at?: string;
  preview_text?: string | null;
}

export interface OneOffActionFolderSummary {
  folderKey: string;
  templateId: number | null;
  name: string;
  isDeletedGroup: boolean;
  count: number;
  latestTime: string;
}

export interface ChatGptModelEntry {
  slug: string;
  displayName: string;
  supportedFeatures?: string[];
}

export interface ChatGptStatus {
  connected: boolean;
  pending?: boolean;
  hasDirectUseGrant?: boolean;
  hasPlanUse?: boolean;
  email?: string | null;
  accountId?: string | null;
  activeAccountId?: string | null;
  accounts?: Array<{
    accountId: string;
    email?: string | null;
    label?: string | null;
    isActive?: boolean;
    hasDirectUseGrant?: boolean;
  }>;
  error?: string | null;
  revocationWarning?: string | null;
}

export interface LlmSettings {
  selectedModel?: string | null;
  temperature?: number | null;
  maxTokens?: number | null;
  [key: string]: unknown;
}

export interface SyncStatus {
  enabled?: boolean;
  syncEnabled?: boolean;
  connected?: boolean;
  configured?: boolean;
  syncing?: boolean;
  state?: string;
  lastSyncAt?: string | null;
  error?: string | null;
  lastError?: string | null;
  email?: string | null;
}

export interface ElectronAPI {
  isDevMode: boolean;
  isDebugLogEnabled: boolean;
  platform: NodeJS.Platform;

  logToMain(level: string, message: string, meta?: unknown): void;

  getTemplates(): Promise<ActionTemplate[]>;
  addTemplate(template: ActionTemplateInput): Promise<unknown>;
  updateTemplate(id: number, template: Partial<ActionTemplateInput>): Promise<unknown>;
  deleteTemplate(id: number): Promise<unknown>;

  onSelectedTextCaptured(callback: (text: string) => void): void;
  onTextCaptureFailed(callback: () => void): void;

  minimizeWindow(): void;
  maximizeWindow(): void;
  closeWindow(): void;
  isWindowMaximized(): Promise<boolean>;
  onWindowMaximizeStateChanged(callback: (isMaximized: boolean) => void): void;

  getAppVersion(): Promise<string>;
  getAppUpdateStatus(): Promise<AppUpdateState>;
  checkForAppUpdates(options?: { prompt?: boolean }): Promise<AppUpdateState>;
  downloadAppUpdate(): Promise<{ success: boolean; state: AppUpdateState; error?: string }>;
  installAppUpdate(): Promise<{ success: boolean; error?: string }>;
  openAppUpdateReleases(): Promise<{ success: boolean; error?: string }>;
  skipAppUpdateVersion(version: string): Promise<AppUpdateState>;
  onAppUpdateStatusChanged(callback: (payload: AppUpdateState) => void): void;
  getHotkey(): Promise<string>;
  updateHotkey(newHotkey: string): Promise<Record<string, unknown>>;
  disableHotkey(): Promise<unknown>;
  enableHotkey(): Promise<unknown>;
  getLaunchAtLogin(): Promise<Record<string, unknown>>;
  setLaunchAtLogin(enabled: boolean): Promise<Record<string, unknown>>;
  getAppTheme(): Promise<AppTheme>;
  setAppTheme(theme: AppTheme): Promise<Record<string, unknown>>;
  getUsageDisplaySettings(): Promise<UsageDisplaySettings>;
  setUsageDisplaySettings(patch: Partial<UsageDisplaySettings>): Promise<{
    success: boolean;
    settings?: UsageDisplaySettings;
  }>;
  resolveToolApproval(decision: ToolApprovalDecision): Promise<{ ok: boolean; error?: string }>;
  getToolApprovalSettings(): Promise<ToolApprovalSettings>;
  setToolApprovalSettings(patch: Partial<ToolApprovalSettings>): Promise<{
    success: boolean;
    settings?: ToolApprovalSettings;
    error?: string;
  }>;
  resetBlockedFilePatterns(): Promise<{
    success: boolean;
    settings?: ToolApprovalSettings;
    error?: string;
  }>;
  onToolApprovalSettingsChanged(callback: (settings: ToolApprovalSettings) => void): void;
  onToolLifecycleEvent(callback: (event: ToolLifecycleEvent) => void): void;
  getSyncStatus(): Promise<SyncStatus>;
  connectGoogleSync(): Promise<Record<string, unknown>>;
  disconnectGoogleSync(): Promise<Record<string, unknown>>;
  runSyncNow(): Promise<Record<string, unknown>>;
  openProjectSupport(): Promise<Record<string, unknown>>;
  getSupportUrl(): Promise<string>;
  showConfirmDialog(payload: Record<string, unknown>): Promise<Record<string, unknown>>;
  onAppThemeChanged(callback: (theme: AppTheme) => void): void;
  onUsageDisplaySettingsChanged(callback: (settings: UsageDisplaySettings) => void): void;
  onSyncStatusChanged(callback: (payload: SyncStatus) => void): void;
  onSyncDataChanged(callback: (payload: Record<string, unknown>) => void): void;

  onShowOnboarding(callback: (payload: Record<string, unknown>) => void): void;
  setOnboardingSeen(seen: boolean): Promise<unknown>;
  checkOnboarding(): Promise<Record<string, unknown>>;
  checkAccessibilityPermission(): Promise<Record<string, unknown>>;

  getDefaultTemplateId(): Promise<string | number | null>;
  setDefaultTemplateId(id: string | number | null): Promise<{ success?: boolean; id?: string | number | null; error?: string }>;

  templateSelected(
    template: ActionTemplate | null,
    capturedText: string,
    executionContext?: Record<string, unknown>
  ): Promise<unknown>;
  templateSelectionCancelled(): Promise<unknown>;
  runTemplateFromMain(templateId: number): Promise<unknown>;

  onProcessTemplateBackground(callback: (data: Record<string, unknown>) => void): void;
  responseReady(responseText: string): Promise<unknown>;

  replaceTextAndClose(text: string): Promise<unknown>;
  openMainWindow(payload?: Record<string, unknown>): Promise<unknown>;
  closeResponseReview(): Promise<unknown>;
  cancelResponseStreaming(): Promise<unknown>;
  setReviewWindowLayout(mode: string): Promise<unknown>;
  getResponseReviewBootstrap(): Promise<Record<string, unknown> | null>;
  promptSendFailed(error: unknown): Promise<unknown>;

  onStopMonitoring(callback: () => void): void;

  responseUpdate(responseText: string): Promise<unknown>;
  responseComplete(): Promise<unknown>;
  onResponseUpdate(callback: (responseText: string) => void): void;
  onResponseComplete(callback: () => void): void;
  onEnterReviewMode(callback: (payload: Record<string, unknown>) => void): void;
  onExitReviewMode(callback: (payload: Record<string, unknown>) => void): void;
  onReviewResponseUpdate(callback: (payload: Record<string, unknown>) => void): void;
  onReviewResponseComplete(callback: (payload: Record<string, unknown>) => void): void;
  onReviewLayoutUpdated(callback: (payload: Record<string, unknown>) => void): void;
  onMainResponseUpdate(callback: (payload: Record<string, unknown>) => void): void;
  onMainResponseComplete(callback: (payload: Record<string, unknown>) => void): void;
  onOpenConversationInMain(callback: (payload: Record<string, unknown>) => void): void;

  getOpenRouterKeyStatus(): Promise<Record<string, unknown>>;
  getOpenRouterAuthStatus(): Promise<Record<string, unknown>>;
  setOpenRouterApiKey(apiKey: string): Promise<Record<string, unknown>>;
  startOpenRouterOAuth(): Promise<Record<string, unknown>>;
  cancelOpenRouterOAuth(): Promise<Record<string, unknown>>;
  onOpenRouterAuthChanged(callback: (payload: Record<string, unknown>) => void): void;

  getChatGptStatus(): Promise<ChatGptStatus>;
  startChatGptAuth(options?: Record<string, unknown>): Promise<Record<string, unknown>>;
  cancelChatGptAuth(): Promise<Record<string, unknown>>;
  disconnectChatGpt(): Promise<Record<string, unknown>>;
  getChatGptModels(): Promise<ChatGptModelEntry[]>;
  onChatGptStatusChanged(callback: (payload: ChatGptStatus) => void): void;

  getOpenAiCompatProfiles(): Promise<OpenAiCompatProfile[]>;
  saveOpenAiCompatProfile(profileInput: OpenAiCompatSaveInput): Promise<{
    success: boolean;
    profile?: OpenAiCompatProfile;
    profiles?: OpenAiCompatProfile[];
    error?: string;
  }>;
  deleteOpenAiCompatProfile(profileId: string): Promise<{
    success: boolean;
    profiles?: OpenAiCompatProfile[];
    error?: string;
  }>;
  testOpenAiCompatConnection(testInput: Record<string, unknown>): Promise<OpenAiCompatTestResult>;
  getOpenAiCompatModels(): Promise<OpenAiCompatProfileModels[]>;
  onOpenAiCompatProfilesChanged(callback: (profiles: OpenAiCompatProfile[]) => void): void;

  getDirectByokStatus(): Promise<DirectByokStatusMap>;
  saveDirectByokKey(providerId: DirectByokProviderId, apiKey: string): Promise<{
    success: boolean;
    status?: DirectByokStatusMap;
    error?: string;
  }>;
  clearDirectByokKey(providerId: DirectByokProviderId): Promise<{
    success: boolean;
    status?: DirectByokStatusMap;
    error?: string;
  }>;
  testDirectByokConnection(providerId: DirectByokProviderId, apiKey?: string | null): Promise<DirectByokTestResult>;
  getDirectByokModels(): Promise<DirectByokProviderModels[]>;
  onDirectByokChanged(callback: (status: DirectByokStatusMap) => void): void;

  getWebSearchStatus(): Promise<WebSearchStatus>;
  setWebSearchMode(mode: WebSearchMode): Promise<{
    success: boolean;
    status?: WebSearchStatus;
    error?: string;
  }>;
  saveWebSearchProviderConfig(providerId: WebSearchProviderId, config: WebSearchSaveConfigInput): Promise<{
    success: boolean;
    status?: WebSearchStatus;
    error?: string;
  }>;
  clearWebSearchProviderConfig(providerId: WebSearchProviderId): Promise<{
    success: boolean;
    status?: WebSearchStatus;
    error?: string;
  }>;
  testWebSearchProvider(
    providerId: WebSearchProviderId,
    overrideConfig?: WebSearchSaveConfigInput,
    query?: string
  ): Promise<WebSearchTestResult>;
  onWebSearchChanged(callback: (status: WebSearchStatus) => void): void;

  getLlmSettings(): Promise<LlmSettings>;
  getProviderModelOverrides(): Promise<Record<string, string>>;
  setProviderModelOverride(providerKey: string, modelId: string | null): Promise<Record<string, unknown>>;
  getProviderModelCatalog(): Promise<Record<string, unknown>>;
  onProviderModelOverridesChanged(callback: (payload: Record<string, unknown>) => void): void;
  onProviderModelCatalogChanged(callback: (payload: Record<string, unknown>) => void): void;
  setSelectedModel(modelId: string): Promise<Record<string, unknown>>;
  onSelectedModelChanged(callback: (modelId: string) => void): void;
  onModelsUpdated(callback: (payload: { provider?: 'chatgpt' | 'direct-byok' | 'openai-compat' }) => void): void;
  onModelDiscoveryWarning(callback: (payload: { message: string }) => void): void;
  consumeModelDiscoveryWarnings(): Promise<Array<{ message: string }>>;
  setLlmParams(params: Record<string, unknown>): Promise<Record<string, unknown>>;
  openExternalUrl(url: string): Promise<Record<string, unknown>>;
  copyTextToClipboard(text: string): Promise<Record<string, unknown>>;
  resolveAttachmentFile(payload: Record<string, unknown>): Promise<Record<string, unknown>>;
  inspectAttachmentFile(payload: { path: string; name?: string; mimeType?: string }): Promise<{
    success: boolean;
    attachment?: {
      kind: 'image' | 'pdf' | 'document' | 'gif' | 'video';
      type: 'image' | 'pdf' | 'document' | 'gif' | 'video';
      name: string;
      mimeType: string;
      path: string;
      sizeBytes: number;
      charCount?: number;
      truncated?: boolean;
      truncationSummary?: string;
      embeddedImageCount?: number;
      width?: number;
      height?: number;
      durationSec?: number;
      frameCount?: number;
      isAnimated?: boolean;
      hasAudio?: boolean;
      videoCodec?: string;
      audioCodec?: string;
      previewDataUrl?: string;
    };
    error?: string;
  }>;
  captureScreenshotAttachment(): Promise<Record<string, unknown>>;
  readAttachmentPreview(payload: { relativePath: string; mimeType?: string }): Promise<{ success: boolean; dataUrl?: string; error?: string }>;
  getAudioTranscriptionCapability(): Promise<{
    available: boolean;
    providers: Array<{ providerId: string; label: string }>;
    preferredProvider?: string;
  }>;
  transcribeAudio(arrayBuffer: ArrayBuffer): Promise<Record<string, unknown>>;

  requestLlmResponse(payload: Record<string, unknown>): Promise<Record<string, unknown>>;
  onLlmError(callback: (payload: Record<string, unknown>) => void): void;

  pickExportFile(options?: Record<string, unknown>): Promise<Record<string, unknown>>;
  pickImportFile(): Promise<Record<string, unknown>>;
  exportAppData(payload: Record<string, unknown>): Promise<Record<string, unknown>>;
  importAppData(payload: Record<string, unknown>): Promise<Record<string, unknown>>;

  getInteractions(limit?: number): Promise<InteractionRecord[]>;
  getConversationsMetadata(limit?: number, offset?: number): Promise<ConversationMetadata[]>;
  getConversationsCount(): Promise<number>;
  getRegularConversationsMetadata(limit?: number, offset?: number): Promise<ConversationMetadata[]>;
  getRegularConversationsCount(): Promise<number>;
  getOneOffActionFolders(): Promise<OneOffActionFolderSummary[]>;
  getOneOffFolderConversations(folderKey: string, limit?: number, offset?: number): Promise<ConversationMetadata[]>;
  searchInteractions(payload: Record<string, unknown>): Promise<unknown>;
  getInteractionConversation(conversationId: string): Promise<{
    success: boolean;
    interactions: InteractionRecord[];
    error?: string;
  } | InteractionRecord[]>;
  resumeInteractionConversation(conversationId: string): Promise<Record<string, unknown>>;
  forkInteractionConversation(payload: { conversationId: string; upToTurnIndex: number }): Promise<{
    success: boolean;
    conversationId?: string;
    title?: string;
    interactions?: InteractionRecord[];
    error?: string;
  }>;
  deleteInteraction(id: number): Promise<unknown>;
  deleteInteractionConversation(conversationId: string): Promise<unknown>;
  previewDeleteInteractionsByPeriod(payload: Record<string, unknown>): Promise<Record<string, unknown>>;
  deleteInteractionsByPeriod(payload: Record<string, unknown>): Promise<Record<string, unknown>>;
  onInteractionCreated(callback: (interaction: InteractionRecord) => void): void;
  onInteractionUpdated(callback: (interaction: InteractionRecord) => void): void;

  getPromptTemplateCatalog(): Promise<Record<string, unknown>>;
  onPromptTemplateCatalogUpdated(callback: (payload: Record<string, unknown>) => void): void;

  onSnipOverlaySource(callback: (payload: Record<string, unknown>) => void): void;
  snipOverlayConfirm(payload: Record<string, unknown>): void;
  snipOverlayCancel(payload?: Record<string, unknown>): void;
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
