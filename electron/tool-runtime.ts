import crypto from 'node:crypto';
import type { ToolExecutionOptions, ToolResultOutput } from '@ai-sdk/provider-utils';
import {
  DEFAULT_TOOL_APPROVAL_SETTINGS,
  getToolDisplayName,
  matchesBlockedFilePatterns,
  truncateToolSummary,
  type ToolActivityEntry,
  type ToolApprovalDecision,
  type ToolApprovalDecisionAction,
  type ToolApprovalPreview,
  type ToolApprovalRequest,
  type ToolApprovalSettings,
  type ToolLifecycleEvent,
  type ToolRiskTier,
  type ToolSource
} from '../src/shared/tool-runtime';

export { matchesBlockedFilePatterns };

export const DEFAULT_STANDARD_TOOL_STEPS = 4;
export const DEFAULT_EXTENDED_READ_TOOL_STEPS = 6;
export const DEFAULT_AGENT_TOOL_STEPS = 20;
export const MAX_AGENT_TOOL_STEPS = 25;
export const MAX_TOOL_NAME_LENGTH = 64;

export const BUILTIN_RESERVED_TOOL_NAMES: ReadonlySet<string> = new Set([
  'prepare_web_search_context',
  'web_search',
  'fetch_web_page',
  'fetch_youtube_transcript',
  'read_attachment',
  'search_attachment',
  'inspect_video_frames',
  'read_video_transcript',
  'search_video_transcript',
  'list_directory',
  'search_files',
  'read_file',
  'inspect_media',
  'edit_file',
  'write_file',
  'move_file',
  'create_directory',
  'delete_file'
]);

const SCHEMA_KEYS_TO_STRIP = new Set(['$schema', '$id', 'examples']);

export interface ToolRefusalOutput {
  __actionSightToolRefusal: true;
  status: 'denied' | 'blocked';
  reason: string;
  note?: string;
}

export interface ToolPolicyContext {
  toolName: string;
  source: ToolSource;
  riskTier: ToolRiskTier;
  scopeKey: string;
  conversationId: string;
  settings: ToolApprovalSettings;
  input: unknown;
}

export interface ToolPolicyDecision {
  allowed: boolean;
  reason?: string;
}

export interface ToolDefinitionLike {
  description?: string;
  inputSchema?: unknown;
  parameters?: unknown;
  strict?: boolean;
  type?: string;
  execute?: (input: unknown, options: ToolExecutionOptions) => unknown | PromiseLike<unknown>;
  toModelOutput?: (options: {
    toolCallId: string;
    input: unknown;
    output: unknown;
  }) => ToolResultOutput | PromiseLike<ToolResultOutput>;
}

export interface ToolRegistration {
  name: string;
  displayName?: string;
  source: ToolSource;
  serverNamespace?: string;
  riskTier: ToolRiskTier;
  scopeKey?: string;
  scopeLabel?: string;
  definition: ToolDefinitionLike;
  policyCheck?: (context: ToolPolicyContext) => ToolPolicyDecision | Promise<ToolPolicyDecision>;
  buildPreview?: (input: unknown) => ToolApprovalPreview;
  summarizeInput?: (input: unknown) => string | undefined;
  summarizeResult?: (output: unknown) => string | undefined;
}

export interface ToolExecutionContext {
  conversationId: string;
  turnIndex: number;
  streamTarget: 'main' | 'review';
  signal: AbortSignal;
  onEvent: (event: ToolLifecycleEvent) => void;
}

export interface ToolAuthorizationResult {
  allowed: boolean;
  autoApproved: boolean;
  decision: ToolApprovalDecisionAction | 'auto' | 'cancelled';
  note?: string;
  reason?: string;
}

interface PendingApprovalEntry {
  request: ToolApprovalRequest;
  conversationId: string;
  resolve: (result: ToolAuthorizationResult) => void;
  cleanup: () => void;
}

/**
 * Error thrown when a tool registration collides with a reserved built-in or duplicate tool name.
 */
export class ToolCollisionError extends Error {
  /**
   * Create a ToolCollisionError instance.
   * @param message Human-readable collision description.
   */
  constructor(message: string) {
    super(message);
    this.name = 'ToolCollisionError';
  }
}

/**
 * Create a refusal sentinel returned by a wrapped tool execute() call on denial or policy block.
 * @param status Refusal classification.
 * @param reason Human-readable refusal message sent to the model.
 * @param note Optional user denial note.
 * @returns Refusal sentinel object.
 */
export function createToolRefusalOutput(
  status: 'denied' | 'blocked',
  reason: string,
  note?: string
): ToolRefusalOutput {
  return {
    __actionSightToolRefusal: true,
    status,
    reason,
    ...(note ? { note } : {})
  };
}

/**
 * Check whether a tool output value is an ActionSight refusal sentinel.
 * @param value Tool execute() return value.
 * @returns True when the value represents a denial or policy block.
 */
export function isToolRefusalOutput(value: unknown): value is ToolRefusalOutput {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { __actionSightToolRefusal?: unknown }).__actionSightToolRefusal === true
  );
}

/**
 * Normalize one identifier segment to provider-safe characters `[a-zA-Z0-9_-]`.
 * @param value Raw identifier segment.
 * @returns Sanitized non-empty segment.
 */
function sanitizeIdentifierSegment(value: string): string {
  const cleaned = value
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'tool';
}

/**
 * Sanitize a tool name for cross-provider compatibility (including OpenAI Responses `actionsight`
 * namespace, Anthropic, Gemini, and OpenRouter). External MCP tools are automatically prefixed
 * with `mcp_<server>__<tool>` and unprefixed collisions with built-ins are rejected.
 * @param rawName Raw tool name.
 * @param options Optional source and server namespace hints.
 * @returns Provider-safe tool name capped at 64 characters.
 */
export function sanitizeToolName(
  rawName: string,
  options: { source?: ToolSource; serverNamespace?: string } = {}
): string {
  const source: ToolSource = options.source ?? 'builtin';
  const trimmedName = rawName.trim();
  const trimmedNamespace = typeof options.serverNamespace === 'string'
    ? options.serverNamespace.trim()
    : '';

  if (source === 'mcp') {
    if (!trimmedNamespace) {
      if (BUILTIN_RESERVED_TOOL_NAMES.has(trimmedName.toLowerCase())) {
        throw new ToolCollisionError(
          `External tool "${trimmedName}" collides with a reserved built-in tool name and must specify a server namespace.`
        );
      }
      const fallbackRaw = trimmedName.startsWith('mcp_') ? trimmedName : `mcp_external__${trimmedName}`;
      return clampToolNameLength(sanitizeIdentifierSegment(fallbackRaw), fallbackRaw);
    }

    const nsSegment = sanitizeIdentifierSegment(trimmedNamespace).toLowerCase();
    const nameSegment = sanitizeIdentifierSegment(trimmedName);
    const prefixed = `mcp_${nsSegment}__${nameSegment}`;
    return clampToolNameLength(prefixed, `${trimmedNamespace}::${trimmedName}`);
  }

  const sanitizedBuiltin = sanitizeIdentifierSegment(trimmedName);
  return clampToolNameLength(sanitizedBuiltin, trimmedName);
}

/**
 * Cap a sanitized tool name to MAX_TOOL_NAME_LENGTH while preserving uniqueness via a short hash.
 * @param sanitized Sanitized candidate name.
 * @param original Full unsanitized identifier used for deterministic hashing.
 * @returns Tool name no longer than 64 characters.
 */
function clampToolNameLength(sanitized: string, original: string): string {
  if (sanitized.length <= MAX_TOOL_NAME_LENGTH) {
    return sanitized;
  }
  const digest = crypto.createHash('sha256').update(original).digest('hex').slice(0, 8);
  const prefixLength = MAX_TOOL_NAME_LENGTH - digest.length - 1;
  const trimmedPrefix = sanitized.slice(0, prefixLength).replace(/_+$/, '');
  return `${trimmedPrefix}_${digest}`;
}

/**
 * Recursively strip provider-incompatible metadata keys from a plain JSON Schema object.
 * @param value Raw schema node.
 * @returns Cleaned schema node.
 */
function cleanJsonSchemaNode(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => cleanJsonSchemaNode(item));
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  const source = value as Record<string, unknown>;
  const cleaned: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(source)) {
    if (SCHEMA_KEYS_TO_STRIP.has(key)) {
      continue;
    }
    cleaned[key] = cleanJsonSchemaNode(entry);
  }
  return cleaned;
}

/**
 * Detect whether a schema object is a Zod schema instance rather than a plain JSON Schema.
 * @param schema Candidate schema object.
 * @returns True for Zod schemas.
 */
function isZodSchema(schema: unknown): boolean {
  if (!schema || typeof schema !== 'object') {
    return false;
  }
  const candidate = schema as { _zod?: unknown; _def?: unknown; safeParse?: unknown };
  return Boolean(candidate._zod || candidate._def || typeof candidate.safeParse === 'function');
}

/**
 * Sanitize a raw JSON Schema for strict cross-provider compatibility while leaving Zod schemas intact.
 * @param schema Candidate tool input schema.
 * @returns Sanitized JSON Schema or original Zod schema.
 */
export function sanitizeJsonSchemaForProviders(schema: unknown): unknown {
  if (!schema || typeof schema !== 'object' || isZodSchema(schema)) {
    return schema;
  }
  const cleaned = cleanJsonSchemaNode(schema) as Record<string, unknown>;
  if (!cleaned.type) {
    cleaned.type = 'object';
  }
  if (cleaned.type === 'object' && (!cleaned.properties || typeof cleaned.properties !== 'object')) {
    cleaned.properties = {};
  }
  return cleaned;
}

/**
 * Resolve the effective multi-step tool budget for a single execution pass.
 * @param params Request override and active tool flags.
 * @returns Positive integer step limit capped at MAX_AGENT_TOOL_STEPS.
 */
export function resolveEffectiveToolStepBudget(params: {
  requestedMaxSteps?: number | null;
  hasWebSearchOrAttachmentTools: boolean;
  hasAgentTools: boolean;
}): number {
  const requested = params.requestedMaxSteps;
  if (typeof requested === 'number' && Number.isFinite(requested) && requested > 0) {
    return Math.min(MAX_AGENT_TOOL_STEPS, Math.max(1, Math.floor(requested)));
  }
  if (params.hasAgentTools) {
    return DEFAULT_AGENT_TOOL_STEPS;
  }
  if (params.hasWebSearchOrAttachmentTools) {
    return DEFAULT_EXTENDED_READ_TOOL_STEPS;
  }
  return DEFAULT_STANDARD_TOOL_STEPS;
}

/**
 * Format a single arbitrary value concisely for approval preview cards.
 * @param value Raw argument value.
 * @returns Bounded display string.
 */
function formatPreviewValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') {
    return value.length > 240 ? `${value.slice(0, 237)}...` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  try {
    const serialized = JSON.stringify(value);
    return serialized.length > 240 ? `${serialized.slice(0, 237)}...` : serialized;
  } catch {
    return String(value);
  }
}

/**
 * Build a default key/value approval preview for generic or MCP tools.
 * @param toolName Registered tool name.
 * @param displayName Human-readable tool label.
 * @param input Parsed tool input object.
 * @returns Key/value ToolApprovalPreview payload.
 */
export function buildKeyValuePreview(
  toolName: string,
  displayName: string,
  input: unknown
): ToolApprovalPreview {
  const entries: Array<{ key: string; value: string }> = [];
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      entries.push({ key, value: formatPreviewValue(value) });
      if (entries.length >= 16) {
        break;
      }
    }
  } else if (input !== undefined) {
    entries.push({ key: 'input', value: formatPreviewValue(input) });
  }
  return {
    kind: 'key-value',
    title: displayName,
    subtitle: toolName,
    entries
  };
}

/**
 * Registry that sanitizes tool names and prevents collisions with reserved built-in or duplicate names.
 */
export class ToolRegistry {
  private readonly entries: Map<string, { sanitizedName: string; registration: ToolRegistration }>;

  /**
   * Create an empty ToolRegistry.
   */
  constructor() {
    this.entries = new Map();
  }

  /**
   * Register a tool after sanitizing its name and checking for collisions.
   * @param registration Tool registration metadata and definition.
   * @returns Assigned sanitized tool name.
   */
  register(registration: ToolRegistration): string {
    if (registration.source === 'mcp' && BUILTIN_RESERVED_TOOL_NAMES.has(registration.name.trim().toLowerCase()) && !registration.serverNamespace) {
      throw new ToolCollisionError(
        `External tool "${registration.name}" cannot shadow reserved built-in tool name "${registration.name}".`
      );
    }

    const sanitizedName = sanitizeToolName(registration.name, {
      source: registration.source,
      serverNamespace: registration.serverNamespace
    });

    if (registration.source === 'mcp' && BUILTIN_RESERVED_TOOL_NAMES.has(sanitizedName.toLowerCase())) {
      throw new ToolCollisionError(
        `External tool "${registration.name}" sanitized to reserved built-in tool name "${sanitizedName}".`
      );
    }

    if (this.entries.has(sanitizedName)) {
      throw new ToolCollisionError(`Tool "${sanitizedName}" is already registered.`);
    }

    this.entries.set(sanitizedName, { sanitizedName, registration });
    return sanitizedName;
  }

  /**
   * Check whether a tool name is already registered.
   * @param name Sanitized tool name.
   * @returns True if registered.
   */
  has(name: string): boolean {
    return this.entries.has(name);
  }

  /**
   * Return all registered tools in insertion order.
   * @returns Array of sanitized name and registration pairs.
   */
  list(): Array<{ sanitizedName: string; registration: ToolRegistration }> {
    return Array.from(this.entries.values());
  }

  /**
   * Remove all registrations from this registry.
   */
  clear(): void {
    this.entries.clear();
  }
}

/**
 * In-memory main-process permission gate that pauses write and destructive tool calls inside
 * execute() until approved, denied, or aborted via AbortSignal.
 */
export class ToolApprovalGate {
  private readonly getSettings: () => ToolApprovalSettings;
  private readonly chatWriteGrants: Map<string, Set<string>>;
  private readonly pendingRequests: Map<string, PendingApprovalEntry>;
  private readonly conversationQueues: Map<string, Promise<void>>;

  /**
   * Create a ToolApprovalGate instance.
   * @param options Gate configuration including live settings reader.
   */
  constructor(options: { getSettings?: () => ToolApprovalSettings } = {}) {
    this.getSettings = options.getSettings ?? (() => DEFAULT_TOOL_APPROVAL_SETTINGS);
    this.chatWriteGrants = new Map();
    this.pendingRequests = new Map();
    this.conversationQueues = new Map();
  }

  /**
   * Return the current effective tool approval settings.
   * @returns Current ToolApprovalSettings.
   */
  getCurrentSettings(): ToolApprovalSettings {
    return this.getSettings();
  }

  /**
   * Check whether all write tools in the given conversation and scope are auto-allowed for this chat.
   * @param conversationId Active conversation ID.
   * @param scopeKey Scope identifier (for example folder path or server namespace).
   * @returns True when an in-memory grant exists.
   */
  hasChatWriteGrant(conversationId: string, scopeKey: string): boolean {
    const scopes = this.chatWriteGrants.get(conversationId);
    return Boolean(scopes && scopes.has(scopeKey));
  }

  /**
   * Record an in-memory write grant for all write tools in the specified conversation and scope.
   * @param conversationId Active conversation ID.
   * @param scopeKey Scope identifier.
   */
  private grantChatWrite(conversationId: string, scopeKey: string): void {
    let scopes = this.chatWriteGrants.get(conversationId);
    if (!scopes) {
      scopes = new Set();
      this.chatWriteGrants.set(conversationId, scopes);
    }
    scopes.add(scopeKey);
  }

  /**
   * Clear all in-memory write grants belonging to a conversation.
   * @param conversationId Conversation ID to clear.
   */
  clearConversationGrants(conversationId: string): void {
    this.chatWriteGrants.delete(conversationId);
  }

  /**
   * Return the count of currently paused approval requests.
   * @returns Pending request count.
   */
  getPendingCount(): number {
    return this.pendingRequests.size;
  }

  /**
   * Authorize a single tool invocation, pausing sequentially per conversation when approval is needed.
   * @param params Tool invocation metadata, AbortSignal, and lifecycle emitter.
   * @returns Authorization outcome.
   */
  async authorize(params: {
    callId: string;
    conversationId: string;
    turnIndex: number;
    streamTarget: 'main' | 'review';
    toolName: string;
    displayName: string;
    riskTier: ToolRiskTier;
    scopeKey: string;
    scopeLabel?: string;
    preview: ToolApprovalPreview;
    signal: AbortSignal;
    onEvent: (event: ToolLifecycleEvent) => void;
  }): Promise<ToolAuthorizationResult> {
    if (params.signal.aborted) {
      return {
        allowed: false,
        autoApproved: false,
        decision: 'cancelled',
        reason: 'Tool call cancelled.'
      };
    }

    if (params.riskTier === 'read') {
      return { allowed: true, autoApproved: false, decision: 'auto' };
    }

    const gatedRiskTier: 'write' | 'destructive' = params.riskTier;
    if (gatedRiskTier === 'write') {
      const settings = this.getSettings();
      if (settings.autoApproveWrites) {
        return { allowed: true, autoApproved: true, decision: 'auto' };
      }
      if (this.hasChatWriteGrant(params.conversationId, params.scopeKey)) {
        return { allowed: true, autoApproved: true, decision: 'allow-chat' };
      }
    }

    return this.runQueuedPrompt({
      ...params,
      riskTier: gatedRiskTier
    });
  }

  /**
   * Serialize approval prompts per conversation so parallel write calls resolve one at a time.
   * Re-checks auto-approve and chat-level grants when dequeuing.
   * @param params Authorization request parameters.
   * @returns Authorization outcome.
   */
  private async runQueuedPrompt(params: {
    callId: string;
    conversationId: string;
    turnIndex: number;
    streamTarget: 'main' | 'review';
    toolName: string;
    displayName: string;
    riskTier: 'write' | 'destructive';
    scopeKey: string;
    scopeLabel?: string;
    preview: ToolApprovalPreview;
    signal: AbortSignal;
    onEvent: (event: ToolLifecycleEvent) => void;
  }): Promise<ToolAuthorizationResult> {
    const previous = this.conversationQueues.get(params.conversationId) ?? Promise.resolve();
    let releaseQueue = (): void => {};
    const queueSlot = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });
    const nextTail = previous.then(() => queueSlot, () => queueSlot);
    this.conversationQueues.set(params.conversationId, nextTail);

    await previous.catch(() => undefined);

    try {
      if (params.signal.aborted) {
        return {
          allowed: false,
          autoApproved: false,
          decision: 'cancelled',
          reason: 'Tool call cancelled.'
        };
      }

      if (params.riskTier === 'write') {
        const settings = this.getSettings();
        if (settings.autoApproveWrites) {
          return { allowed: true, autoApproved: true, decision: 'auto' };
        }
        if (this.hasChatWriteGrant(params.conversationId, params.scopeKey)) {
          return { allowed: true, autoApproved: true, decision: 'allow-chat' };
        }
      }

      return await this.awaitUserDecision(params);
    } finally {
      releaseQueue();
      if (this.conversationQueues.get(params.conversationId) === nextTail) {
        this.conversationQueues.delete(params.conversationId);
      }
    }
  }

  /**
   * Emit a `tool-approval-required` event and wait for user decision or AbortSignal cancellation.
   * @param params Approval request parameters.
   * @returns Authorization outcome.
   */
  private awaitUserDecision(params: {
    callId: string;
    conversationId: string;
    turnIndex: number;
    streamTarget: 'main' | 'review';
    toolName: string;
    displayName: string;
    riskTier: 'write' | 'destructive';
    scopeKey: string;
    scopeLabel?: string;
    preview: ToolApprovalPreview;
    signal: AbortSignal;
    onEvent: (event: ToolLifecycleEvent) => void;
  }): Promise<ToolAuthorizationResult> {
    const requestId = crypto.randomUUID();
    const request: ToolApprovalRequest = {
      requestId,
      callId: params.callId,
      conversationId: params.conversationId,
      turnIndex: params.turnIndex,
      toolName: params.toolName,
      displayName: params.displayName,
      riskTier: params.riskTier,
      scopeKey: params.scopeKey,
      ...(params.scopeLabel ? { scopeLabel: params.scopeLabel } : {}),
      preview: params.preview,
      requestedAt: new Date().toISOString()
    };

    return new Promise<ToolAuthorizationResult>((resolve) => {
      let settled = false;

      const onAbort = (): void => {
        finish({
          allowed: false,
          autoApproved: false,
          decision: 'cancelled',
          reason: 'Tool call cancelled.'
        });
      };

      const cleanup = (): void => {
        params.signal.removeEventListener('abort', onAbort);
        this.pendingRequests.delete(requestId);
      };

      const finish = (result: ToolAuthorizationResult): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        params.onEvent({
          type: 'tool-approval-resolved',
          conversationId: params.conversationId,
          turnIndex: params.turnIndex,
          streamTarget: params.streamTarget,
          requestId,
          callId: params.callId,
          action: result.decision,
          ...(result.note ? { note: result.note } : {}),
          ...(result.autoApproved ? { autoApproved: true } : {})
        });
        resolve(result);
      };

      this.pendingRequests.set(requestId, {
        request,
        conversationId: params.conversationId,
        resolve: finish,
        cleanup
      });

      params.signal.addEventListener('abort', onAbort, { once: true });

      params.onEvent({
        type: 'tool-approval-required',
        conversationId: params.conversationId,
        turnIndex: params.turnIndex,
        streamTarget: params.streamTarget,
        request
      });
    });
  }

  /**
   * Resolve a paused approval request from an IPC user decision.
   * @param decision User action and optional denial note.
   * @returns Resolution status.
   */
  resolveDecision(decision: ToolApprovalDecision): { ok: boolean; error?: string } {
    if (!decision || typeof decision.requestId !== 'string' || !decision.requestId.trim()) {
      return { ok: false, error: 'Missing approval request ID.' };
    }

    const pending = this.pendingRequests.get(decision.requestId);
    if (!pending) {
      return { ok: false, error: 'Approval request is no longer pending.' };
    }

    const action = decision.action;
    if (action !== 'allow-once' && action !== 'allow-chat' && action !== 'deny') {
      return { ok: false, error: 'Invalid approval decision action.' };
    }

    const note = typeof decision.note === 'string' ? decision.note.trim() : '';

    if (action === 'allow-once') {
      pending.resolve({
        allowed: true,
        autoApproved: false,
        decision: 'allow-once'
      });
      return { ok: true };
    }

    if (action === 'allow-chat') {
      if (pending.request.riskTier !== 'write') {
        return { ok: false, error: 'Destructive tools always require per-call approval.' };
      }
      this.grantChatWrite(pending.request.conversationId, pending.request.scopeKey);
      pending.resolve({
        allowed: true,
        autoApproved: false,
        decision: 'allow-chat'
      });
      return { ok: true };
    }

    const reason = note
      ? `The user denied execution of "${pending.request.displayName}". User note: ${note}`
      : `The user denied execution of "${pending.request.displayName}".`;
    pending.resolve({
      allowed: false,
      autoApproved: false,
      decision: 'deny',
      ...(note ? { note } : {}),
      reason
    });
    return { ok: true };
  }

  /**
   * Cancel all pending approvals belonging to a single conversation.
   * @param conversationId Target conversation ID.
   * @param reason Cancellation reason message.
   * @returns Number of cancelled approval requests.
   */
  cancelConversation(conversationId: string, reason = 'Conversation switched or closed.'): number {
    const matches = Array.from(this.pendingRequests.values()).filter(
      (entry) => entry.conversationId === conversationId
    );
    for (const entry of matches) {
      entry.resolve({
        allowed: false,
        autoApproved: false,
        decision: 'cancelled',
        reason
      });
    }
    return matches.length;
  }

  /**
   * Cancel every pending approval request across all conversations (for example on app quit).
   * @param reason Cancellation reason message.
   * @returns Number of cancelled approval requests.
   */
  cancelAll(reason = 'Application shutting down.'): number {
    const all = Array.from(this.pendingRequests.values());
    for (const entry of all) {
      entry.resolve({
        allowed: false,
        autoApproved: false,
        decision: 'cancelled',
        reason
      });
    }
    return all.length;
  }
}

/**
 * Extract a concise human-readable input summary for one of the 8 built-in read tools.
 * @param toolName Registered built-in tool name.
 * @param input Parsed tool input object.
 * @returns Short summary string or undefined.
 */
function summarizeBuiltInToolInput(toolName: string, input: unknown): string | undefined {
  if (!input || typeof input !== 'object') {
    return undefined;
  }
  const args = input as Record<string, unknown>;
  switch (toolName) {
    case 'web_search':
      return truncateToolSummary(args.query);
    case 'fetch_web_page':
    case 'fetch_youtube_transcript':
      return truncateToolSummary(args.url);
    case 'read_attachment':
    case 'read_video_transcript':
      return truncateToolSummary(args.attachmentId);
    case 'search_attachment':
    case 'search_video_transcript':
      return truncateToolSummary(args.query);
    case 'inspect_video_frames': {
      if (Array.isArray(args.timestampsSec) && args.timestampsSec.length > 0) {
        return truncateToolSummary(`at ${args.timestampsSec.join(', ')}s`);
      }
      if (typeof args.startSec === 'number' || typeof args.endSec === 'number') {
        return truncateToolSummary(`${args.startSec ?? 0}s–${args.endSec ?? 'end'}s`);
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

/**
 * Extract a concise human-readable result summary for one of the 8 built-in read tools.
 * @param toolName Registered built-in tool name.
 * @param output Raw tool return value.
 * @returns Short summary string or undefined.
 */
function summarizeBuiltInToolResult(toolName: string, output: unknown): string | undefined {
  if (!output || typeof output !== 'object') {
    return undefined;
  }
  const result = output as Record<string, unknown>;
  if (toolName === 'web_search' && Array.isArray(result.results)) {
    const count = result.results.length;
    return `${count} ${count === 1 ? 'result' : 'results'}`;
  }
  if (toolName === 'fetch_web_page' || toolName === 'fetch_youtube_transcript') {
    if (typeof result.title === 'string' && result.title.trim()) {
      return truncateToolSummary(result.title);
    }
    if (result.status === 'failed' && typeof result.error === 'string') {
      return truncateToolSummary(result.error);
    }
  }
  if (toolName === 'search_attachment' || toolName === 'search_video_transcript') {
    if (Array.isArray(result.matches)) {
      const count = result.matches.length;
      return `${count} ${count === 1 ? 'match' : 'matches'}`;
    }
  }
  if (toolName === 'inspect_video_frames' && Array.isArray(result.frames)) {
    const count = result.frames.length;
    return `${count} ${count === 1 ? 'frame' : 'frames'}`;
  }
  return undefined;
}

/**
 * Convert an existing map of built-in AI SDK tools into `ToolRegistration` entries.
 * @param toolsMap Map of built-in tool names to AI SDK tool objects.
 * @returns Array of read-tier built-in registrations.
 */
export function createBuiltInToolRegistrations(toolsMap: Record<string, unknown> | null | undefined): ToolRegistration[] {
  if (!toolsMap) {
    return [];
  }
  const registrations: ToolRegistration[] = [];
  for (const [name, definition] of Object.entries(toolsMap)) {
    if (!definition || typeof definition !== 'object') {
      continue;
    }
    registrations.push({
      name,
      displayName: getToolDisplayName(name),
      source: 'builtin',
      riskTier: 'read',
      scopeKey: 'builtin',
      definition: definition as ToolDefinitionLike,
      summarizeInput: (input) => summarizeBuiltInToolInput(name, input),
      summarizeResult: (output) => summarizeBuiltInToolResult(name, output)
    });
  }
  return registrations;
}

/**
 * Shared execution wrapper that registers tools, enforces sanitization and collision rules,
 * runs policy checks and approval gates, and emits structured lifecycle events.
 */
export class ToolRuntime {
  private readonly approvalGate: ToolApprovalGate;

  /**
   * Create a ToolRuntime backed by the shared ToolApprovalGate.
   * @param approvalGate Main-process permission gate.
   */
  constructor(approvalGate: ToolApprovalGate) {
    this.approvalGate = approvalGate;
  }

  /**
   * Build an AI SDK-compatible tool map wrapped with policy checks, approval gating,
   * refusal handling, and structured lifecycle event emission.
   * @param registrations Built-in and external tool registrations.
   * @param context Active execution context.
   * @returns Sanitized tool map ready to pass into streamText/generateText.
   */
  buildExecutionToolSet(
    registrations: readonly ToolRegistration[],
    context: ToolExecutionContext
  ): Record<string, unknown> {
    const registry = new ToolRegistry();
    for (const registration of registrations) {
      registry.register(registration);
    }

    const wrappedTools: Record<string, unknown> = {};
    for (const { sanitizedName, registration } of registry.list()) {
      wrappedTools[sanitizedName] = this.wrapTool(sanitizedName, registration, context);
    }
    return wrappedTools;
  }

  /**
   * Wrap one registered tool definition with lifecycle telemetry, policy blocking, and approvals.
   * @param sanitizedName Sanitized tool name exposed to the model.
   * @param registration Original tool registration.
   * @param context Active execution context.
   * @returns Wrapped AI SDK tool definition object.
   */
  private wrapTool(
    sanitizedName: string,
    registration: ToolRegistration,
    context: ToolExecutionContext
  ): ToolDefinitionLike {
    const definition = registration.definition;
    const displayName = registration.displayName ?? getToolDisplayName(sanitizedName);
    const scopeKey = registration.scopeKey ?? (registration.serverNamespace || registration.source);
    const originalExecute = definition.execute;
    const originalToModelOutput = definition.toModelOutput;
    const rawSchema = definition.inputSchema ?? definition.parameters;
    const sanitizedSchema = rawSchema !== undefined ? sanitizeJsonSchemaForProviders(rawSchema) : undefined;

    const wrappedToModelOutput = (options: {
      toolCallId: string;
      input: unknown;
      output: unknown;
    }): ToolResultOutput | PromiseLike<ToolResultOutput> => {
      if (isToolRefusalOutput(options.output)) {
        return {
          type: 'execution-denied',
          reason: options.output.reason
        };
      }
      if (originalToModelOutput) {
        return originalToModelOutput(options);
      }
      if (typeof options.output === 'string') {
        return { type: 'text', value: options.output };
      }
      return { type: 'json', value: (options.output ?? null) as never };
    };

    const wrappedExecute = originalExecute
      ? async (input: unknown, options: ToolExecutionOptions): Promise<unknown> => {
        const callId = options.toolCallId || crypto.randomUUID();
        const startedAtMs = Date.now();
        const startedAt = new Date(startedAtMs).toISOString();
        const inputSummary = registration.summarizeInput
          ? truncateToolSummary(registration.summarizeInput(input))
          : undefined;

        const baseEntry: ToolActivityEntry = {
          callId,
          toolName: sanitizedName,
          displayName,
          riskTier: registration.riskTier,
          source: registration.source,
          status: 'running',
          ...(inputSummary ? { inputSummary } : {}),
          startedAt
        };

        context.onEvent({
          type: 'tool-start',
          conversationId: context.conversationId,
          turnIndex: context.turnIndex,
          streamTarget: context.streamTarget,
          entry: baseEntry
        });

        const settings = this.approvalGate.getCurrentSettings();
        if (registration.policyCheck) {
          const policyDecision = await registration.policyCheck({
            toolName: sanitizedName,
            source: registration.source,
            riskTier: registration.riskTier,
            scopeKey,
            conversationId: context.conversationId,
            settings,
            input
          });
          if (!policyDecision.allowed) {
            const completedAtMs = Date.now();
            const reason = policyDecision.reason || `Access blocked by policy for "${displayName}".`;
            const blockedEntry: ToolActivityEntry = {
              ...baseEntry,
              status: 'blocked',
              errorMessage: truncateToolSummary(reason),
              completedAt: new Date(completedAtMs).toISOString(),
              durationMs: completedAtMs - startedAtMs
            };
            context.onEvent({
              type: 'tool-error',
              conversationId: context.conversationId,
              turnIndex: context.turnIndex,
              streamTarget: context.streamTarget,
              entry: blockedEntry
            });
            return createToolRefusalOutput('blocked', reason);
          }
        }

        const preview = registration.buildPreview
          ? registration.buildPreview(input)
          : buildKeyValuePreview(sanitizedName, displayName, input);

        const effectiveSignal = options.abortSignal ?? context.signal;
        const authorization = await this.approvalGate.authorize({
          callId,
          conversationId: context.conversationId,
          turnIndex: context.turnIndex,
          streamTarget: context.streamTarget,
          toolName: sanitizedName,
          displayName,
          riskTier: registration.riskTier,
          scopeKey,
          scopeLabel: registration.scopeLabel,
          preview,
          signal: effectiveSignal,
          onEvent: (event) => {
            if (event.type === 'tool-approval-required') {
              context.onEvent({
                type: 'tool-start',
                conversationId: context.conversationId,
                turnIndex: context.turnIndex,
                streamTarget: context.streamTarget,
                entry: {
                  ...baseEntry,
                  status: 'awaiting-approval'
                }
              });
            }
            context.onEvent(event);
          }
        });

        if (!authorization.allowed) {
          const completedAtMs = Date.now();
          const finalStatus = authorization.decision === 'cancelled' ? 'cancelled' : 'denied';
          const reason = authorization.reason || `Tool execution was ${finalStatus}.`;
          const deniedEntry: ToolActivityEntry = {
            ...baseEntry,
            status: finalStatus,
            approvalDecision: authorization.decision === 'cancelled' ? undefined : authorization.decision,
            ...(authorization.note ? { denialNote: truncateToolSummary(authorization.note) } : {}),
            errorMessage: truncateToolSummary(reason),
            completedAt: new Date(completedAtMs).toISOString(),
            durationMs: completedAtMs - startedAtMs
          };
          context.onEvent({
            type: 'tool-error',
            conversationId: context.conversationId,
            turnIndex: context.turnIndex,
            streamTarget: context.streamTarget,
            entry: deniedEntry
          });
          return createToolRefusalOutput('denied', reason, authorization.note);
        }

        try {
          const result = await originalExecute(input, options);
          const completedAtMs = Date.now();
          const resultSummary = registration.summarizeResult
            ? truncateToolSummary(registration.summarizeResult(result))
            : undefined;
          const completedEntry: ToolActivityEntry = {
            ...baseEntry,
            status: 'completed',
            ...(resultSummary ? { resultSummary } : {}),
            ...(authorization.autoApproved ? { autoApproved: true } : {}),
            approvalDecision: authorization.decision === 'cancelled' ? undefined : authorization.decision,
            completedAt: new Date(completedAtMs).toISOString(),
            durationMs: completedAtMs - startedAtMs
          };
          context.onEvent({
            type: 'tool-result',
            conversationId: context.conversationId,
            turnIndex: context.turnIndex,
            streamTarget: context.streamTarget,
            entry: completedEntry
          });
          return result;
        } catch (error) {
          const completedAtMs = Date.now();
          const message = error instanceof Error ? error.message : String(error || 'Tool execution failed.');
          const errorEntry: ToolActivityEntry = {
            ...baseEntry,
            status: effectiveSignal.aborted ? 'cancelled' : 'error',
            errorMessage: truncateToolSummary(message),
            ...(authorization.autoApproved ? { autoApproved: true } : {}),
            approvalDecision: authorization.decision === 'cancelled' ? undefined : authorization.decision,
            completedAt: new Date(completedAtMs).toISOString(),
            durationMs: completedAtMs - startedAtMs
          };
          context.onEvent({
            type: 'tool-error',
            conversationId: context.conversationId,
            turnIndex: context.turnIndex,
            streamTarget: context.streamTarget,
            entry: errorEntry
          });
          throw error;
        }
      }
      : undefined;

    return {
      ...definition,
      ...(sanitizedSchema !== undefined ? { inputSchema: sanitizedSchema } : {}),
      ...(wrappedExecute ? { execute: wrappedExecute } : {}),
      toModelOutput: wrappedToModelOutput
    };
  }
}
