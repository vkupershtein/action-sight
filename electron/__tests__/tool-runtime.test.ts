import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compactToolActivityForPersistence,
  DEFAULT_BLOCKED_FILE_PATTERNS,
  groupConsecutiveToolActivity,
  matchesBlockedFilePatterns,
  parseToolActivityJson,
  serializeToolActivity,
  type ToolActivityEntry,
  type ToolApprovalSettings,
  type ToolLifecycleEvent
} from '../../src/shared/tool-runtime';
import {
  getToolApprovalSettings,
  resetBlockedFilePatterns,
  setToolApprovalSettings
} from '../tool-approval-settings';
import {
  isToolRefusalOutput,
  resolveEffectiveToolStepBudget,
  sanitizeJsonSchemaForProviders,
  sanitizeToolName,
  ToolApprovalGate,
  ToolCollisionError,
  ToolRegistry,
  ToolRuntime
} from '../tool-runtime';

/**
 * Create a minimal in-memory settings DB adapter for testing tool-approval-settings.
 * @returns Mock DB adapter with backing Map.
 */
function createMemorySettingsDb(): {
  store: Map<string, string>;
  getSetting: (key: string) => string | null;
  setSetting: (key: string, value: string) => void;
} {
  const store = new Map<string, string>();
  return {
    store,
    getSetting: (key: string) => store.get(key) ?? null,
    setSetting: (key: string, value: string) => {
      store.set(key, value);
    }
  };
}

/**
 * Wait for a short async tick so queued tool calls register pending requests.
 * @returns Promise resolved after a microtask/macrotask cycle.
 */
function flushAsync(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

test('sanitizeToolName prefixes MCP tools, caps to 64 chars, and blocks unprefixed built-in collisions', () => {
  assert.equal(sanitizeToolName('fetch_web_page', { source: 'builtin' }), 'fetch_web_page');
  assert.equal(
    sanitizeToolName('read-issue.details', { source: 'mcp', serverNamespace: 'GitHub!' }),
    'mcp_github__read-issue_details'
  );

  assert.throws(
    () => sanitizeToolName('fetch_web_page', { source: 'mcp' }),
    ToolCollisionError
  );
  assert.throws(
    () => sanitizeToolName('edit_file', { source: 'mcp' }),
    ToolCollisionError
  );

  const longA = sanitizeToolName('a'.repeat(80), { source: 'mcp', serverNamespace: 'server-one' });
  const longB = sanitizeToolName('a'.repeat(79) + 'b', { source: 'mcp', serverNamespace: 'server-one' });
  assert.ok(longA.length <= 64);
  assert.ok(longB.length <= 64);
  assert.notEqual(longA, longB);
});

test('ToolRegistry rejects duplicate sanitized names and reserved built-in shadowing', () => {
  const registry = new ToolRegistry();
  registry.register({
    name: 'web_search',
    source: 'builtin',
    riskTier: 'read',
    definition: {}
  });
  assert.equal(registry.has('web_search'), true);

  assert.throws(
    () => registry.register({
      name: 'web_search',
      source: 'builtin',
      riskTier: 'read',
      definition: {}
    }),
    ToolCollisionError
  );

  assert.throws(
    () => registry.register({
      name: 'delete_file',
      source: 'mcp',
      riskTier: 'destructive',
      definition: {}
    }),
    ToolCollisionError
  );
});

test('sanitizeJsonSchemaForProviders strips incompatible keys and leaves Zod-like schemas intact', () => {
  const cleaned = sanitizeJsonSchemaForProviders({
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'tool-input',
    examples: [{ path: 'a.txt' }],
    properties: {
      path: { type: 'string', examples: ['a.txt'] }
    }
  }) as Record<string, unknown>;

  assert.equal(cleaned.$schema, undefined);
  assert.equal(cleaned.$id, undefined);
  assert.equal(cleaned.examples, undefined);
  assert.equal(cleaned.type, 'object');
  assert.deepEqual(cleaned.properties, { path: { type: 'string' } });

  const fakeZod = { _def: { typeName: 'ZodObject' }, safeParse: () => ({ success: true }) };
  assert.equal(sanitizeJsonSchemaForProviders(fakeZod), fakeZod);
});

test('matchesBlockedFilePatterns enforces defaults, Windows paths, case insensitivity, and negations', () => {
  assert.equal(matchesBlockedFilePatterns('.env', DEFAULT_BLOCKED_FILE_PATTERNS), true);
  assert.equal(matchesBlockedFilePatterns('.ENV.local', DEFAULT_BLOCKED_FILE_PATTERNS), true);
  assert.equal(matchesBlockedFilePatterns('C:\\Projects\\MyApp\\.env', DEFAULT_BLOCKED_FILE_PATTERNS), true);
  assert.equal(matchesBlockedFilePatterns('apps/web/.env.production', DEFAULT_BLOCKED_FILE_PATTERNS), true);
  assert.equal(matchesBlockedFilePatterns('.env.example', DEFAULT_BLOCKED_FILE_PATTERNS), false);
  assert.equal(matchesBlockedFilePatterns('config/.env.sample', DEFAULT_BLOCKED_FILE_PATTERNS), false);
  assert.equal(matchesBlockedFilePatterns('certs/server.pem', DEFAULT_BLOCKED_FILE_PATTERNS), true);
  assert.equal(matchesBlockedFilePatterns('~/.ssh/id_ed25519', DEFAULT_BLOCKED_FILE_PATTERNS), true);
  assert.equal(matchesBlockedFilePatterns('src/index.ts', DEFAULT_BLOCKED_FILE_PATTERNS), false);
  assert.equal(matchesBlockedFilePatterns('secrets/prod/token.txt', ['secrets/**']), true);
});

test('resolveEffectiveToolStepBudget respects standard, extended read, agent, cap, and override values', () => {
  assert.equal(resolveEffectiveToolStepBudget({ hasWebSearchOrAttachmentTools: false, hasAgentTools: false }), 4);
  assert.equal(resolveEffectiveToolStepBudget({ hasWebSearchOrAttachmentTools: true, hasAgentTools: false }), 6);
  assert.equal(resolveEffectiveToolStepBudget({ hasWebSearchOrAttachmentTools: false, hasAgentTools: true }), 20);
  assert.equal(resolveEffectiveToolStepBudget({ requestedMaxSteps: 12, hasWebSearchOrAttachmentTools: false, hasAgentTools: false }), 12);
  assert.equal(resolveEffectiveToolStepBudget({ requestedMaxSteps: 99, hasWebSearchOrAttachmentTools: false, hasAgentTools: true }), 25);
});

test('ToolApprovalGate queues parallel writes, allows chat-wide write grants per scope, and always prompts destructive tools', async () => {
  const settings: ToolApprovalSettings = {
    autoApproveWrites: false,
    blockedFilePatterns: [...DEFAULT_BLOCKED_FILE_PATTERNS]
  };
  const gate = new ToolApprovalGate({ getSettings: () => settings });
  const runtime = new ToolRuntime(gate);
  const events: ToolLifecycleEvent[] = [];
  const executed: string[] = [];

  const tools = runtime.buildExecutionToolSet([
    {
      name: 'edit_file',
      source: 'builtin',
      riskTier: 'write',
      scopeKey: 'folder:/docs',
      definition: {
        execute: async (input) => {
          executed.push(`edit:${String((input as { path: string }).path)}`);
          return { ok: true };
        }
      }
    },
    {
      name: 'write_file',
      source: 'builtin',
      riskTier: 'write',
      scopeKey: 'folder:/docs',
      definition: {
        execute: async (input) => {
          executed.push(`write:${String((input as { path: string }).path)}`);
          return { ok: true };
        }
      }
    },
    {
      name: 'delete_file',
      source: 'builtin',
      riskTier: 'destructive',
      scopeKey: 'folder:/docs',
      definition: {
        execute: async (input) => {
          executed.push(`delete:${String((input as { path: string }).path)}`);
          return { ok: true };
        }
      }
    }
  ], {
    conversationId: 'conv-1',
    turnIndex: 1,
    streamTarget: 'main',
    signal: new AbortController().signal,
    onEvent: (event) => events.push(event)
  }) as Record<string, { execute: (input: unknown, options: { toolCallId: string; messages: [] }) => Promise<unknown> }>;

  const p1 = tools.edit_file.execute({ path: 'a.md' }, { toolCallId: 'c1', messages: [] });
  const p2 = tools.write_file.execute({ path: 'b.md' }, { toolCallId: 'c2', messages: [] });
  await flushAsync();

  const firstApproval = events.find((e) => e.type === 'tool-approval-required');
  assert.ok(firstApproval && firstApproval.type === 'tool-approval-required');
  assert.equal(gate.getPendingCount(), 1);

  const allowChatResult = gate.resolveDecision({
    requestId: firstApproval.request.requestId,
    action: 'allow-chat'
  });
  assert.equal(allowChatResult.ok, true);

  await Promise.all([p1, p2]);
  assert.deepEqual(executed, ['edit:a.md', 'write:b.md']);
  assert.equal(gate.hasChatWriteGrant('conv-1', 'folder:/docs'), true);
  assert.equal(gate.hasChatWriteGrant('conv-1', 'folder:/other'), false);
  assert.equal(gate.hasChatWriteGrant('conv-2', 'folder:/docs'), false);

  const deletePromise = tools.delete_file.execute({ path: 'a.md' }, { toolCallId: 'c3', messages: [] });
  await flushAsync();
  const deleteApproval = events.filter((e) => e.type === 'tool-approval-required')[1];
  assert.ok(deleteApproval && deleteApproval.type === 'tool-approval-required');
  assert.equal(deleteApproval.request.riskTier, 'destructive');

  const denyChatForDestructive = gate.resolveDecision({
    requestId: deleteApproval.request.requestId,
    action: 'allow-chat'
  });
  assert.equal(denyChatForDestructive.ok, false);

  gate.resolveDecision({
    requestId: deleteApproval.request.requestId,
    action: 'deny',
    note: 'Keep this file'
  });
  const deleteResult = await deletePromise;
  assert.equal(isToolRefusalOutput(deleteResult), true);
  assert.equal(executed.length, 2);
});

test('ToolRuntime policyCheck blocks .env even when autoApproveWrites is enabled and preserves custom toModelOutput', async () => {
  const settings: ToolApprovalSettings = {
    autoApproveWrites: true,
    blockedFilePatterns: [...DEFAULT_BLOCKED_FILE_PATTERNS]
  };
  const gate = new ToolApprovalGate({ getSettings: () => settings });
  const runtime = new ToolRuntime(gate);
  const events: ToolLifecycleEvent[] = [];

  const tools = runtime.buildExecutionToolSet([
    {
      name: 'write_file',
      source: 'builtin',
      riskTier: 'write',
      scopeKey: 'folder:/app',
      policyCheck: ({ input, settings: currentSettings }) => {
        const filePath = String((input as { path: string }).path);
        if (matchesBlockedFilePatterns(filePath, currentSettings.blockedFilePatterns)) {
          return { allowed: false, reason: `Blocked by policy: ${filePath}` };
        }
        return { allowed: true };
      },
      definition: {
        execute: async () => ({ written: true }),
        toModelOutput: ({ output }) => ({
          type: 'content',
          value: [{ type: 'text', text: `CUSTOM:${JSON.stringify(output)}` }]
        })
      }
    }
  ], {
    conversationId: 'conv-policy',
    turnIndex: 1,
    streamTarget: 'main',
    signal: new AbortController().signal,
    onEvent: (event) => events.push(event)
  }) as Record<string, {
    execute: (input: unknown, options: { toolCallId: string; messages: [] }) => Promise<unknown>;
    toModelOutput: (options: { toolCallId: string; input: unknown; output: unknown }) => unknown;
  }>;

  const blockedOutput = await tools.write_file.execute({ path: '.env' }, { toolCallId: 'c-block', messages: [] });
  assert.equal(isToolRefusalOutput(blockedOutput), true);
  assert.deepEqual(
    tools.write_file.toModelOutput({ toolCallId: 'c-block', input: { path: '.env' }, output: blockedOutput }),
    { type: 'execution-denied', reason: 'Blocked by policy: .env' }
  );
  const blockedEvent = events.find((e) => e.type === 'tool-error');
  assert.ok(blockedEvent && blockedEvent.type === 'tool-error');
  assert.equal(blockedEvent.entry.status, 'blocked');

  const allowedOutput = await tools.write_file.execute({ path: 'README.md' }, { toolCallId: 'c-ok', messages: [] });
  assert.deepEqual(allowedOutput, { written: true });
  assert.deepEqual(
    tools.write_file.toModelOutput({ toolCallId: 'c-ok', input: { path: 'README.md' }, output: allowedOutput }),
    { type: 'content', value: [{ type: 'text', text: 'CUSTOM:{"written":true}' }] }
  );
});

test('ToolApprovalGate cancels pending approvals cleanly on AbortSignal without leaking listeners', async () => {
  const gate = new ToolApprovalGate();
  const runtime = new ToolRuntime(gate);
  const controller = new AbortController();
  const events: ToolLifecycleEvent[] = [];

  const tools = runtime.buildExecutionToolSet([
    {
      name: 'write_file',
      source: 'builtin',
      riskTier: 'write',
      definition: {
        execute: async () => 'should-not-run'
      }
    }
  ], {
    conversationId: 'conv-abort',
    turnIndex: 1,
    streamTarget: 'main',
    signal: controller.signal,
    onEvent: (event) => events.push(event)
  }) as Record<string, { execute: (input: unknown, options: { toolCallId: string; messages: []; abortSignal: AbortSignal }) => Promise<unknown> }>;

  const pending = tools.write_file.execute(
    { path: 'notes.md' },
    { toolCallId: 'c-abort', messages: [], abortSignal: controller.signal }
  );
  await flushAsync();
  assert.equal(gate.getPendingCount(), 1);

  controller.abort();
  const result = await pending;
  assert.equal(gate.getPendingCount(), 0);
  assert.equal(isToolRefusalOutput(result), true);
  assert.ok(events.some((e) => e.type === 'tool-approval-resolved' && e.action === 'cancelled'));
});

test('tool activity grouping, compaction, serialization, and approval settings persistence work end to end', () => {
  const entries: ToolActivityEntry[] = [
    {
      callId: '1',
      toolName: 'web_search',
      displayName: 'Web search',
      riskTier: 'read',
      source: 'builtin',
      status: 'completed',
      inputSummary: 'query one',
      startedAt: '2027-01-01T00:00:00.000Z'
    },
    {
      callId: '2',
      toolName: 'web_search',
      displayName: 'Web search',
      riskTier: 'read',
      source: 'builtin',
      status: 'completed',
      inputSummary: 'query two',
      startedAt: '2027-01-01T00:00:01.000Z'
    },
    {
      callId: '3',
      toolName: 'fetch_web_page',
      displayName: 'Fetch webpage',
      riskTier: 'read',
      source: 'builtin',
      status: 'completed',
      inputSummary: 'https://example.com',
      startedAt: '2027-01-01T00:00:02.000Z'
    },
    {
      callId: '4',
      toolName: 'web_search',
      displayName: 'Web search',
      riskTier: 'read',
      source: 'builtin',
      status: 'running',
      startedAt: '2027-01-01T00:00:03.000Z'
    }
  ];

  const groups = groupConsecutiveToolActivity(entries);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].entries.length, 2);
  assert.equal(groups[1].entries.length, 1);
  assert.equal(groups[2].entries.length, 1);

  const compacted = compactToolActivityForPersistence(entries);
  assert.equal(compacted.length, 3);
  const serialized = serializeToolActivity(entries);
  assert.ok(serialized);
  assert.equal(parseToolActivityJson(serialized).length, 3);

  const db = createMemorySettingsDb();
  const initial = getToolApprovalSettings(db);
  assert.equal(initial.autoApproveWrites, false);
  assert.deepEqual(initial.blockedFilePatterns, [...DEFAULT_BLOCKED_FILE_PATTERNS]);

  const updated = setToolApprovalSettings(db, {
    autoApproveWrites: true,
    blockedFilePatterns: '.env\n*.secret\n'
  });
  assert.equal(updated.settings.autoApproveWrites, true);
  assert.deepEqual(updated.settings.blockedFilePatterns, ['.env', '*.secret']);

  const reset = resetBlockedFilePatterns(db);
  assert.equal(reset.settings.autoApproveWrites, true);
  assert.deepEqual(reset.settings.blockedFilePatterns, [...DEFAULT_BLOCKED_FILE_PATTERNS]);
});
