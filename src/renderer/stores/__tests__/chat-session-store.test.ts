import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createChatSessionStore, type ChatSessionApi } from '../chat-session-store';
import { normalizeTemplate } from '../workspace-utils';
import type { InteractionRecord } from '../../../types/electron-api';

/**
 * Create a controllable in-memory fake for the ChatSessionApi seam.
 * @param {object} [overrides] - Optional method overrides.
 * @returns {object}
 */
function createFakeChatApi(overrides: Partial<ChatSessionApi> = {}) {
  const requests: Array<Record<string, unknown>> = [];
  const notifications: Array<{ message: string; type: string }> = [];
  const openedSettingsSections: string[] = [];
  const replacedTexts: string[] = [];
  let mainCompleteCalls = 0;

  const api: ChatSessionApi = {
    async getLlmSettings() {
      return { selectedModel: 'openrouter/free', temperature: 0.7, maxTokens: 1000 };
    },
    async requestLlmResponse(payload) {
      requests.push(payload);
      return { success: true };
    },
    async cancelResponseStreaming() {
      return { success: true };
    },
    async replaceTextAndClose(text) {
      replacedTexts.push(text);
      return { success: true };
    },
    async getInteractionConversation() {
      return {
        success: true,
        interactions: [
          {
            id: 1,
            conversation_id: 'hist-1',
            turn_index: 1,
            template_id: 2,
            template_name: 'Chat',
            title: 'Saved Chat',
            model: 'openrouter/free',
            prompt_text: 'Hello',
            input_text: null,
            response_text: 'Hi there',
            status: 'completed',
            created_at: '2026-12-01T10:00:00.000Z'
          } as InteractionRecord
        ]
      };
    },
    async resolveAttachmentFile() {
      return { success: true, attachment: { dataUrl: 'data:image/png;base64,AA==', name: 'a.png', type: 'image' } };
    },
    async copyTextToClipboard() {
      return { success: true };
    },
    async getOpenRouterKeyStatus() {
      return { hasKey: false };
    },
    async getChatGptStatus() {
      return { connected: true };
    },
    notify(message, type = 'info') {
      notifications.push({ message, type });
    },
    onMainStreamCompleted() {
      mainCompleteCalls += 1;
    },
    onOpenSettingsSection(section) {
      openedSettingsSections.push(section);
    },
    ...overrides
  };

  return {
    api,
    requests,
    notifications,
    openedSettingsSections,
    replacedTexts,
    getMainCompleteCalls: () => mainCompleteCalls
  };
}

describe('ChatSessionStore', () => {
  it('builds initial action prompts, streams status/text, and commits deduplicated messages on completion', async () => {
    const fake = createFakeChatApi();
    const store = createChatSessionStore(fake.api);
    const tool = normalizeTemplate({
      id: 5,
      name: 'Rewrite',
      prompt: 'Rewrite in {{Tone: Formal, Casual}} tone: {{input}}',
      enable_web_search: 1,
      reasoning_effort: 'medium'
    });

    store.getState().openToolAsNewChat(tool);
    assert.equal(store.getState().chatWebSearchEnabled, true);
    assert.equal(store.getState().chatWebFetchEnabled, true);
    assert.equal(store.getState().chatReasoningEffort, 'medium');

    store.getState().setComposerText('Make this crisp');
    await store.getState().sendMessage(tool, 'provider:openai');

    assert.equal(fake.requests.length, 1);
    assert.equal(fake.requests[0].promptText, 'Rewrite in Formal tone: Make this crisp');
    assert.equal(fake.requests[0].reasoningEffort, 'medium');
    assert.equal(store.getState().isMainStreaming, true);

    const waitingDisplay = store.getState().getDisplayMessages();
    assert.deepEqual(
      waitingDisplay.map((m) => ({ role: m.role, content: m.content })),
      [
        { role: 'user', content: 'Rewrite in Formal tone: Make this crisp' },
        { role: 'assistant', content: '...' }
      ]
    );
    assert.equal(store.getState().getLatestAssistantText(), '');

    store.getState().handleMainStreamUpdate({ statusText: 'Thinking...', responseText: 'Crisp' });
    const midDisplay = store.getState().getDisplayMessages();
    assert.deepEqual(
      midDisplay.map((m) => m.role),
      ['user', 'status', 'assistant']
    );

    store.getState().handleMainStreamComplete({ responseText: 'Crisp final answer' });
    assert.equal(store.getState().isMainStreaming, false);
    assert.equal(fake.getMainCompleteCalls(), 1);
    assert.deepEqual(
      store.getState().detailMessages.map((m) => ({ role: m.role, content: m.content })),
      [
        { role: 'user', content: 'Rewrite in Formal tone: Make this crisp' },
        { role: 'assistant', content: 'Crisp final answer' }
      ]
    );
  });

  it('redirects to OpenRouter settings when voice is invoked with only ChatGPT connected', async () => {
    const fake = createFakeChatApi();
    const store = createChatSessionStore(fake.api);

    const allowed = await store.getState().checkVoiceCapability();
    assert.equal(allowed, false);
    assert.deepEqual(fake.openedSettingsSections, ['api-keys']);
    assert.equal(fake.notifications[0]?.type, 'info');
  });

  it('guards parameter rerun when hydrated history lacks initial input seed', async () => {
    const fake = createFakeChatApi();
    const store = createChatSessionStore(fake.api);
    const chatTool = normalizeTemplate({
      id: 2,
      name: 'Chat',
      sync_id: 'chat-basic',
      prompt: '{{input}}'
    });

    const opened = await store.getState().openHistoryConversation('hist-1', [chatTool]);
    assert.equal(opened.success, true);
    assert.equal(store.getState().detailTemplateName, 'Saved Chat');
    assert.deepEqual(
      store.getState().detailMessages.map((m) => ({ role: m.role, content: m.content })),
      [
        { role: 'user', content: 'Hello' },
        { role: 'assistant', content: 'Hi there' }
      ]
    );
    assert.equal(store.getState().detailInitialInputSeed, null);

    await store.getState().rerunInitialWithParams(chatTool, 'openrouter/free');
    assert.equal(fake.requests.length, 0);
    assert.equal(fake.notifications[fake.notifications.length - 1]?.type, 'error');
  });

  it('starts a new conversation when a shortcut triggers a different action, even with stale payload conversationId', async () => {
    const fake = createFakeChatApi();
    const store = createChatSessionStore(fake.api);
    const chatTool = normalizeTemplate({
      id: 2,
      name: 'Chat',
      sync_id: 'chat-basic',
      prompt: '{{input}}'
    });
    const translateTool = normalizeTemplate({
      id: 7,
      name: 'Translate',
      prompt: 'Translate to Spanish: {{input}}'
    });
    const templates = [chatTool, translateTool];

    store.getState().openToolAsNewChat(chatTool);
    store.getState().setComposerText('First chat message');
    await store.getState().sendMessage(chatTool, 'openrouter/free');
    store.getState().handleMainStreamComplete({ responseText: 'First reply' });
    const oldConversationId = store.getState().detailConversationId;
    assert.ok(oldConversationId);

    const deferredReview = await store.getState().handleEnterReviewMode(
      {
        templateId: translateTool.id,
        templateName: translateTool.name,
        capturedText: 'Hello world',
        deferInitialLlmStart: true,
        forceNewConversation: true,
        conversationId: oldConversationId,
        turnIndex: 1
      },
      templates,
      chatTool.id
    );

    assert.equal(deferredReview.resolvedToolId, translateTool.id);
    assert.equal(deferredReview.shouldClearSelectedHistory, true);
    assert.equal(store.getState().detailConversationId, '');
    assert.equal(store.getState().detailTurnIndex, 0);
    assert.deepEqual(store.getState().detailMessages, []);

    await store.getState().sendMessage(translateTool, 'openrouter/free');
    assert.equal(fake.requests.length, 2);
    assert.notEqual(fake.requests[1].conversationId, oldConversationId);
    assert.equal(fake.requests[1].turnIndex, 1);
    assert.deepEqual(fake.requests[1].messages, [
      { role: 'user', content: 'Translate to Spanish: Hello world' }
    ]);
  });

  it('reuses the current conversation when a shortcut triggers the same action, and resets after replace clearChat', async () => {
    const fake = createFakeChatApi();
    const store = createChatSessionStore(fake.api);
    const translateTool = normalizeTemplate({
      id: 7,
      name: 'Translate',
      prompt: 'Translate to Spanish: {{input}}'
    });
    const templates = [translateTool];

    store.getState().openToolAsNewChat(translateTool);
    store.getState().setComposerText('Good morning');
    await store.getState().sendMessage(translateTool, 'openrouter/free');
    store.getState().handleMainStreamComplete({ responseText: 'Buenos dias' });
    const activeConversationId = store.getState().detailConversationId;
    assert.ok(activeConversationId);

    const reviewResult = await store.getState().handleEnterReviewMode(
      {
        templateId: translateTool.id,
        templateName: translateTool.name,
        capturedText: 'Good night',
        deferInitialLlmStart: false,
        allowReplace: true,
        reuseCurrentChat: true,
        forceNewConversation: false
      },
      templates,
      translateTool.id
    );
    assert.equal(reviewResult.shouldClearSelectedHistory, false);
    assert.equal(store.getState().detailConversationId, activeConversationId);
    assert.equal(store.getState().detailMessages.length, 2);
    assert.equal(store.getState().reviewAllowReplace, true);

    const bgResult = await store.getState().handleProcessTemplateBackground(
      {
        template: translateTool,
        capturedText: 'Good night',
        reuseCurrentChat: true,
        forceNewConversation: false
      },
      templates,
      'openrouter/free',
      translateTool.id
    );
    assert.equal(bgResult.shouldClearSelectedHistory, false);
    assert.equal(store.getState().reviewAllowReplace, true);
    assert.equal(fake.requests.length, 2);
    assert.equal(fake.requests[1].conversationId, activeConversationId);
    assert.equal(fake.requests[1].turnIndex, 2);
    assert.deepEqual(fake.requests[1].messages, [
      { role: 'user', content: 'Translate to Spanish: Good morning' },
      { role: 'assistant', content: 'Buenos dias' },
      { role: 'user', content: 'Translate to Spanish: Good night' }
    ]);

    store.getState().handleExitReviewMode({ reason: 'replace', clearChat: true });
    assert.equal(store.getState().detailConversationId, '');
    assert.deepEqual(store.getState().detailMessages, []);

    await store.getState().handleProcessTemplateBackground(
      {
        template: translateTool,
        capturedText: 'Fresh start',
        allowReplace: true,
        reuseCurrentChat: true,
        forceNewConversation: false
      },
      templates,
      'openrouter/free',
      translateTool.id
    );
    assert.equal(fake.requests.length, 3);
    assert.notEqual(fake.requests[2].conversationId, activeConversationId);
    assert.equal(fake.requests[2].turnIndex, 1);
  });

  it('starts a new conversation for the same action when window is hidden or reuseCurrentChat is not set', async () => {
    const fake = createFakeChatApi();
    const store = createChatSessionStore(fake.api);
    const translateTool = normalizeTemplate({
      id: 7,
      name: 'Translate',
      prompt: 'Translate to Spanish: {{input}}'
    });
    const templates = [translateTool];

    store.getState().openToolAsNewChat(translateTool);
    store.getState().setComposerText('Good morning');
    await store.getState().sendMessage(translateTool, 'openrouter/free');
    store.getState().handleMainStreamComplete({ responseText: 'Buenos dias' });
    const previousConversationId = store.getState().detailConversationId;
    assert.ok(previousConversationId);

    const hiddenReviewResult = await store.getState().handleEnterReviewMode(
      {
        templateId: translateTool.id,
        templateName: translateTool.name,
        capturedText: 'Good evening',
        deferInitialLlmStart: true,
        forceNewConversation: true,
        reuseCurrentChat: false
      },
      templates,
      translateTool.id
    );
    assert.equal(hiddenReviewResult.shouldClearSelectedHistory, true);
    assert.equal(store.getState().detailConversationId, '');
    assert.equal(store.getState().detailTurnIndex, 0);
    assert.deepEqual(store.getState().detailMessages, []);

    store.getState().openToolAsNewChat(translateTool);
    store.getState().setComposerText('Hello again');
    await store.getState().sendMessage(translateTool, 'openrouter/free');
    store.getState().handleMainStreamComplete({ responseText: 'Hola de nuevo' });
    const secondConversationId = store.getState().detailConversationId;
    assert.ok(secondConversationId);

    const omittedFlagBgResult = await store.getState().handleProcessTemplateBackground(
      {
        template: translateTool,
        capturedText: 'Good night'
      },
      templates,
      'openrouter/free',
      translateTool.id
    );
    assert.equal(omittedFlagBgResult.shouldClearSelectedHistory, true);
    const lastRequest = fake.requests[fake.requests.length - 1];
    assert.notEqual(lastRequest.conversationId, secondConversationId);
    assert.equal(lastRequest.turnIndex, 1);
    assert.deepEqual(lastRequest.messages, [
      { role: 'user', content: 'Translate to Spanish: Good night' }
    ]);
  });

  it('starts a new conversation when reuseCurrentChat is true but chat area has no visible messages', async () => {
    const fake = createFakeChatApi();
    const store = createChatSessionStore(fake.api);
    const translateTool = normalizeTemplate({
      id: 7,
      name: 'Translate',
      prompt: 'Translate to Spanish: {{input}}'
    });
    const templates = [translateTool];

    store.setState({
      detailConversationId: 'stale-empty-conv',
      detailTurnIndex: 2,
      detailMessages: []
    });

    const bgResult = await store.getState().handleProcessTemplateBackground(
      {
        template: translateTool,
        capturedText: 'No visible messages',
        reuseCurrentChat: true,
        forceNewConversation: false
      },
      templates,
      'openrouter/free',
      translateTool.id
    );

    assert.equal(bgResult.shouldClearSelectedHistory, true);
    assert.equal(fake.requests.length, 1);
    assert.notEqual(fake.requests[0].conversationId, 'stale-empty-conv');
    assert.equal(fake.requests[0].turnIndex, 1);
    assert.deepEqual(fake.requests[0].messages, [
      { role: 'user', content: 'Translate to Spanish: No visible messages' }
    ]);
  });

  it('commits active unsaved inline message edits when replacing review text', async () => {
    const fake = createFakeChatApi();
    const store = createChatSessionStore(fake.api);
    const rewriteTool = normalizeTemplate({
      id: 9,
      name: 'Rewrite',
      prompt: 'Rewrite: {{input}}'
    });

    store.getState().openToolAsNewChat(rewriteTool);
    store.getState().setComposerText('Draft text');
    await store.getState().sendMessage(rewriteTool, 'openrouter/free');
    store.getState().handleMainStreamComplete({ responseText: 'Original AI reply' });

    const assistantMsg = store.getState().detailMessages.find((m) => m.role === 'assistant');
    assert.ok(assistantMsg);

    store.getState().toggleMessageEdit(assistantMsg.id);
    store.getState().setActiveMessageEditDraft('Tweaked AI reply');

    await store.getState().replaceReviewText();

    assert.equal(store.getState().activeMessageEditId, '');
    assert.equal(store.getState().activeMessageEditDraft, '');
    assert.deepEqual(fake.replacedTexts, ['Tweaked AI reply']);
    assert.equal(
      store.getState().detailMessages.find((m) => m.id === assistantMsg.id)?.content,
      'Tweaked AI reply'
    );
  });

  it('syncs conversationId and turnIndex on stream updates and refreshes history on review completion', () => {
    const fake = createFakeChatApi();
    const store = createChatSessionStore(fake.api);

    store.getState().handleMainStreamUpdate({
      responseText: 'Partial main',
      statusText: 'Streaming...',
      conversationId: 'conv-main-1',
      turnIndex: 2
    });
    assert.equal(store.getState().isMainStreaming, true);
    assert.equal(store.getState().detailConversationId, 'conv-main-1');
    assert.equal(store.getState().detailTurnIndex, 2);

    store.getState().handleReviewStreamUpdate({
      responseText: 'Partial review',
      conversationId: 'conv-review-9',
      turnIndex: 3
    });
    assert.equal(store.getState().isReviewStreaming, true);
    assert.equal(store.getState().detailConversationId, 'conv-review-9');
    assert.equal(store.getState().detailTurnIndex, 3);

    store.getState().handleReviewStreamComplete({
      responseText: 'Done review',
      conversationId: 'conv-review-9',
      turnIndex: 3
    });
    assert.equal(store.getState().isReviewStreaming, false);
    assert.equal(fake.getMainCompleteCalls(), 1);
  });

  it('appends a new turn on parameter rerun instead of wiping existing conversation turns', async () => {
    const fake = createFakeChatApi();
    const store = createChatSessionStore(fake.api);
    const rewriteTool = normalizeTemplate({
      id: 11,
      name: 'Rewrite',
      prompt: 'Rewrite in {{Tone: Formal, Casual}} tone: {{input}}'
    });

    const storageMap = new Map<string, string>();
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => storageMap.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storageMap.set(key, String(value));
        }
      }
    });

    try {
      store.getState().openToolAsNewChat(rewriteTool);
      store.getState().setComposerText('Draft message');
      await store.getState().sendMessage(rewriteTool, 'openrouter/free');
      store.getState().handleMainStreamComplete({ responseText: 'Formal reply', turnIndex: 1 });

      const firstConversationId = store.getState().detailConversationId;
      assert.ok(firstConversationId);
      assert.equal(store.getState().detailTurnIndex, 1);

      storageMap.set('templateParams_11', JSON.stringify({ Tone: 'Casual' }));
      await store.getState().rerunInitialWithParams(rewriteTool, 'openrouter/free');

      assert.equal(fake.requests.length, 2);
      assert.equal(fake.requests[1].conversationId, firstConversationId);
      assert.equal(fake.requests[1].turnIndex, 2);
      assert.deepEqual(fake.requests[1].messages, [
        { role: 'user', content: 'Rewrite in Formal tone: Draft message' },
        { role: 'assistant', content: 'Formal reply' },
        { role: 'user', content: 'Rewrite in Casual tone: Draft message' }
      ]);

      store.getState().handleMainStreamComplete({ responseText: 'Casual reply', turnIndex: 2 });
      assert.equal(store.getState().detailConversationId, firstConversationId);
      assert.equal(store.getState().detailTurnIndex, 2);
      assert.deepEqual(
        store.getState().detailMessages.map((m) => ({ role: m.role, content: m.content })),
        [
          { role: 'user', content: 'Rewrite in Formal tone: Draft message' },
          { role: 'assistant', content: 'Formal reply' },
          { role: 'user', content: 'Rewrite in Casual tone: Draft message' },
          { role: 'assistant', content: 'Casual reply' }
        ]
      );
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
      } else {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
    }
  });

  it('clears composer chips immediately on send, preserves per-turn attachments across Turn 2+, and handles cancel/error recovery', async () => {
    const fake = createFakeChatApi();
    const store = createChatSessionStore(fake.api);
    const chatTool = normalizeTemplate({
      id: 2,
      name: 'Chat',
      sync_id: 'chat-basic',
      prompt: '{{input}}'
    });

    store.getState().openToolAsNewChat(chatTool);
    store.getState().setComposerText('Analyze this image');
    store.getState().addAttachment({
      kind: 'fileRef',
      type: 'image',
      name: 'diagram.png',
      path: 'C:/tmp/diagram.png'
    });

    const sendPromise = store.getState().sendMessage(chatTool, 'openrouter/free');
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(store.getState().composerText, '');
    assert.equal(store.getState().detailAttachments.length, 0);
    await sendPromise;

    const persistedTurn1Meta = [{
      id: 'att-1',
      kind: 'image' as const,
      name: 'diagram.png',
      mimeType: 'image/png',
      sizeBytes: 123,
      relativePath: 'conv-1/att-1.png',
      source: 'file' as const
    }];
    store.getState().handleMainStreamComplete({
      responseText: 'First reply',
      conversationId: 'conv-1',
      turnIndex: 1,
      turnAttachments: persistedTurn1Meta
    });

    assert.equal(store.getState().detailMessages[0]?.attachments?.length, 1);
    assert.equal(store.getState().detailMessages[0]?.attachments?.[0]?.relativePath, 'conv-1/att-1.png');

    store.getState().setComposerText('What is in diagram.png?');
    await store.getState().sendMessage(chatTool, 'openrouter/free');
    const turn2Messages = fake.requests[1].messages as Array<{ role: string; attachments?: unknown[] }>;
    assert.equal(turn2Messages[0].attachments?.length, 1);
    store.getState().handleMainStreamComplete({ responseText: 'Second reply', turnIndex: 2 });

    store.getState().setComposerText('Will cancel');
    store.getState().addAttachment({
      kind: 'inline',
      type: 'image',
      name: 'screenshot.png',
      dataUrl: 'data:image/png;base64,AA=='
    });
    await store.getState().sendMessage(chatTool, 'openrouter/free');
    assert.equal(store.getState().detailAttachments.length, 0);
    await store.getState().cancelStreaming();
    assert.equal(store.getState().detailAttachments.length, 0);

    store.getState().setComposerText('Retryable prompt');
    store.getState().addAttachment({
      kind: 'inline',
      type: 'image',
      name: 'retry.png',
      dataUrl: 'data:image/png;base64,AA=='
    });
    await store.getState().sendMessage(chatTool, 'openrouter/free');
    assert.equal(store.getState().detailAttachments.length, 0);
    store.getState().handleLlmError({ message: 'Network failed before output' });
    assert.equal(store.getState().composerText, 'Retryable prompt');
    assert.equal(store.getState().detailAttachments.length, 1);
    assert.equal(store.getState().detailAttachments[0].name, 'retry.png');
  });

  it('hydrates attachments_json onto user messages when opening history', async () => {
    const fake = createFakeChatApi();
    fake.api.getInteractionConversation = async () => ({
      success: true,
      interactions: [
        {
          id: 55,
          conversation_id: 'hist-att',
          turn_index: 1,
          template_id: 2,
          template_name: 'Chat',
          title: 'Attachment History',
          model: 'openrouter/free',
          prompt_text: '',
          response_text: 'Saw your PDF',
          attachments_json: JSON.stringify([{
            id: 'att-pdf',
            kind: 'pdf',
            name: 'contract.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 4096,
            relativePath: 'hist-att/att-pdf.pdf'
          }]),
          status: 'completed'
        }
      ]
    });

    const store = createChatSessionStore(fake.api);
    const chatTool = normalizeTemplate({
      id: 2,
      name: 'Chat',
      sync_id: 'chat-basic',
      prompt: '{{input}}'
    });

    const opened = await store.getState().openHistoryConversation('hist-att', [chatTool]);
    assert.equal(opened.success, true);
    assert.equal(store.getState().detailMessages.length, 2);
    assert.equal(store.getState().detailMessages[0].role, 'user');
    assert.equal(store.getState().detailMessages[0].attachments?.[0]?.name, 'contract.pdf');
  });

  it('quotes selected text or full message into composer without overwriting existing draft', async () => {
    const fake = createFakeChatApi();
    const store = createChatSessionStore(fake.api);
    const chatTool = normalizeTemplate({
      id: 2,
      name: 'Chat',
      sync_id: 'chat-basic',
      prompt: '{{input}}'
    });

    store.getState().openToolAsNewChat(chatTool);
    store.getState().setComposerText('Draft start');
    await store.getState().sendMessage(chatTool, 'openrouter/free');
    store.getState().handleMainStreamComplete({ responseText: 'Line one\nLine two', turnIndex: 1 });

    const assistantMsg = store.getState().detailMessages.find((m) => m.role === 'assistant');
    assert.ok(assistantMsg);

    store.getState().setComposerText('My existing draft');
    store.getState().quoteMessage(assistantMsg.id, 'Selected\nsnippet');
    assert.equal(store.getState().composerText, 'My existing draft\n\n> Selected\n> snippet\n\n');
    assert.equal(store.getState().composerFocusSignal, 1);

    store.getState().setComposerText('');
    store.getState().quoteMessage(assistantMsg.id);
    assert.equal(store.getState().composerText, '> Line one\n> Line two\n\n');
    assert.equal(store.getState().composerFocusSignal, 2);
  });

  it('regenerates the latest turn with the selected model and handles error/cancel recovery', async () => {
    const fake = createFakeChatApi();
    const store = createChatSessionStore(fake.api);
    const chatTool = normalizeTemplate({
      id: 2,
      name: 'Chat',
      sync_id: 'chat-basic',
      prompt: '{{input}}'
    });

    store.getState().openToolAsNewChat(chatTool);
    store.getState().setComposerText('Hello');
    await store.getState().sendMessage(chatTool, 'model-a');
    store.getState().handleMainStreamComplete({ responseText: 'First reply', turnIndex: 1 });

    await store.getState().regenerateLatestTurn(chatTool, 'model-b');
    assert.equal(fake.requests.length, 2);
    assert.equal(fake.requests[1].model, 'model-b');
    assert.equal(fake.requests[1].regenerate, true);
    assert.equal(fake.requests[1].turnIndex, 1);

    store.getState().handleLlmError({ message: 'Model failed' });
    assert.equal(store.getState().detailMessages[1].content, 'First reply');
    assert.equal(store.getState().isMainStreaming, false);

    await store.getState().regenerateLatestTurn(chatTool, 'model-b');
    await store.getState().cancelStreaming();
    assert.equal(store.getState().detailMessages[1].content, 'First reply');

    await store.getState().regenerateLatestTurn(chatTool, 'model-b');
    store.getState().handleMainStreamUpdate({ responseText: 'Partial new' });
    await store.getState().cancelStreaming();
    assert.equal(store.getState().detailMessages[1].content, 'Partial new');
  });

  it('auto-regenerates only when editing the last user message with changed non-empty text', async () => {
    const fake = createFakeChatApi();
    const store = createChatSessionStore(fake.api);
    const chatTool = normalizeTemplate({
      id: 2,
      name: 'Chat',
      sync_id: 'chat-basic',
      prompt: '{{input}}'
    });

    store.getState().openToolAsNewChat(chatTool);
    store.getState().setComposerText('Turn 1 question');
    await store.getState().sendMessage(chatTool, 'model-a');
    store.getState().handleMainStreamComplete({ responseText: 'Turn 1 answer', turnIndex: 1 });

    store.getState().setComposerText('Turn 2 question');
    await store.getState().sendMessage(chatTool, 'model-a');
    store.getState().handleMainStreamComplete({ responseText: 'Turn 2 answer', turnIndex: 2 });

    const messages = store.getState().detailMessages;
    const firstUser = messages[0];
    const lastUser = messages[2];
    const lastAssistant = messages[3];

    store.getState().toggleMessageEdit(firstUser.id);
    store.getState().setActiveMessageEditDraft('Edited turn 1');
    store.getState().toggleMessageEdit(firstUser.id, undefined, { activeTool: chatTool, selectedModelId: 'model-a' });
    assert.equal(fake.requests.length, 2);

    store.getState().toggleMessageEdit(lastAssistant.id);
    store.getState().setActiveMessageEditDraft('Edited assistant');
    store.getState().toggleMessageEdit(lastAssistant.id, undefined, { activeTool: chatTool, selectedModelId: 'model-a' });
    assert.equal(fake.requests.length, 2);

    store.getState().toggleMessageEdit(lastUser.id);
    store.getState().toggleMessageEdit(lastUser.id, undefined, { activeTool: chatTool, selectedModelId: 'model-a' });
    assert.equal(fake.requests.length, 2);

    store.getState().toggleMessageEdit(lastUser.id);
    store.getState().setActiveMessageEditDraft('Updated turn 2 question');
    store.getState().toggleMessageEdit(lastUser.id, undefined, { activeTool: chatTool, selectedModelId: 'model-b' });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(fake.requests.length, 3);
    assert.equal(fake.requests[2].regenerate, true);
    assert.equal(fake.requests[2].turnIndex, 2);
    assert.equal(fake.requests[2].promptText, 'Updated turn 2 question');
    assert.equal(fake.requests[2].model, 'model-b');
  });

  it('forks a conversation at a given turn and triggers onConversationForked', async () => {
    const fake = createFakeChatApi();
    const forkedIds: string[] = [];
    fake.api.forkInteractionConversation = async (payload) => ({
      success: true,
      conversationId: `forked-from-${payload.conversationId}-at-${payload.upToTurnIndex}`,
      title: 'Test (Branch)'
    });
    fake.api.onConversationForked = (id) => {
      forkedIds.push(id);
    };

    const store = createChatSessionStore(fake.api);
    store.setState({ detailConversationId: 'conv-123', detailTurnIndex: 2 });

    const newId = await store.getState().forkConversationAtTurn(1);
    assert.equal(newId, 'forked-from-conv-123-at-1');
    assert.deepEqual(forkedIds, ['forked-from-conv-123-at-1']);
  });

  it('attaches parsed usage on history hydration and stream completion', async () => {
    const fake = createFakeChatApi();
    const usage = {
      inputTokens: 800,
      outputTokens: 200,
      totalTokens: 1000,
      costUsd: 0.002,
      costSource: 'reported' as const
    };
    fake.api.getInteractionConversation = async () => [
      {
        id: 1,
        conversation_id: 'conv-usage',
        turn_index: 1,
        template_id: 1,
        template_name: 'Chat',
        model: 'openai/gpt-4o',
        prompt_text: 'Hello',
        response_text: 'World',
        usage_json: JSON.stringify(usage),
        status: 'completed'
      }
    ];

    const store = createChatSessionStore(fake.api);
    const result = await store.getState().openHistoryConversation('conv-usage', [
      {
        id: 1,
        name: 'Chat',
        prompt: '{{input}}',
        allowPreSendInput: true,
        allowScreenshotInput: false,
        enableWebSearch: false,
        enableWebFetch: false
      }
    ]);

    assert.equal(result.success, true);
    const assistantMsg = store.getState().detailMessages.find((m) => m.role === 'assistant');
    assert.deepEqual(assistantMsg?.usage, usage);

    const liveUsage = {
      inputTokens: 300,
      outputTokens: 150,
      totalTokens: 450,
      costUsd: 0.001,
      costSource: 'estimated' as const
    };
    store.setState({
      isMainStreaming: true,
      pendingRequestMessages: [{ role: 'user', content: 'Follow up' }],
      pendingAssistantText: 'Answer'
    });
    store.getState().handleMainStreamComplete({
      responseText: 'Answer',
      conversationId: 'conv-usage',
      turnIndex: 2,
      usage: liveUsage
    });

    const latestAssistant = store.getState().detailMessages[store.getState().detailMessages.length - 1];
    assert.equal(latestAssistant.role, 'assistant');
    assert.deepEqual(latestAssistant.usage, liveUsage);
  });

  it('inspects and attaches valid documents while reporting rejected files without dropping the batch', async () => {
    const fake = createFakeChatApi({
      async inspectAttachmentFile(payload) {
        if (payload.name === 'bad.doc') {
          return { success: false, error: 'Legacy .doc files are not supported.' };
        }
        return {
          success: true,
          attachment: {
            kind: 'document',
            type: 'document',
            name: payload.name || 'notes.md',
            mimeType: 'text/markdown',
            path: payload.path,
            sizeBytes: 42000,
            charCount: 30000,
            truncated: true,
            truncationSummary: 'Truncated at 30,000 chars (showing lines 1-500 of 900)'
          }
        };
      }
    });

    const store = createChatSessionStore(fake.api);
    await store.getState().attachLocalFiles([
      { name: 'bad.doc', path: '/tmp/bad.doc', type: 'application/msword' },
      { name: 'notes.md', path: '/tmp/notes.md', type: 'text/markdown' }
    ]);

    assert.equal(store.getState().detailAttachments.length, 1);
    assert.equal(store.getState().detailAttachments[0].type, 'document');
    assert.equal(store.getState().detailAttachments[0].name, 'notes.md');
    assert.equal(store.getState().detailAttachments[0].truncated, true);
    assert.equal(fake.notifications.length, 1);
    assert.equal(fake.notifications[0].type, 'error');
    assert.match(fake.notifications[0].message, /bad\.doc/);
  });

  it('tracks live tool lifecycle events, queues approvals, persists tool activity, and cancels on chat switch', async () => {
    const fake = createFakeChatApi();
    let cancelCalls = 0;
    const resolvedDecisions: Array<{ requestId: string; action: string; note?: string }> = [];

    fake.api.cancelResponseStreaming = async () => {
      cancelCalls += 1;
    };
    fake.api.resolveToolApproval = async (decision) => {
      resolvedDecisions.push(decision);
      return { ok: true };
    };
    fake.api.getInteractionConversation = async () => ({
      success: true,
      interactions: [
        {
          id: 10,
          conversation_id: 'conv-tools',
          turn_index: 1,
          template_id: 1,
          template_name: 'Chat',
          model: 'openai/gpt-4o',
          prompt_text: 'Search news',
          response_text: 'Here are the results',
          tool_activity_json: JSON.stringify([
            {
              callId: 'c-hist',
              toolName: 'web_search',
              displayName: 'Web search',
              riskTier: 'read',
              source: 'builtin',
              status: 'completed',
              inputSummary: 'latest news',
              startedAt: '2027-01-01T00:00:00.000Z'
            }
          ]),
          status: 'completed'
        }
      ]
    });

    const store = createChatSessionStore(fake.api);
    store.setState({ detailConversationId: 'conv-live', isMainStreaming: true });

    store.getState().handleToolLifecycleEvent({
      type: 'tool-start',
      conversationId: 'conv-live',
      turnIndex: 1,
      streamTarget: 'main',
      entry: {
        callId: 'call-1',
        toolName: 'edit_file',
        displayName: 'Edit file',
        riskTier: 'write',
        source: 'builtin',
        status: 'running',
        inputSummary: 'notes.md',
        startedAt: '2027-01-01T00:00:00.000Z'
      }
    });
    assert.equal(store.getState().pendingToolActivity.length, 1);

    store.getState().handleToolLifecycleEvent({
      type: 'tool-approval-required',
      conversationId: 'conv-live',
      turnIndex: 1,
      streamTarget: 'main',
      request: {
        requestId: 'req-1',
        callId: 'call-1',
        conversationId: 'conv-live',
        turnIndex: 1,
        toolName: 'edit_file',
        displayName: 'Edit file',
        riskTier: 'write',
        scopeKey: 'folder:/docs',
        preview: {
          kind: 'diff',
          title: 'Edit notes.md',
          filePath: 'notes.md',
          unifiedDiff: '-old\n+new',
          addedLines: 1,
          removedLines: 1
        },
        requestedAt: '2027-01-01T00:00:01.000Z'
      }
    });
    assert.equal(store.getState().pendingApprovalQueue.length, 1);

    const ok = await store.getState().resolveToolApproval({
      requestId: 'req-1',
      action: 'allow-once'
    });
    assert.equal(ok, true);
    assert.deepEqual(resolvedDecisions, [{ requestId: 'req-1', action: 'allow-once' }]);

    await store.getState().openHistoryConversation('conv-tools', [
      {
        id: 1,
        name: 'Chat',
        prompt: '{{input}}',
        allowPreSendInput: true,
        allowScreenshotInput: false,
        enableWebSearch: false,
        enableWebFetch: false
      }
    ]);
    assert.equal(cancelCalls, 1);
    assert.equal(store.getState().pendingApprovalQueue.length, 0);
    assert.equal(store.getState().pendingToolActivity.length, 0);
    const assistantMsg = store.getState().detailMessages.find((m) => m.role === 'assistant');
    assert.equal(assistantMsg?.toolActivity?.length, 1);
    assert.equal(assistantMsg?.toolActivity?.[0]?.toolName, 'web_search');
  });
});
