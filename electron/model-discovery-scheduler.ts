import {
  formatDirectByokModelId,
  getDirectByokProviderMeta,
  isDirectByokModelId,
  parseDirectByokModelId,
  type DirectByokProviderId
} from '../src/shared/direct-byok-providers';
import {
  formatOpenAiCompatModelId,
  isOpenAiCompatibleModelId,
  parseOpenAiCompatModelId
} from '../src/shared/openai-compatible-presets';
import type { ChatGptModelEntry } from '../src/types/electron-api';
import type { DirectByokProviderModelsResult } from './direct-byok-manager';
import type { OpenAiCompatibleProfileModelsResult } from './openai-compatible-manager';
import type { OpenRouterLogger, PrunedProviderOverride } from './openrouter-manager';

export const MODEL_DISCOVERY_TTL_MS = 24 * 60 * 60 * 1000;
export const MODEL_DISCOVERY_CHECK_INTERVAL_MS = 60 * 60 * 1000;

export type ModelDiscoveryProviderKind = 'chatgpt' | 'direct-byok' | 'openai-compat';

export interface ModelDiscoveryWarningPayload {
  message: string;
}

export interface ModelDiscoveryProvidersUpdatedPayload {
  provider: ModelDiscoveryProviderKind;
}

export interface ModelDiscoverySchedulerOpenRouterAdapter {
  isGlobalSettingsStale(ttlMs: number): boolean;
  downloadGlobalSettings(): Promise<boolean>;
  isCatalogStale(ttlMs: number): boolean;
  refreshDynamicRouting(): Promise<unknown>;
  getSelectedModel(): string;
  setSelectedModel(modelId: unknown): { success: boolean; model?: string; error?: string };
}

export interface ModelDiscoverySchedulerChatGptAdapter {
  refreshModelsIfStale(options?: { force?: boolean; ttlMs?: number }): Promise<{
    updated: boolean;
    models: ChatGptModelEntry[];
  }>;
}

export interface ModelDiscoverySchedulerDirectByokAdapter {
  refreshStaleModels(options?: { force?: boolean; ttlMs?: number }): Promise<{
    updated: boolean;
    results: DirectByokProviderModelsResult[];
    refreshedProviderIds: DirectByokProviderId[];
  }>;
}

export interface ModelDiscoverySchedulerOpenAiCompatAdapter {
  refreshStaleModels(options?: { force?: boolean; ttlMs?: number }): Promise<{
    updated: boolean;
    results: OpenAiCompatibleProfileModelsResult[];
    refreshedProfileIds: string[];
  }>;
}

export interface ModelDiscoveryPowerMonitorAdapter {
  on(event: 'resume', listener: () => void): void;
  removeListener?(event: 'resume', listener: () => void): void;
}

export interface ModelDiscoverySchedulerDeps {
  openRouterManager: ModelDiscoverySchedulerOpenRouterAdapter;
  chatGptManager: ModelDiscoverySchedulerChatGptAdapter;
  directByokManager: ModelDiscoverySchedulerDirectByokAdapter;
  openAiCompatibleManager: ModelDiscoverySchedulerOpenAiCompatAdapter;
  powerMonitor?: ModelDiscoveryPowerMonitorAdapter;
  isMainWindowVisible: () => boolean;
  onWarning: (payload: ModelDiscoveryWarningPayload) => void;
  onProviderModelsUpdated: (payload: ModelDiscoveryProvidersUpdatedPayload) => void;
  ttlMs?: number;
  checkIntervalMs?: number;
  logger?: OpenRouterLogger;
}

/**
 * Coordinates periodic 24-hour model rediscovery across all configured providers,
 * reconciles removed active models, and queues tray-hidden warning notifications.
 */
export class ModelDiscoveryScheduler {
  private readonly openRouterManager: ModelDiscoverySchedulerOpenRouterAdapter;
  private readonly chatGptManager: ModelDiscoverySchedulerChatGptAdapter;
  private readonly directByokManager: ModelDiscoverySchedulerDirectByokAdapter;
  private readonly openAiCompatibleManager: ModelDiscoverySchedulerOpenAiCompatAdapter;
  private readonly powerMonitor?: ModelDiscoveryPowerMonitorAdapter;
  private readonly isMainWindowVisible: () => boolean;
  private readonly onWarning: (payload: ModelDiscoveryWarningPayload) => void;
  private readonly onProviderModelsUpdated: (payload: ModelDiscoveryProvidersUpdatedPayload) => void;
  private readonly ttlMs: number;
  private readonly checkIntervalMs: number;
  private readonly logger: OpenRouterLogger;

  private intervalTimer: ReturnType<typeof setInterval> | null = null;
  private inFlightCycle: Promise<void> | null = null;
  private readonly pendingWarnings: string[] = [];
  private readonly handleResume = (): void => {
    void this.runRefreshCycle();
  };

  /**
   * Create a ModelDiscoveryScheduler with injected provider managers and UI callbacks.
   * @param deps - Scheduler dependencies and lifecycle callbacks.
   */
  constructor(deps: ModelDiscoverySchedulerDeps) {
    this.openRouterManager = deps.openRouterManager;
    this.chatGptManager = deps.chatGptManager;
    this.directByokManager = deps.directByokManager;
    this.openAiCompatibleManager = deps.openAiCompatibleManager;
    this.powerMonitor = deps.powerMonitor;
    this.isMainWindowVisible = deps.isMainWindowVisible;
    this.onWarning = deps.onWarning;
    this.onProviderModelsUpdated = deps.onProviderModelsUpdated;
    this.ttlMs = deps.ttlMs ?? MODEL_DISCOVERY_TTL_MS;
    this.checkIntervalMs = deps.checkIntervalMs ?? MODEL_DISCOVERY_CHECK_INTERVAL_MS;
    this.logger = deps.logger ?? console;
  }

  /**
   * Start immediate startup staleness checks, periodic background ticks, and wake-from-sleep listeners.
   */
  start(): void {
    if (this.intervalTimer) {
      return;
    }
    void this.runRefreshCycle();
    this.intervalTimer = setInterval(() => {
      void this.runRefreshCycle();
    }, this.checkIntervalMs);
    this.intervalTimer.unref?.();
    this.powerMonitor?.on('resume', this.handleResume);
  }

  /**
   * Stop the periodic timer and detach system power event listeners.
   */
  stop(): void {
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
    this.powerMonitor?.removeListener?.('resume', this.handleResume);
  }

  /**
   * Execute one staleness-aware refresh pass across all configured providers and global settings.
   * Deduplicates concurrent calls so overlapping triggers share a single pass.
   * @param options - Optional force flag to bypass TTL checks.
   */
  async runRefreshCycle(options: { force?: boolean } = {}): Promise<void> {
    if (this.inFlightCycle) {
      return this.inFlightCycle;
    }

    const cycle = this.executeRefreshCycle(Boolean(options.force)).finally(() => {
      if (this.inFlightCycle === cycle) {
        this.inFlightCycle = null;
      }
    });
    this.inFlightCycle = cycle;
    return cycle;
  }

  /**
   * Emit warning toasts when OpenRouter prunes pinned provider overrides that are no longer listed.
   * @param pruned - List of pruned provider override records.
   */
  notifyPrunedOpenRouterOverrides(pruned: PrunedProviderOverride[]): void {
    for (const item of pruned) {
      this.emitWarning(
        `Pinned model "${item.previousModelId}" for ${item.providerKey} is no longer available on OpenRouter. Switched back to Automatic.`
      );
    }
  }

  /**
   * Deliver any queued warning notifications once the main window is visible.
   */
  flushPendingWarnings(): void {
    if (!this.isMainWindowVisible() || this.pendingWarnings.length === 0) {
      return;
    }
    const messages = this.pendingWarnings.splice(0, this.pendingWarnings.length);
    for (const message of messages) {
      this.onWarning({ message });
    }
  }

  /**
   * Drain and return any queued warning notifications for renderer bootstrap pull.
   * @returns Queued warning payloads.
   */
  consumePendingWarnings(): ModelDiscoveryWarningPayload[] {
    if (this.pendingWarnings.length === 0) {
      return [];
    }
    return this.pendingWarnings.splice(0, this.pendingWarnings.length).map((message) => ({ message }));
  }

  private async executeRefreshCycle(force: boolean): Promise<void> {
    const tasks: Array<Promise<void>> = [
      this.refreshGlobalSettings(force),
      this.refreshOpenRouterCatalog(force),
      this.refreshChatGpt(force),
      this.refreshDirectByok(force),
      this.refreshOpenAiCompat(force)
    ];
    await Promise.allSettled(tasks);
  }

  private async refreshGlobalSettings(force: boolean): Promise<void> {
    try {
      if (force || this.openRouterManager.isGlobalSettingsStale(this.ttlMs)) {
        await this.openRouterManager.downloadGlobalSettings();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn('[ModelDiscoveryScheduler] Global settings refresh failed:', message);
    }
  }

  private async refreshOpenRouterCatalog(force: boolean): Promise<void> {
    try {
      if (force || this.openRouterManager.isCatalogStale(this.ttlMs)) {
        await this.openRouterManager.refreshDynamicRouting();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn('[ModelDiscoveryScheduler] OpenRouter catalog refresh failed:', message);
    }
  }

  private async refreshChatGpt(force: boolean): Promise<void> {
    try {
      const result = await this.chatGptManager.refreshModelsIfStale({ force, ttlMs: this.ttlMs });
      if (result.updated && result.models.length > 0) {
        this.onProviderModelsUpdated({ provider: 'chatgpt' });
        this.reconcileChatGptSelectedModel(result.models);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn('[ModelDiscoveryScheduler] ChatGPT refresh failed:', message);
    }
  }

  private async refreshDirectByok(force: boolean): Promise<void> {
    try {
      const result = await this.directByokManager.refreshStaleModels({ force, ttlMs: this.ttlMs });
      if (result.updated) {
        this.onProviderModelsUpdated({ provider: 'direct-byok' });
        this.reconcileDirectByokSelectedModel(result.results, result.refreshedProviderIds);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn('[ModelDiscoveryScheduler] Direct BYOK refresh failed:', message);
    }
  }

  private async refreshOpenAiCompat(force: boolean): Promise<void> {
    try {
      const result = await this.openAiCompatibleManager.refreshStaleModels({ force, ttlMs: this.ttlMs });
      if (result.updated) {
        this.onProviderModelsUpdated({ provider: 'openai-compat' });
        this.reconcileOpenAiCompatSelectedModel(result.results, result.refreshedProfileIds);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn('[ModelDiscoveryScheduler] OpenAI-compatible refresh failed:', message);
    }
  }

  private reconcileChatGptSelectedModel(models: ChatGptModelEntry[]): void {
    if (models.length === 0) {
      return;
    }
    const selectedModel = this.openRouterManager.getSelectedModel();
    if (!selectedModel.startsWith('chatgpt:')) {
      return;
    }
    const oldSlug = selectedModel.slice('chatgpt:'.length);
    if (models.some((entry) => entry.slug === oldSlug)) {
      return;
    }
    const replacement = models[0];
    const nextModelId = `chatgpt:${replacement.slug}`;
    this.openRouterManager.setSelectedModel(nextModelId);
    this.emitWarning(
      `Model "${oldSlug}" is no longer available on ChatGPT Plan. Switched to "${replacement.displayName || replacement.slug}".`
    );
  }

  private reconcileDirectByokSelectedModel(
    results: DirectByokProviderModelsResult[],
    refreshedProviderIds: DirectByokProviderId[]
  ): void {
    const selectedModel = this.openRouterManager.getSelectedModel();
    if (!isDirectByokModelId(selectedModel)) {
      return;
    }
    const parsed = parseDirectByokModelId(selectedModel);
    if (!parsed || !refreshedProviderIds.includes(parsed.providerId)) {
      return;
    }
    const providerResult = results.find((entry) => entry.providerId === parsed.providerId);
    if (!providerResult || providerResult.models.length === 0) {
      return;
    }
    if (providerResult.models.some((entry) => entry.id === parsed.modelId)) {
      return;
    }

    const curatedModels = getDirectByokProviderMeta(parsed.providerId)?.curatedModels ?? [];
    const curatedMatch = curatedModels.find((curated) => (
      providerResult.models.some((available) => available.id === curated.id)
    ));
    const replacement = curatedMatch
      ? providerResult.models.find((available) => available.id === curatedMatch.id)!
      : providerResult.models[0];

    const nextModelId = formatDirectByokModelId(parsed.providerId, replacement.id);
    this.openRouterManager.setSelectedModel(nextModelId);
    this.emitWarning(
      `Model "${parsed.modelId}" is no longer available on ${providerResult.providerLabel}. Switched to "${replacement.name || replacement.id}".`
    );
  }

  private reconcileOpenAiCompatSelectedModel(
    results: OpenAiCompatibleProfileModelsResult[],
    refreshedProfileIds: string[]
  ): void {
    const selectedModel = this.openRouterManager.getSelectedModel();
    if (!isOpenAiCompatibleModelId(selectedModel)) {
      return;
    }
    const parsed = parseOpenAiCompatModelId(selectedModel);
    if (!parsed || !refreshedProfileIds.includes(parsed.profileId)) {
      return;
    }
    const profileResult = results.find((entry) => entry.profileId === parsed.profileId);
    if (!profileResult || profileResult.models.length === 0) {
      return;
    }
    if (profileResult.models.some((entry) => entry.id === parsed.modelId)) {
      return;
    }

    const replacement = profileResult.models[0];
    const nextModelId = formatOpenAiCompatModelId(parsed.profileId, replacement.id);
    this.openRouterManager.setSelectedModel(nextModelId);
    this.emitWarning(
      `Model "${parsed.modelId}" is no longer available on ${profileResult.profileName}. Switched to "${replacement.name || replacement.id}".`
    );
  }

  private emitWarning(message: string): void {
    if (this.isMainWindowVisible()) {
      this.onWarning({ message });
      return;
    }
    if (!this.pendingWarnings.includes(message)) {
      this.pendingWarnings.push(message);
    }
  }
}

/**
 * Factory helper to create a ModelDiscoveryScheduler instance.
 * @param deps - Scheduler dependencies and lifecycle callbacks.
 * @returns Configured ModelDiscoveryScheduler.
 */
export function createModelDiscoveryScheduler(deps: ModelDiscoverySchedulerDeps): ModelDiscoveryScheduler {
  return new ModelDiscoveryScheduler(deps);
}
