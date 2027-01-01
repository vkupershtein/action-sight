const APP_DATA_EXPORT_FORMAT = 'promptcatcher.sync';
const APP_DATA_EXPORT_VERSION = 1;

class AppDataTransferService {
  /**
   * @param {{db: any}} deps
   */
  constructor(deps = {}) {
    this.db = deps.db;
  }

  /**
   * Export app data to a versioned envelope.
   * @param {{includeTemplates?: boolean, includeHistory?: boolean, appVersion?: string, metadata?: object}} options
   * @returns {{format: string, version: number, exportedAt: string, appVersion: string, metadata: object, data: {templates: Array<object>, interactions: Array<object>}, summary: {templateCount: number, interactionCount: number}, durationMs: number}}
   */
  exportData(options = {}) {
    const startedAt = Date.now();
    const includeTemplates = options?.includeTemplates !== false;
    const includeHistory = options?.includeHistory !== false;
    const templates = includeTemplates ? this.db.getTemplatesForExport() : [];
    const interactions = includeHistory ? this.db.getInteractionsForExport() : [];

    return {
      format: APP_DATA_EXPORT_FORMAT,
      version: APP_DATA_EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      appVersion: this.normalizeOptionalString(options?.appVersion),
      metadata: this.normalizeMetadata(options?.metadata),
      data: {
        templates,
        interactions
      },
      summary: {
        templateCount: templates.length,
        interactionCount: interactions.length
      },
      durationMs: Date.now() - startedAt
    };
  }

  /**
   * Import app data from one versioned envelope.
   * @param {object} payload
   * @param {{includeTemplates?: boolean, includeHistory?: boolean, dryRun?: boolean}} options
   * @returns {{success: boolean, summary: {templatesInserted: number, templatesSkipped: number, historyInserted: number, historyDuplicatesSkipped: number, historyCollisions: number}, collisions: Array<{conversationId: string, turnIndex: number, reason: string}>, errors: Array<string>, durationMs: number}}
   */
  importData(payload, options = {}) {
    const startedAt = Date.now();
    const includeTemplates = options?.includeTemplates !== false;
    const includeHistory = options?.includeHistory !== false;
    const dryRun = options?.dryRun === true;

    if (!includeTemplates && !includeHistory) {
      throw new Error('Select templates, history, or both for import.');
    }

    const normalizedPayload = this.validateAndNormalizeImportPayload(payload);
    const importResult = this.db.executeTransaction((normalized, cfg) => this.runImportTransaction(normalized, cfg), normalizedPayload, {
      includeTemplates,
      includeHistory,
      dryRun
    });

    return {
      success: true,
      summary: importResult.summary,
      collisions: importResult.collisions,
      errors: importResult.errors,
      durationMs: Date.now() - startedAt
    };
  }

  /**
   * Execute one normalized import transaction.
   * @param {{data: {templates: Array<object>, interactions: Array<object>}}} normalizedPayload
   * @param {{includeTemplates: boolean, includeHistory: boolean, dryRun: boolean}} options
   * @returns {{summary: {templatesInserted: number, templatesSkipped: number, historyInserted: number, historyDuplicatesSkipped: number, historyCollisions: number}, collisions: Array<{conversationId: string, turnIndex: number, reason: string}>, errors: Array<string>}}
   */
  runImportTransaction(normalizedPayload, options) {
    const summary = {
      templatesInserted: 0,
      templatesSkipped: 0,
      historyInserted: 0,
      historyDuplicatesSkipped: 0,
      historyCollisions: 0
    };
    const collisions = [];
    const errors = [];

    if (options.includeTemplates) {
      const templateResult = this.importTemplates(normalizedPayload.data.templates, options);
      summary.templatesInserted = templateResult.inserted;
      summary.templatesSkipped = templateResult.skipped;
    }

    if (options.includeHistory) {
      const historyResult = this.importInteractions(normalizedPayload.data.interactions, options);
      summary.historyInserted = historyResult.inserted;
      summary.historyDuplicatesSkipped = historyResult.duplicatesSkipped;
      summary.historyCollisions = historyResult.collisions.length;
      collisions.push(...historyResult.collisions);
    }

    return { summary, collisions, errors };
  }

  /**
   * Import normalized templates with name+prompt dedupe.
   * @param {Array<object>} templates
   * @param {{dryRun: boolean}} options
   * @returns {{inserted: number, skipped: number}}
   */
  importTemplates(templates, options) {
    const identitySet = this.buildTemplateIdentitySet();
    let inserted = 0;
    let skipped = 0;

    for (const template of templates) {
      const key = this.buildTemplateIdentityKey(template.name, template.prompt);
      if (identitySet.has(key)) {
        skipped += 1;
        continue;
      }

      if (!options.dryRun) {
        this.db.insertImportedTemplate(template);
      }
      inserted += 1;
      identitySet.add(key);
    }

    return { inserted, skipped };
  }

  /**
   * Import normalized interactions with duplicate/collision checks.
   * @param {Array<object>} interactions
   * @param {{dryRun: boolean}} options
   * @returns {{inserted: number, duplicatesSkipped: number, collisions: Array<{conversationId: string, turnIndex: number, reason: string}>}}
   */
  importInteractions(interactions, options) {
    const signatureMap = this.buildInteractionSignatureMap();
    let inserted = 0;
    let duplicatesSkipped = 0;
    const collisions = [];

    for (const interaction of interactions) {
      const key = this.buildInteractionCollisionKey(interaction.conversation_id, interaction.turn_index);
      const signature = this.buildInteractionContentSignature(interaction);
      const existingSignature = signatureMap.get(key);

      if (!existingSignature) {
        if (!options.dryRun) {
          this.db.insertImportedInteraction(interaction);
        }
        inserted += 1;
        signatureMap.set(key, signature);
        continue;
      }

      if (existingSignature === signature) {
        duplicatesSkipped += 1;
        continue;
      }

      collisions.push({
        conversationId: interaction.conversation_id,
        turnIndex: interaction.turn_index,
        reason: 'Incoming turn conflicts with existing conversation_id + turn_index content.'
      });
    }

    return { inserted, duplicatesSkipped, collisions };
  }

  /**
   * Build identity set from current template rows.
   * @returns {Set<string>}
   */
  buildTemplateIdentitySet() {
    const rows = this.db.getTemplateIdentityRowsForImport();
    return rows.reduce((acc, row) => {
      acc.add(this.buildTemplateIdentityKey(row?.name, row?.prompt));
      return acc;
    }, new Set());
  }

  /**
   * Build interaction signature map from current interaction rows.
   * @returns {Map<string, string>}
   */
  buildInteractionSignatureMap() {
    const rows = this.db.getInteractionRowsForImportIndex();
    return rows.reduce((acc, row) => {
      const key = this.buildInteractionCollisionKey(row?.conversation_id, row?.turn_index);
      if (!acc.has(key)) {
        acc.set(key, this.buildInteractionContentSignature(row));
      }
      return acc;
    }, new Map());
  }

  /**
   * Validate and normalize one import payload.
   * @param {object} payload
   * @returns {{format: string, version: number, exportedAt: string|null, appVersion: string|null, metadata: object, data: {templates: Array<object>, interactions: Array<object>}}}
   */
  validateAndNormalizeImportPayload(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('Invalid import file: expected a JSON object.');
    }
    if (payload.format !== APP_DATA_EXPORT_FORMAT) {
      throw new Error(`Unsupported import format. Expected "${APP_DATA_EXPORT_FORMAT}".`);
    }

    const version = Number(payload.version);
    if (!Number.isInteger(version)) {
      throw new Error('Invalid import file: missing numeric version.');
    }
    if (version !== APP_DATA_EXPORT_VERSION) {
      throw new Error(`Unsupported import version "${version}". This app supports version ${APP_DATA_EXPORT_VERSION}.`);
    }

    return {
      format: payload.format,
      version,
      exportedAt: this.normalizeOptionalIsoTimestamp(payload.exportedAt),
      appVersion: this.normalizeOptionalString(payload.appVersion),
      metadata: this.normalizeMetadata(payload.metadata),
      data: this.validateAndNormalizeImportDataNode(payload.data)
    };
  }

  /**
   * Validate and normalize one import payload data node.
   * @param {object} dataNode
   * @returns {{templates: Array<object>, interactions: Array<object>}}
   */
  validateAndNormalizeImportDataNode(dataNode) {
    if (!dataNode || typeof dataNode !== 'object' || Array.isArray(dataNode)) {
      throw new Error('Invalid import file: "data" must be an object.');
    }
    if (!Array.isArray(dataNode.templates)) {
      throw new Error('Invalid import file: "data.templates" must be an array.');
    }
    if (!Array.isArray(dataNode.interactions)) {
      throw new Error('Invalid import file: "data.interactions" must be an array.');
    }

    return {
      templates: dataNode.templates.map((item, index) => this.normalizeImportedTemplateItem(item, index)),
      interactions: dataNode.interactions.map((item, index) => this.normalizeImportedInteractionItem(item, index))
    };
  }

  /**
   * Normalize one template item from import payload.
   * @param {object} item
   * @param {number} index
   * @returns {object}
   */
  normalizeImportedTemplateItem(item, index) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`Invalid template at index ${index}: expected object.`);
    }

    const name = this.requireNonEmptyString(item.name, `template[${index}].name`);
    const prompt = this.requireNonEmptyString(item.prompt, `template[${index}].prompt`);
    const allowPreSendInput = this.toDbBool(item.allowPreSendInput ?? item.allow_pre_send_input);
    const allowScreenshotInput = this.toDbBool(item.allowScreenshotInput ?? item.allow_screenshot_input);
    const allowImageInput = this.toDbBool(item.allowImageInput ?? item.allow_image_input);
    const allowPdfInput = this.toDbBool(item.allowPdfInput ?? item.allow_pdf_input);
    const enableWebSearch = this.toDbBool(item.enableWebSearch ?? item.enable_web_search);
    const enableWebFetch = this.toDbBool(item.enableWebFetch ?? item.enable_web_fetch);

    return {
      id: this.normalizeOptionalInteger(item.id),
      name,
      prompt,
      template_hotkey: this.normalizeOptionalHotkey(item.templateHotkey ?? item.template_hotkey),
      allow_pre_send_input: allowPreSendInput,
      allow_screenshot_input: allowScreenshotInput,
      allow_image_input: allowImageInput,
      allow_pdf_input: allowPdfInput,
      enable_web_search: enableWebSearch,
      enable_web_fetch: enableWebFetch,
      reasoning_effort: item.reasoningEffort !== undefined ? item.reasoningEffort : (item.reasoning_effort !== undefined ? item.reasoning_effort : null),
      created_at: this.normalizeOptionalIsoTimestamp(item.created_at) || new Date().toISOString(),
      updated_at: this.normalizeOptionalIsoTimestamp(item.updated_at) || new Date().toISOString()
    };
  }

  /**
   * Normalize one interaction item from import payload.
   * @param {object} item
   * @param {number} index
   * @returns {object}
   */
  normalizeImportedInteractionItem(item, index) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`Invalid interaction at index ${index}: expected object.`);
    }

    const conversationId = this.requireNonEmptyString(item.conversation_id, `interaction[${index}].conversation_id`);
    const turnIndex = this.requirePositiveInteger(item.turn_index, `interaction[${index}].turn_index`);
    const model = this.requireNonEmptyString(item.model, `interaction[${index}].model`);
    const promptText = this.requireNonEmptyString(item.prompt_text, `interaction[${index}].prompt_text`);
    const createdAt = this.normalizeOptionalIsoTimestamp(item.created_at);
    const updatedAt = this.normalizeOptionalIsoTimestamp(item.updated_at);

    return {
      id: this.normalizeOptionalInteger(item.id),
      conversation_id: conversationId,
      turn_index: turnIndex,
      template_id: this.normalizeOptionalInteger(item.template_id),
      template_name: this.normalizeOptionalString(item.template_name),
      title: this.normalizeOptionalString(item.title),
      model,
      prompt_text: promptText,
      input_text: this.normalizeOptionalString(item.input_text),
      response_text: this.normalizeOptionalString(item.response_text),
      usage_json: this.normalizeOptionalString(item.usage_json),
      tool_activity_json: this.normalizeOptionalString(item.tool_activity_json),
      status: this.normalizeOptionalString(item.status) || 'completed',
      error: this.normalizeOptionalString(item.error),
      created_at: createdAt || new Date().toISOString(),
      updated_at: updatedAt || createdAt || new Date().toISOString()
    };
  }

  /**
   * Build dedupe identity key for one template.
   * @param {string} name
   * @param {string} prompt
   * @returns {string}
   */
  buildTemplateIdentityKey(name, prompt) {
    return `${this.normalizeComparableText(name)}\u0000${this.normalizeComparableText(prompt)}`;
  }

  /**
   * Build collision key for one interaction.
   * @param {string} conversationId
   * @param {number} turnIndex
   * @returns {string}
   */
  buildInteractionCollisionKey(conversationId, turnIndex) {
    return `${this.normalizeComparableText(conversationId)}::${Number(turnIndex)}`;
  }

  /**
   * Build comparable interaction content signature.
   * @param {object} interaction
   * @returns {string}
   */
  buildInteractionContentSignature(interaction) {
    return [
      this.normalizeComparableText(interaction?.template_name),
      this.normalizeComparableText(interaction?.title),
      this.normalizeComparableText(interaction?.model),
      this.normalizeComparableText(interaction?.prompt_text),
      this.normalizeComparableText(interaction?.input_text),
      this.normalizeComparableText(interaction?.response_text),
      this.normalizeComparableText(interaction?.status),
      this.normalizeComparableText(interaction?.error)
    ].join('\u0001');
  }

  /**
   * Normalize metadata object.
   * @param {unknown} metadata
   * @returns {object}
   */
  normalizeMetadata(metadata) {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
      return {};
    }
    return { ...metadata };
  }

  /**
   * Normalize optional string values.
   * @param {unknown} value
   * @returns {string|null}
   */
  normalizeOptionalString(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }

  /**
   * Normalize optional integer values.
   * @param {unknown} value
   * @returns {number|null}
   */
  normalizeOptionalInteger(value) {
    const numeric = Number(value);
    if (!Number.isInteger(numeric)) return null;
    return numeric;
  }

  /**
   * Normalize optional ISO timestamp values.
   * @param {unknown} value
   * @returns {string|null}
   */
  normalizeOptionalIsoTimestamp(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Date.parse(trimmed);
    if (Number.isNaN(parsed)) return null;
    return new Date(parsed).toISOString();
  }

  /**
   * Normalize optional hotkey strings.
   * @param {unknown} value
   * @returns {string|null}
   */
  normalizeOptionalHotkey(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }

  /**
   * Require one non-empty string.
   * @param {unknown} value
   * @param {string} label
   * @returns {string}
   */
  requireNonEmptyString(value, label) {
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error(`Invalid import file: ${label} must be a non-empty string.`);
    }
    return value.trim();
  }

  /**
   * Require one positive integer.
   * @param {unknown} value
   * @param {string} label
   * @returns {number}
   */
  requirePositiveInteger(value, label) {
    const numeric = Number(value);
    if (!Number.isInteger(numeric) || numeric <= 0) {
      throw new Error(`Invalid import file: ${label} must be a positive integer.`);
    }
    return numeric;
  }

  /**
   * Normalize values used in text comparisons.
   * @param {unknown} value
   * @returns {string}
   */
  normalizeComparableText(value) {
    if (value == null) return '';
    return String(value).trim();
  }

  /**
   * Convert one value to DB integer bool representation.
   * @param {unknown} value
   * @returns {0|1}
   */
  toDbBool(value) {
    return value ? 1 : 0;
  }
}

module.exports = {
  AppDataTransferService,
  APP_DATA_EXPORT_FORMAT,
  APP_DATA_EXPORT_VERSION
};
