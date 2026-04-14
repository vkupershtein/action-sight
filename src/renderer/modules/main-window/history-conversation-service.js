/**
 * Provides history conversation ordering, hydration, and transcript utilities.
 */
export class HistoryConversationService {
  /**
   * Create one conversation service instance.
   * @param {{electronAPI: object, createChatMessageFactory?: Function}} deps
   */
  constructor(deps = {}) {
    this.electronAPI = deps.electronAPI || window.electronAPI;
    this._createChatMessageFactory = deps.createChatMessageFactory || this._defaultCreateChatMessage;
  }

  /**
   * Default chat message factory fallback.
   * @param {string} role
   * @param {string} content
   * @param {string} timestampIso
   * @returns {{id: string, role: string, content: string, timestampIso: string}}
   */
  _defaultCreateChatMessage(role, content, timestampIso = '') {
    return {
      id: `msg-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      role,
      content,
      timestampIso,
      isEditing: false
    };
  }

  /**
   * Create one chat message using injected factory.
   * @param {string} role
   * @param {string} content
   * @param {string} [timestampIso]
   * @returns {{id: string, role: string, content: string, timestampIso: string}}
   */
  createChatMessage(role, content, timestampIso = '') {
    return this._createChatMessageFactory(role, content, timestampIso);
  }

  /**
   * Normalize one conversation id from interaction row.
   * @param {object} interaction
   * @returns {string}
   */
  getConversationId(interaction) {
    const raw = typeof interaction?.conversation_id === 'string' ? interaction.conversation_id.trim() : '';
    if (raw) return raw;
    return `legacy-${interaction?.id || '0'}`;
  }

  /**
   * Normalize turn index from one interaction row.
   * @param {object} interaction
   * @returns {number}
   */
  getTurnIndex(interaction) {
    const value = Number(interaction?.turn_index);
    if (Number.isInteger(value) && value > 0) return value;
    return 1;
  }

  /**
   * Compare two interaction rows in deterministic turn order.
   * @param {object} left
   * @param {object} right
   * @returns {number}
   */
  compareInteractionTurns(left, right) {
    const turnDelta = this.getTurnIndex(left) - this.getTurnIndex(right);
    if (turnDelta !== 0) return turnDelta;
    const leftTime = Date.parse(left?.created_at || '') || 0;
    const rightTime = Date.parse(right?.created_at || '') || 0;
    if (leftTime !== rightTime) return leftTime - rightTime;
    return Number(left?.id || 0) - Number(right?.id || 0);
  }

  /**
   * Resolve one conversation latest activity timestamp.
   * @param {object|null} latest
   * @returns {number}
   */
  getConversationLatestTime(latest) {
    const updated = Date.parse(latest?.updated_at || '');
    if (Number.isFinite(updated) && updated > 0) return updated;
    const created = Date.parse(latest?.created_at || '');
    if (Number.isFinite(created) && created > 0) return created;
    return 0;
  }

  /**
   * Normalize one interaction row for local upsert operations.
   * @param {object} interaction
   * @returns {object|null}
   */
  normalizeHistoryInteraction(interaction) {
    if (!interaction || typeof interaction !== 'object') return null;
    return {
      ...interaction,
      conversation_id: this.getConversationId(interaction),
      turn_index: this.getTurnIndex(interaction)
    };
  }

  /**
   * Build sorted conversation groups from interaction rows.
   * @param {Array<object>} rows
   * @returns {Array<object>}
   */
  buildConversations(rows) {
    const grouped = new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
      const conversationId = this.getConversationId(row);
      if (!grouped.has(conversationId)) grouped.set(conversationId, { id: conversationId, turns: [] });
      grouped.get(conversationId).turns.push(row);
    }

    const result = Array.from(grouped.values()).map((conversation) => {
      const turns = [...conversation.turns].sort((left, right) => this.compareInteractionTurns(left, right));
      const latest = turns[turns.length - 1] || null;
      return {
        id: conversation.id,
        turns,
        latest,
        latestTime: this.getConversationLatestTime(latest)
      };
    });

    result.sort((left, right) => {
      const leftTime = Number(left?.latestTime || 0);
      const rightTime = Number(right?.latestTime || 0);
      if (leftTime !== rightTime) return rightTime - leftTime;
      return String(left?.id || '').localeCompare(String(right?.id || ''));
    });
    return result;
  }

  /**
   * Upsert one interaction into local conversation history state.
   * @param {Array<object>} currentConversations
   * @param {object} interaction
   * @returns {{updated: boolean, conversations: Array<object>}}
   */
  upsertInteraction(currentConversations, interaction) {
    const normalized = this.normalizeHistoryInteraction(interaction);
    if (!normalized) {
      return { updated: false, conversations: Array.isArray(currentConversations) ? currentConversations : [] };
    }

    const conversations = Array.isArray(currentConversations)
      ? currentConversations.map((conversation) => ({
        ...conversation,
        turns: Array.isArray(conversation?.turns) ? [...conversation.turns] : []
      }))
      : [];

    const conversationId = normalized.conversation_id;
    let conversation = conversations.find((item) => item.id === conversationId);
    if (!conversation) {
      conversation = { id: conversationId, turns: [], latest: null, latestTime: 0 };
      conversations.push(conversation);
    }

    const interactionId = Number(normalized.id);
    let turnIndex = -1;
    if (Number.isFinite(interactionId) && interactionId > 0) {
      turnIndex = conversation.turns.findIndex((turn) => Number(turn?.id) === interactionId);
    }
    if (turnIndex < 0) {
      turnIndex = conversation.turns.findIndex((turn) => this.getTurnIndex(turn) === normalized.turn_index);
    }

    if (turnIndex >= 0) {
      conversation.turns[turnIndex] = { ...conversation.turns[turnIndex], ...normalized };
    } else {
      conversation.turns.push(normalized);
    }

    conversation.turns.sort((left, right) => this.compareInteractionTurns(left, right));
    conversation.latest = conversation.turns[conversation.turns.length - 1] || null;
    conversation.latestTime = this.getConversationLatestTime(conversation.latest);

    conversations.sort((left, right) => {
      const leftTime = Number(left?.latestTime || 0);
      const rightTime = Number(right?.latestTime || 0);
      if (leftTime !== rightTime) return rightTime - leftTime;
      return String(left?.id || '').localeCompare(String(right?.id || ''));
    });

    return { updated: true, conversations };
  }

  /**
   * Build renderer message objects from persisted conversation turns.
   * @param {Array<object>} turns
   * @returns {Array<object>}
   */
  buildMessagesFromTurns(turns) {
    const output = [];
    for (const turn of Array.isArray(turns) ? turns : []) {
      const prompt = String(turn?.prompt_text || '').trim();
      const response = String(turn?.response_text || '').trim();
      const timestampIso = String(turn?.updated_at || turn?.created_at || '').trim();
      if (prompt) output.push(this.createChatMessage('user', prompt, timestampIso));
      if (response) output.push(this.createChatMessage('assistant', response, timestampIso));
    }
    return output;
  }

  /**
   * Resolve first-turn input seed from one persisted conversation.
   * @param {Array<object>} turns
   * @returns {string|null}
   */
  resolveInitialInputSeed(turns) {
    if (!Array.isArray(turns) || turns.length === 0) return '';
    const firstTurn = turns.find((turn) => {
      const prompt = String(turn?.prompt_text || '').trim();
      return prompt.length > 0;
    }) || turns[0];
    const inputText = String(firstTurn?.input_text || '').trim();
    if (inputText) return inputText;
    return null;
  }

  /**
   * Fetch one conversation turns payload.
   * @param {string} conversationId
   * @returns {Promise<{success: boolean, turns: Array<object>, latest: object|null, error?: string}>}
   */
  async hydrateConversation(conversationId) {
    const id = String(conversationId || '').trim();
    if (!id) {
      return { success: false, turns: [], latest: null, error: 'Conversation id is required.' };
    }

    try {
      const result = await this.electronAPI.getInteractionConversation(id);
      const turns = Array.isArray(result?.interactions) ? result.interactions : [];
      if (!result?.success || turns.length === 0) {
        return { success: false, turns: [], latest: null, error: result?.error || 'Conversation not found.' };
      }
      return { success: true, turns, latest: turns[turns.length - 1] || null };
    } catch (error) {
      return { success: false, turns: [], latest: null, error: error?.message || 'Conversation not found.' };
    }
  }

  /**
   * Restore detail state model from one persisted conversation.
   * @param {string} conversationId
   * @returns {Promise<{success: boolean, state: object|null, error?: string}>}
   */
  async restoreDetailState(conversationId) {
    const hydrated = await this.hydrateConversation(conversationId);
    if (!hydrated.success) {
      return { success: false, state: null, error: hydrated.error };
    }

    const latest = hydrated.latest;
    const turns = hydrated.turns;
    const detailTurnIndex = Number.isInteger(latest?.turn_index) && latest.turn_index > 0
      ? latest.turn_index
      : turns.length;

    return {
      success: true,
      state: {
        detailConversationId: String(conversationId || '').trim(),
        detailTurnIndex,
        detailMessages: this.buildMessagesFromTurns(turns),
        detailInitialInputSeed: this.resolveInitialInputSeed(turns),
        detailInitialAttachmentsSeed: null,
        latest,
        turns
      }
    };
  }
}
