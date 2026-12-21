import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createChatSessionStore, type ChatSessionApi } from '../chat-session-store';
import { normalizeReasoningEffort } from '../workspace-utils';

/**
 * Create a minimal ChatSessionApi stub for testing voice capability checks.
 * @param config Stubbed provider connection states.
 * @returns ChatSessionApi and captured notifications/section redirects.
 */
function createVoiceTestApi(config: {
  openRouterHasKey: boolean;
  chatGptConnected: boolean;
  openAiByokHasKey: boolean;
  anthropicByokHasKey?: boolean;
}) {
  const notifications: Array<{ message: string; type?: string }> = [];
  const openedSections: string[] = [];

  const api: ChatSessionApi = {
    async getLlmSettings() {
      return { selectedModel: 'openrouter/free' };
    },
    async requestLlmResponse() {
      return { success: true };
    },
    async cancelResponseStreaming() {
      return { success: true };
    },
    async replaceTextAndClose() {
      return { success: true };
    },
    async getInteractionConversation() {
      return [];
    },
    async resolveAttachmentFile() {
      return { success: true };
    },
    async copyTextToClipboard() {
      return { success: true };
    },
    async getOpenRouterKeyStatus() {
      return { hasKey: config.openRouterHasKey };
    },
    async getChatGptStatus() {
      return { connected: config.chatGptConnected };
    },
    async getDirectByokStatus() {
      return {
        openai: { hasKey: config.openAiByokHasKey, updatedAt: null },
        anthropic: { hasKey: Boolean(config.anthropicByokHasKey), updatedAt: null },
        google: { hasKey: false, updatedAt: null }
      };
    },
    notify(message, type) {
      notifications.push({ message, type });
    },
    onOpenSettingsSection(section) {
      openedSections.push(section);
    }
  };

  return { api, notifications, openedSections };
}

describe('Direct BYOK & 5-level Reasoning Effort UI helpers', () => {
  it('normalizeReasoningEffort maps minimal to low and preserves xhigh', () => {
    assert.equal(normalizeReasoningEffort('none'), 'none');
    assert.equal(normalizeReasoningEffort('minimal'), 'low');
    assert.equal(normalizeReasoningEffort('low'), 'low');
    assert.equal(normalizeReasoningEffort('medium'), 'medium');
    assert.equal(normalizeReasoningEffort('high'), 'high');
    assert.equal(normalizeReasoningEffort('xhigh'), 'xhigh');
    assert.equal(normalizeReasoningEffort('unknown'), 'none');
    assert.equal(normalizeReasoningEffort(null), 'none');
  });

  it('checkVoiceCapability allows voice when OpenAI BYOK key is saved even without OpenRouter', async () => {
    const { api, notifications, openedSections } = createVoiceTestApi({
      openRouterHasKey: false,
      chatGptConnected: true,
      openAiByokHasKey: true
    });
    const store = createChatSessionStore(api);
    const allowed = await store.getState().checkVoiceCapability();
    assert.equal(allowed, true);
    assert.equal(notifications.length, 0);
    assert.equal(openedSections.length, 0);
  });

  it('checkVoiceCapability blocks and redirects to api-keys when only Anthropic/ChatGPT are connected', async () => {
    const { api, notifications, openedSections } = createVoiceTestApi({
      openRouterHasKey: false,
      chatGptConnected: false,
      openAiByokHasKey: false,
      anthropicByokHasKey: true
    });
    const store = createChatSessionStore(api);
    const allowed = await store.getState().checkVoiceCapability();
    assert.equal(allowed, false);
    assert.equal(notifications.length, 1);
    assert.deepEqual(openedSections, ['api-keys']);
  });
});
