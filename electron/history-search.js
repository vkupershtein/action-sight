class HistorySearchService {
  /**
   * Create a history search service.
   * @param {{db: object}} params - Service dependencies.
   */
  constructor(params) {
    this.db = params?.db;
  }

  /**
   * Search conversation history with FTS primary retrieval and fuzzy fallback.
   * @param {object} payload - Search payload from IPC.
   * @param {string} payload.query - Raw user query.
   * @param {number} [payload.limit] - Max number of conversations to return.
   * @param {number} [payload.offset] - Conversation offset for pagination.
   * @param {object} [payload.filters] - Optional search filters.
   * @returns {{query: string, interactions: Array<object>, matches: Array<object>}}
   */
  searchInteractions(payload = {}) {
    const query = this.normalizeQuery(payload.query);
    const limit = this.normalizeLimit(payload.limit);
    const offset = this.normalizeOffset(payload.offset);
    const filters = this.normalizeFilters(payload.filters);

    if (!query) {
      return {
        query: '',
        interactions: this.db.getInteractions(limit),
        matches: []
      };
    }

    const candidateLimit = this.getCandidateLimit(limit, offset);
    const ftsQuery = this.buildFtsQuery(query);
    const ftsCandidates = ftsQuery
      ? this.db.searchInteractionsFts({ query: ftsQuery, limit: candidateLimit, filters })
      : [];
    const fuzzyCandidates = this.getFuzzyCandidates({
      query,
      filters,
      candidateLimit,
      existingIds: new Set(ftsCandidates.map((item) => item.id))
    });

    const rankedCandidates = this.mergeAndRankCandidates({ query, ftsCandidates, fuzzyCandidates });
    const rankedConversations = this.rankConversations(rankedCandidates);
    const pagedConversations = rankedConversations.slice(offset, offset + limit);
    const conversationIds = pagedConversations.map((entry) => entry.conversationId);
    const interactions = this.db.getInteractionsByConversationIds(conversationIds);

    return {
      query,
      interactions,
      matches: pagedConversations.map((entry) => ({
        conversationId: entry.conversationId,
        score: entry.score,
        matchedInteractionId: entry.interaction.id,
        snippet: this.getSnippetFromInteraction(entry.interaction)
      }))
    };
  }

  /**
   * Normalize a raw search query.
   * @param {unknown} value - Raw query.
   * @returns {string}
   */
  normalizeQuery(value) {
    if (typeof value !== 'string') return '';
    return value.trim().replace(/\s+/g, ' ');
  }

  /**
   * Normalize search result limits.
   * @param {unknown} value - Requested limit.
   * @returns {number}
   */
  normalizeLimit(value) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return 30;
    return Math.min(Math.max(Math.floor(numeric), 1), 100);
  }

  /**
   * Normalize search offset.
   * @param {unknown} value - Requested offset.
   * @returns {number}
   */
  normalizeOffset(value) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return 0;
    return Math.max(Math.floor(numeric), 0);
  }

  /**
   * Normalize optional filter payload.
   * @param {unknown} rawFilters - Raw filter object.
   * @returns {{status: string|null, model: string|null, dateFrom: string|null, dateTo: string|null}}
   */
  normalizeFilters(rawFilters) {
    const filters = rawFilters && typeof rawFilters === 'object' ? rawFilters : {};
    return {
      status: this.normalizeOptionalString(filters.status),
      model: this.normalizeOptionalString(filters.model),
      dateFrom: this.normalizeOptionalDate(filters.dateFrom),
      dateTo: this.normalizeOptionalDate(filters.dateTo)
    };
  }

  /**
   * Normalize optional short strings.
   * @param {unknown} value - Input value.
   * @returns {string|null}
   */
  normalizeOptionalString(value) {
    if (typeof value !== 'string') return null;
    const next = value.trim();
    return next.length > 0 ? next : null;
  }

  /**
   * Normalize optional ISO-like date strings.
   * @param {unknown} value - Input value.
   * @returns {string|null}
   */
  normalizeOptionalDate(value) {
    if (typeof value !== 'string') return null;
    const next = value.trim();
    if (!/^\d{4}-\d{2}-\d{2}/.test(next)) return null;
    return next;
  }

  /**
   * Compute how many candidates to evaluate for ranking.
   * @param {number} limit - Pagination limit.
   * @param {number} offset - Pagination offset.
   * @returns {number}
   */
  getCandidateLimit(limit, offset) {
    const base = (offset + limit) * 5;
    return Math.min(Math.max(base, 120), 600);
  }

  /**
   * Build a safe FTS5 MATCH query from user text.
   * @param {string} query - Normalized user query.
   * @returns {string}
   */
  buildFtsQuery(query) {
    const tokens = this.extractTokens(query);
    if (tokens.length === 0) return '';
    return tokens
      .map((token) => `${this.escapeFtsToken(token)}*`)
      .join(' AND ');
  }

  /**
   * Escape one token for FTS5 MATCH syntax.
   * @param {string} token - Token value.
   * @returns {string}
   */
  escapeFtsToken(token) {
    return `"${token.replace(/"/g, '""')}"`;
  }

  /**
   * Extract searchable tokens from free text.
   * @param {string} value - Raw query.
   * @returns {string[]}
   */
  extractTokens(value) {
    return value
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .map((token) => token.trim())
      .filter((token) => token.length > 1)
      .slice(0, 8);
  }

  /**
   * Build fuzzy fallback candidates from recent history.
   * @param {{query: string, filters: object, candidateLimit: number, existingIds: Set<number>}} params - Fuzzy input params.
   * @returns {Array<{row: object, score: number}>}
   */
  getFuzzyCandidates(params) {
    const recent = this.db.getRecentInteractionCandidatesForSearch({
      limit: params.candidateLimit,
      filters: params.filters
    });

    return recent
      .filter((row) => !params.existingIds.has(row.id))
      .map((row) => ({ row, score: this.computeFuzzyScore(params.query, row) }))
      .filter((entry) => entry.score >= 0.24)
      .sort((left, right) => right.score - left.score)
      .slice(0, params.candidateLimit);
  }

  /**
   * Merge and rank FTS and fuzzy candidates.
   * @param {{query: string, ftsCandidates: Array<object>, fuzzyCandidates: Array<{row: object, score: number}>}} params - Candidate sets.
   * @returns {Array<{interaction: object, score: number}>}
   */
  mergeAndRankCandidates(params) {
    const byInteractionId = new Map();

    params.ftsCandidates.forEach((row) => {
      const score = this.computeFtsScore(params.query, row);
      byInteractionId.set(row.id, { interaction: row, score });
    });

    params.fuzzyCandidates.forEach((entry) => {
      const existing = byInteractionId.get(entry.row.id);
      if (!existing || entry.score > existing.score) {
        byInteractionId.set(entry.row.id, { interaction: entry.row, score: entry.score });
      }
    });

    return [...byInteractionId.values()].sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      return this.toSortableTime(right.interaction.created_at) - this.toSortableTime(left.interaction.created_at);
    });
  }

  /**
   * Rank candidates by conversation and keep best match per conversation.
   * @param {Array<{interaction: object, score: number}>} rankedCandidates - Ranked interaction hits.
   * @returns {Array<{conversationId: string, interaction: object, score: number}>}
   */
  rankConversations(rankedCandidates) {
    const byConversation = new Map();

    rankedCandidates.forEach((entry) => {
      const conversationId = this.getConversationId(entry.interaction);
      if (!byConversation.has(conversationId)) {
        byConversation.set(conversationId, {
          conversationId,
          interaction: entry.interaction,
          score: entry.score
        });
        return;
      }

      const previous = byConversation.get(conversationId);
      if (entry.score > previous.score) {
        byConversation.set(conversationId, {
          conversationId,
          interaction: entry.interaction,
          score: entry.score
        });
      }
    });

    return [...byConversation.values()].sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      return this.toSortableTime(right.interaction.created_at) - this.toSortableTime(left.interaction.created_at);
    });
  }

  /**
   * Compute a normalized FTS score from bm25 rank values.
   * @param {string} query - Search query.
   * @param {object} row - Candidate row.
   * @returns {number}
   */
  computeFtsScore(query, row) {
    const numericRank = Number(row?.fts_rank);
    const normalizedRank = Number.isFinite(numericRank) ? Math.max(numericRank, 0) : 1000;
    const baseScore = 1 / (1 + normalizedRank);
    const haystack = this.toSearchBody(row);
    const queryNormalized = query.toLowerCase();
    const containsQuery = haystack.includes(queryNormalized);
    return containsQuery ? Math.min(baseScore + 0.12, 1) : baseScore;
  }

  /**
   * Compute fuzzy score for one interaction row.
   * @param {string} query - Search query.
   * @param {object} row - Candidate row.
   * @returns {number}
   */
  computeFuzzyScore(query, row) {
    const queryBody = this.normalizeText(query);
    const textBody = this.toSearchBody(row);
    if (!queryBody || !textBody) return 0;

    if (textBody.includes(queryBody)) return 0.95;

    const queryTokens = this.extractTokens(queryBody);
    if (queryTokens.length === 0) return 0;

    const hitCount = queryTokens.filter((token) => textBody.includes(token)).length;
    const tokenRatio = hitCount / queryTokens.length;
    const dice = this.computeDiceCoefficient(queryBody, textBody.slice(0, 600));

    return (tokenRatio * 0.75) + (dice * 0.25);
  }

  /**
   * Build a normalized search body from prompt/response text.
   * @param {object} row - Interaction row.
   * @returns {string}
   */
  toSearchBody(row) {
    return this.normalizeText(`${row?.prompt_text || ''} ${row?.response_text || ''}`);
  }

  /**
   * Normalize free text for token search.
   * @param {string} value - Input text.
   * @returns {string}
   */
  normalizeText(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Compute Dice coefficient for two strings.
   * @param {string} left - Left string.
   * @param {string} right - Right string.
   * @returns {number}
   */
  computeDiceCoefficient(left, right) {
    const leftBigrams = this.getBigrams(left);
    const rightBigrams = this.getBigrams(right);

    if (leftBigrams.length === 0 || rightBigrams.length === 0) return 0;

    const rightMap = new Map();
    rightBigrams.forEach((item) => {
      rightMap.set(item, (rightMap.get(item) || 0) + 1);
    });

    let overlap = 0;
    leftBigrams.forEach((item) => {
      const current = rightMap.get(item) || 0;
      if (current > 0) {
        overlap += 1;
        rightMap.set(item, current - 1);
      }
    });

    return (2 * overlap) / (leftBigrams.length + rightBigrams.length);
  }

  /**
   * Generate character bigrams for a normalized string.
   * @param {string} value - Input string.
   * @returns {string[]}
   */
  getBigrams(value) {
    if (!value || value.length < 2) return [];
    const output = [];
    for (let i = 0; i < value.length - 1; i += 1) {
      output.push(value.slice(i, i + 2));
    }
    return output;
  }

  /**
   * Build a compact snippet from the matched interaction.
   * @param {object} interaction - Interaction row.
   * @returns {string}
   */
  getSnippetFromInteraction(interaction) {
    const source = `${interaction?.response_text || ''} ${interaction?.prompt_text || ''}`
      .replace(/\s+/g, ' ')
      .trim();
    if (!source) return '';
    return source.length <= 140 ? source : `${source.slice(0, 140)}...`;
  }

  /**
   * Resolve conversation id for one interaction row.
   * @param {object} interaction - Interaction row.
   * @returns {string}
   */
  getConversationId(interaction) {
    if (typeof interaction?.conversation_id === 'string' && interaction.conversation_id.trim()) {
      return interaction.conversation_id;
    }
    return `legacy-${interaction?.id}`;
  }

  /**
   * Convert date-like values to sortable timestamps.
   * @param {string} value - Date string.
   * @returns {number}
   */
  toSortableTime(value) {
    const timestamp = Date.parse(value || '');
    return Number.isNaN(timestamp) ? 0 : timestamp;
  }
}

module.exports = HistorySearchService;
