const Database = require('better-sqlite3');
const { randomUUID } = require('crypto');
const fs = require('fs');
const path = require('path');

const BUNDLED_TEMPLATE_CATALOG_PATH = path.join(__dirname, '..', 'src', 'renderer', 'config', 'prompt-templates.json');
const SQLITE_UTC_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/;
const ISO_NO_ZONE_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/;
const SQLITE_ISO_UTC_NOW = "STRFTIME('%Y-%m-%dT%H:%M:%fZ', 'now')";
const DEFAULT_TEMPLATE_HOTKEY_CANDIDATES = process.platform === 'darwin'
  ? [
      'Control+1',
      'Control+2',
      'Control+3',
      'Control+4',
      'Control+5'
    ]
  : [
      'CommandOrControl+1',
      'CommandOrControl+2',
      'CommandOrControl+3',
      'CommandOrControl+4',
      'CommandOrControl+5'
    ];

class TemplateDatabase {
  /**
   * Initialize a new TemplateDatabase instance.
   * @param {string} dbPath
   */
  constructor(dbPath) {
    this.dbPath = dbPath;
    this.mutationListener = null;
    this.mutationEventsSuppressed = 0;
    this.syncActive = false;
    this.db = new Database(dbPath);
    this.db.function('is_sync_active', () => (this.syncActive ? 1 : 0));
    this.initializeDatabase();
  }

  initializeDatabase() {
    const createTableSQL = `
      CREATE TABLE IF NOT EXISTS templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sync_id TEXT,
        name TEXT NOT NULL,
        prompt TEXT NOT NULL,
        template_hotkey TEXT DEFAULT NULL,
        allow_pre_send_input INTEGER NOT NULL DEFAULT 0,
        allow_screenshot_input INTEGER NOT NULL DEFAULT 0,
        allow_image_input INTEGER NOT NULL DEFAULT 0,
        allow_pdf_input INTEGER NOT NULL DEFAULT 0,
        enable_web_search INTEGER NOT NULL DEFAULT 0,
        enable_web_fetch INTEGER NOT NULL DEFAULT 0,
        reasoning_effort TEXT DEFAULT NULL,
        deleted_at DATETIME DEFAULT NULL,
        last_modified_by TEXT DEFAULT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `;
    
    this.db.exec(createTableSQL);
    
    // Migration: Remove deprecated columns (auto_replace, chatbot) if they exist
    const checkColumnSQL = `SELECT sql FROM sqlite_master WHERE type='table' AND name='templates'`;
    const tableInfo = this.db.prepare(checkColumnSQL).get();
    const needsMigration = tableInfo && (tableInfo.sql.includes('auto_replace') || tableInfo.sql.includes('chatbot'));
    if (needsMigration) {
      console.log('[Database] Migrating: Removing deprecated columns from templates...');
      this.db.exec(`
        BEGIN TRANSACTION;
        CREATE TABLE templates_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          sync_id TEXT,
          name TEXT NOT NULL,
          prompt TEXT NOT NULL,
          template_hotkey TEXT DEFAULT NULL,
          allow_pre_send_input INTEGER NOT NULL DEFAULT 0,
          allow_screenshot_input INTEGER NOT NULL DEFAULT 0,
          allow_image_input INTEGER NOT NULL DEFAULT 0,
          allow_pdf_input INTEGER NOT NULL DEFAULT 0,
          enable_web_search INTEGER NOT NULL DEFAULT 0,
          enable_web_fetch INTEGER NOT NULL DEFAULT 0,
          reasoning_effort TEXT DEFAULT NULL,
          deleted_at DATETIME DEFAULT NULL,
          last_modified_by TEXT DEFAULT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO templates_new (id, sync_id, name, prompt, created_at, updated_at)
        SELECT id, NULL, name, prompt, created_at, updated_at FROM templates;
        DROP TABLE templates;
        ALTER TABLE templates_new RENAME TO templates;
        COMMIT;
      `);
      console.log('[Database] Migration completed: templates table updated');
    }

    this.ensureTemplateFeatureColumns();
    this.ensureTemplateSyncColumns();
    this.ensureTemplateReasoningEffortIsNullable();
    this.backfillPreSendInputFromLegacyFlags();
    this.backfillTemplateSyncIds();

    const createSettingsTableSQL = `
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `;
    
    this.db.exec(createSettingsTableSQL);

    this.db.exec('DROP TRIGGER IF EXISTS update_settings_timestamp');
    const settingsTriggerSQL = `
      CREATE TRIGGER update_settings_timestamp 
      AFTER UPDATE ON settings
      WHEN NEW.updated_at = OLD.updated_at AND is_sync_active() = 0
      BEGIN
        UPDATE settings SET updated_at = ${SQLITE_ISO_UTC_NOW} WHERE key = NEW.key;
      END
    `;
    
    this.db.exec(settingsTriggerSQL);

    const hotkeySetting = this.getSetting('global_hotkey');
    if (!hotkeySetting) {
      this.setSetting('global_hotkey', 'CommandOrControl+Space');
    }

    const launchAtLoginSetting = this.getSetting('launch_at_login');
    if (!launchAtLoginSetting) {
      this.setSetting('launch_at_login', 'true');
    }

    this.db.exec('DROP TRIGGER IF EXISTS update_templates_timestamp');
    const triggerSQL = `
      CREATE TRIGGER update_templates_timestamp 
      AFTER UPDATE ON templates
      WHEN NEW.updated_at = OLD.updated_at AND is_sync_active() = 0
      BEGIN
        UPDATE templates SET updated_at = ${SQLITE_ISO_UTC_NOW} WHERE id = NEW.id;
      END
    `;
    
    this.db.exec(triggerSQL);

    this.seedTemplatesFromBundledCatalogOnFirstLaunch();
    this.assignDefaultTemplateHotkeysOnStartup();

    const createInteractionsSQL = `
      CREATE TABLE IF NOT EXISTS interactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id TEXT,
        turn_index INTEGER NOT NULL DEFAULT 1,
        template_id INTEGER,
        template_name TEXT,
        title TEXT DEFAULT NULL,
        model TEXT NOT NULL,
        prompt_text TEXT NOT NULL,
        input_text TEXT,
        response_text TEXT,
        attachments_json TEXT DEFAULT NULL,
        usage_json TEXT DEFAULT NULL,
        tool_activity_json TEXT DEFAULT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        error TEXT,
        deleted_at DATETIME DEFAULT NULL,
        last_modified_by TEXT DEFAULT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `;

    this.db.exec(createInteractionsSQL);
    this.ensureInteractionConversationColumns();
    this.ensureInteractionSyncColumns();
    this.ensureInteractionTitleColumn();
    this.ensureInteractionAttachmentsColumn();
    this.ensureInteractionUsageColumn();
    this.ensureInteractionToolActivityColumn();
    this.backfillLegacyInteractionConversations();
    this.backfillLegacyInteractionTitles();
    this.ensureInteractionConversationIndex();
    this.ensureInteractionSearchSupport();

    this.db.exec('DROP TRIGGER IF EXISTS update_interactions_timestamp');
    const interactionsTriggerSQL = `
      CREATE TRIGGER update_interactions_timestamp
      AFTER UPDATE OF
        conversation_id,
        turn_index,
        template_name,
        title,
        model,
        prompt_text,
        input_text,
        response_text,
        usage_json,
        tool_activity_json,
        status,
        error,
        deleted_at,
        last_modified_by
      ON interactions
      WHEN NEW.updated_at = OLD.updated_at AND is_sync_active() = 0
      BEGIN
        UPDATE interactions SET updated_at = ${SQLITE_ISO_UTC_NOW} WHERE id = NEW.id;
      END
    `;

    this.db.exec(interactionsTriggerSQL);

    this.deduplicateTemplatesOnStartup();
    this.backfillInteractionTemplateIds();
  }

  getAllTemplates() {
    const stmt = this.db.prepare('SELECT * FROM templates WHERE deleted_at IS NULL ORDER BY datetime(created_at) ASC, id ASC');
    return stmt.all().map((row) => this.normalizeTemplateRow(row));
  }

  getTemplate(id, options = {}) {
    const includeDeleted = options?.includeDeleted === true;
    const stmt = this.db.prepare(`
      SELECT *
      FROM templates
      WHERE id = ?
        ${includeDeleted ? '' : 'AND deleted_at IS NULL'}
    `);
    return this.normalizeTemplateRow(stmt.get(id));
  }

  getTemplateByName(name, options = {}) {
    const normalizedName = this.normalizeTemplateName(name);
    if (!normalizedName) return null;
    const includeDeleted = options?.includeDeleted === true;
    const stmt = this.db.prepare(`
      SELECT *
      FROM templates
      WHERE lower(trim(name)) = lower(trim(?))
        ${includeDeleted ? '' : 'AND deleted_at IS NULL'}
      ORDER BY id ASC
      LIMIT 1
    `);
    return this.normalizeTemplateRow(stmt.get(normalizedName));
  }

  addTemplate(template) {
    this.assertTemplateNameAvailable(template?.name);
    const timestamp = this.getCurrentTimestampIso();
    const stmt = this.db.prepare(`
      INSERT INTO templates (
        sync_id,
        name,
        prompt,
        template_hotkey,
        allow_pre_send_input,
        allow_screenshot_input,
        allow_image_input,
        allow_pdf_input,
        enable_web_search,
        enable_web_fetch,
        reasoning_effort,
        deleted_at,
        last_modified_by,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    
    const normalized = this.normalizeTemplateInput(template);
    if (!normalized.template_hotkey) {
      normalized.template_hotkey = this.getFirstAvailableDefaultTemplateHotkey();
    }
    const normalizedName = this.normalizeTemplateName(template?.name);
    const syncClientId = this.getSyncClientId();
    const info = stmt.run(
      normalized.sync_id || randomUUID(),
      normalizedName,
      template.prompt,
      normalized.template_hotkey,
      normalized.allow_pre_send_input,
      normalized.allow_screenshot_input,
      normalized.allow_image_input,
      normalized.allow_pdf_input,
      normalized.enable_web_search,
      normalized.enable_web_fetch,
      normalized.reasoning_effort,
      null,
      normalized.last_modified_by || syncClientId,
      timestamp,
      timestamp
    );
    const created = this.getTemplate(info.lastInsertRowid, { includeDeleted: true });
    this.emitMutationEvent('template', 'upsert', created);
    return created;
  }

  /**
   * Check if template row represents the built-in Chat action.
   * @param {object|number} templateOrId
   * @returns {boolean}
   */
  isChatTemplate(templateOrId) {
    const row = typeof templateOrId === 'object' && templateOrId !== null
      ? templateOrId
      : this.getTemplate(templateOrId, { includeDeleted: true });
    if (!row) return false;
    const nameMatch = String(row.name || '').trim().toLowerCase() === 'chat';
    const syncIdMatch = String(row.sync_id || '').trim().toLowerCase() === 'chat-basic';
    return nameMatch || syncIdMatch;
  }

  updateTemplate(id, template) {
    const existing = this.getTemplate(id, { includeDeleted: true });
    let nameToSave = template?.name;
    if (existing && this.isChatTemplate(existing)) {
      nameToSave = 'Chat';
    }
    this.assertTemplateNameAvailable(nameToSave, id);
    const nextUpdatedAt = this.normalizeOptionalTimestamp(template?.updated_at ?? template?.updatedAt) || this.getCurrentTimestampIso();
    const stmt = this.db.prepare(`
      UPDATE templates 
      SET name = ?, prompt = ?, template_hotkey = ?, allow_pre_send_input = ?, allow_screenshot_input = ?, allow_image_input = ?, allow_pdf_input = ?, enable_web_search = ?, enable_web_fetch = ?, reasoning_effort = ?, deleted_at = ?, last_modified_by = ?, updated_at = ?
      WHERE id = ?
    `);
    
    const normalized = this.normalizeTemplateInput(template);
    const normalizedName = this.normalizeTemplateName(nameToSave);
    stmt.run(
      normalizedName,
      template.prompt,
      normalized.template_hotkey,
      normalized.allow_pre_send_input,
      normalized.allow_screenshot_input,
      normalized.allow_image_input,
      normalized.allow_pdf_input,
      normalized.enable_web_search,
      normalized.enable_web_fetch,
      normalized.reasoning_effort,
      normalized.deleted_at ?? null,
      normalized.last_modified_by ?? this.getSyncClientId(),
      nextUpdatedAt,
      id
    );
    const updated = this.getTemplate(id, { includeDeleted: true });
    this.emitMutationEvent('template', 'upsert', updated);
    return updated;
  }

  deleteTemplate(id) {
    if (this.isChatTemplate(id)) {
      throw new Error('The Chat action is built-in and cannot be deleted.');
    }
    if (this.isSyncEnabled()) {
      return this.markTemplateDeleted(id, this.getSyncClientId(), this.getCurrentTimestampIso());
    }
    const stmt = this.db.prepare('DELETE FROM templates WHERE id = ?');
    const info = stmt.run(id);
    if (info.changes > 0) {
      this.emitMutationEvent('template', 'delete', { id: Number(id) });
      return true;
    }
    return false;
  }

  close() {
    this.db.close();
  }

  // Settings management
  getSetting(key) {
    const stmt = this.db.prepare('SELECT value FROM settings WHERE key = ?');
    const result = stmt.get(key);
    return result ? result.value : null;
  }

  setSetting(key, value) {
    const stmt = this.db.prepare(`
      INSERT INTO settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);
    stmt.run(key, value);
    return { key, value };
  }

  getAllSettings() {
    const stmt = this.db.prepare('SELECT * FROM settings');
    return stmt.all();
  }

  /**
   * Resolve existing title for a conversation.
   * @param {string} conversationId
   * @returns {string|null}
   */
  getConversationTitle(conversationId) {
    if (!conversationId || typeof conversationId !== 'string') return null;
    const stmt = this.db.prepare(`
      SELECT title, template_name
      FROM interactions
      WHERE conversation_id = ?
        AND deleted_at IS NULL
        AND title IS NOT NULL
        AND TRIM(title) != ''
      ORDER BY turn_index ASC, id ASC
      LIMIT 1
    `);
    const row = stmt.get(conversationId);
    if (row?.title && String(row.title).trim().length > 0) {
      return String(row.title).trim();
    }
    return null;
  }

  addInteraction(interaction) {
    const timestamp = this.getCurrentTimestampIso();
    const turnIndex = Number.isInteger(interaction.turn_index) && interaction.turn_index > 0 ? interaction.turn_index : 1;
    const templateName = interaction.template_name ?? null;
    let title = interaction.title ?? null;
    if (interaction.conversation_id && turnIndex > 1 && (!title || !title.trim())) {
      const existingTitle = this.getConversationTitle(interaction.conversation_id);
      if (existingTitle && existingTitle.length > 0) {
        title = existingTitle;
      }
    }

    const stmt = this.db.prepare(`
      INSERT INTO interactions (
        conversation_id,
        turn_index,
        template_id,
        template_name,
        title,
        model,
        prompt_text,
        input_text,
        response_text,
        attachments_json,
        usage_json,
        tool_activity_json,
        status,
        error,
        deleted_at,
        last_modified_by,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const info = stmt.run(
      interaction.conversation_id ?? null,
      turnIndex,
      interaction.template_id ?? this.resolveTemplateIdForSync(templateName) ?? null,
      templateName,
      title,
      interaction.model,
      interaction.prompt_text,
      interaction.input_text ?? null,
      interaction.response_text ?? null,
      interaction.attachments_json ?? null,
      interaction.usage_json ?? null,
      interaction.tool_activity_json ?? null,
      interaction.status || 'pending',
      interaction.error ?? null,
      interaction.deleted_at ?? null,
      interaction.last_modified_by ?? this.getSyncClientId(),
      this.normalizeOptionalTimestamp(interaction.created_at) || timestamp,
      this.normalizeOptionalTimestamp(interaction.updated_at) || timestamp
    );

    const created = this.getInteraction(info.lastInsertRowid, { includeDeleted: true });
    this.emitMutationEvent('interaction', 'upsert', created);
    return created;
  }

  /**
   * Update one existing interaction row by ID.
   * @param {number} id
   * @param {object} updates
   * @returns {object}
   */
  updateInteraction(id, updates) {
    const fields = [];
    const values = [];
    const nextUpdates = {
      ...updates,
      updated_at: this.normalizeOptionalTimestamp(updates?.updated_at) || this.getCurrentTimestampIso()
    };

    if (!('last_modified_by' in updates) && !this.syncActive) {
      nextUpdates.last_modified_by = this.getSyncClientId();
    }

    const allowed = {
      template_id: 'template_id',
      template_name: 'template_name',
      title: 'title',
      conversation_id: 'conversation_id',
      turn_index: 'turn_index',
      model: 'model',
      prompt_text: 'prompt_text',
      input_text: 'input_text',
      response_text: 'response_text',
      attachments_json: 'attachments_json',
      usage_json: 'usage_json',
      tool_activity_json: 'tool_activity_json',
      status: 'status',
      error: 'error',
      deleted_at: 'deleted_at',
      last_modified_by: 'last_modified_by',
      updated_at: 'updated_at'
    };

    Object.keys(allowed).forEach((key) => {
      if (key in nextUpdates) {
        fields.push(`${allowed[key]} = ?`);
        values.push(nextUpdates[key]);
      }
    });

    if (fields.length === 0) return this.getInteraction(id);

    const stmt = this.db.prepare(`UPDATE interactions SET ${fields.join(', ')} WHERE id = ?`);
    stmt.run(...values, id);
    const updated = this.getInteraction(id, { includeDeleted: true });
    this.emitMutationEvent('interaction', 'upsert', updated);
    return updated;
  }

  /**
   * Update the title for all active turns in a conversation.
   * @param {string} conversationId
   * @param {string} title
   * @returns {Array<object>}
   */
  updateConversationTitle(conversationId, title) {
    if (!conversationId || typeof title !== 'string' || !title.trim()) return [];
    const cleanTitle = title.trim();
    const interactions = this.getInteractionsByConversationId(conversationId);
    return interactions.map((item) => this.updateInteraction(item.id, { title: cleanTitle }));
  }

  /**
   * Fetch all distinct non-empty conversation titles from active interactions.
   * @returns {string[]}
   */
  getAllActiveConversationTitles() {
    const stmt = this.db.prepare(`
      SELECT DISTINCT TRIM(title) AS title
      FROM interactions
      WHERE deleted_at IS NULL
        AND title IS NOT NULL
        AND TRIM(title) != ''
    `);
    return stmt
      .all()
      .map((row) => String(row.title || '').trim())
      .filter((title) => title.length > 0);
  }

  /**
   * Derive a unique branch title without stacking "(Branch)" suffixes.
   * @param {string} baseTitle
   * @param {string[]} existingTitles
   * @returns {string}
   */
  deriveForkConversationTitle(baseTitle, existingTitles = []) {
    const normalizedBase = typeof baseTitle === 'string' && baseTitle.trim()
      ? baseTitle.trim()
      : 'Untitled Chat';
    const rootTitle = normalizedBase.replace(/\s*\(Branch(?:\s+\d+)?\)$/i, '').trim() || 'Untitled Chat';
    const taken = new Set(
      (Array.isArray(existingTitles) ? existingTitles : [])
        .map((title) => String(title || '').trim().toLowerCase())
        .filter((title) => title.length > 0)
    );

    const firstCandidate = `${rootTitle} (Branch)`;
    if (!taken.has(firstCandidate.toLowerCase())) {
      return firstCandidate;
    }

    let suffix = 2;
    while (suffix < 10000) {
      const candidate = `${rootTitle} (Branch ${suffix})`;
      if (!taken.has(candidate.toLowerCase())) {
        return candidate;
      }
      suffix += 1;
    }

    return `${rootTitle} (Branch ${Date.now()})`;
  }

  /**
   * Look up one active interaction row by conversation ID and turn index.
   * @param {string} conversationId
   * @param {number} turnIndex
   * @returns {object|null}
   */
  getInteractionByConversationTurn(conversationId, turnIndex) {
    if (!conversationId || typeof conversationId !== 'string') return null;
    const numericTurn = Number(turnIndex);
    if (!Number.isInteger(numericTurn) || numericTurn < 1) return null;
    const stmt = this.db.prepare(`
      SELECT *
      FROM interactions
      WHERE conversation_id = ?
        AND turn_index = ?
        AND deleted_at IS NULL
      ORDER BY id DESC
      LIMIT 1
    `);
    const row = stmt.get(conversationId, numericTurn);
    return row ? this.normalizeInteractionRow(row) : null;
  }

  /**
   * Update an existing interaction turn in place for regeneration while keeping FTS5 and sync consistent.
   * @param {string} conversationId
   * @param {number} turnIndex
   * @param {object} updates
   * @returns {object|null}
   */
  regenerateInteractionTurn(conversationId, turnIndex, updates = {}) {
    const existing = this.getInteractionByConversationTurn(conversationId, turnIndex);
    if (!existing) return null;

    const allowedKeys = ['model', 'prompt_text', 'input_text', 'response_text', 'usage_json', 'tool_activity_json', 'status', 'error'];
    const payload = {};
    for (const key of allowedKeys) {
      if (key in updates) {
        payload[key] = updates[key];
      }
    }
    return this.updateInteraction(existing.id, payload);
  }

  /**
   * Duplicate turns 1..upToTurnIndex from an existing conversation into a new branched conversation.
   * @param {string} sourceConversationId
   * @param {number} upToTurnIndex
   * @param {object} [options]
   * @returns {{ conversationId: string, title: string, interactions: Array<object> } | null}
   */
  forkConversation(sourceConversationId, upToTurnIndex, options = {}) {
    if (!sourceConversationId || typeof sourceConversationId !== 'string') return null;
    const maxTurn = Number(upToTurnIndex);
    if (!Number.isInteger(maxTurn) || maxTurn < 1) return null;

    const sourceTurns = this.getInteractionsByConversationId(sourceConversationId);
    const turnsToCopy = sourceTurns.filter((turn) => Number(turn.turn_index || 1) <= maxTurn);
    if (turnsToCopy.length === 0) return null;

    const newConversationId = typeof options.newConversationId === 'string' && options.newConversationId.trim()
      ? options.newConversationId.trim()
      : randomUUID();
    const baseTitle = this.getConversationTitle(sourceConversationId)
      || turnsToCopy[turnsToCopy.length - 1]?.template_name
      || 'Untitled Chat';
    const branchTitle = this.deriveForkConversationTitle(baseTitle, this.getAllActiveConversationTitles());
    const mapAttachmentsJson = typeof options.mapAttachmentsJson === 'function'
      ? options.mapAttachmentsJson
      : null;

    const createdTurns = turnsToCopy.map((turn, index) => {
      const nextAttachmentsJson = mapAttachmentsJson
        ? mapAttachmentsJson(turn.attachments_json ?? null, newConversationId)
        : (turn.attachments_json ?? null);

      return this.addInteraction({
        conversation_id: newConversationId,
        turn_index: index + 1,
        template_id: turn.template_id ?? null,
        template_name: turn.template_name ?? null,
        title: branchTitle,
        model: turn.model,
        prompt_text: turn.prompt_text,
        input_text: turn.input_text ?? null,
        response_text: turn.response_text ?? null,
        attachments_json: nextAttachmentsJson,
        usage_json: null,
        tool_activity_json: turn.tool_activity_json ?? null,
        status: turn.status || 'completed',
        error: turn.error ?? null
      });
    });

    return {
      conversationId: newConversationId,
      title: branchTitle,
      interactions: createdTurns
    };
  }

  getInteraction(id, options = {}) {
    const includeDeleted = options?.includeDeleted === true;
    const stmt = this.db.prepare(`
      SELECT *
      FROM interactions
      WHERE id = ?
        ${includeDeleted ? '' : 'AND deleted_at IS NULL'}
    `);
    return this.normalizeInteractionRow(stmt.get(id));
  }

  getInteractions(limit = 50) {
    const stmt = this.db.prepare('SELECT * FROM interactions WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT ?');
    return stmt.all(limit).map((row) => this.normalizeInteractionRow(row));
  }

  /**
   * Query template rows for export payload generation.
   * @returns {Array<object>}
   */
  getTemplatesForExport() {
    const stmt = this.db.prepare(`
      SELECT
        id,
        sync_id,
        name,
        prompt,
        template_hotkey,
        allow_pre_send_input,
        allow_screenshot_input,
        allow_image_input,
        allow_pdf_input,
        enable_web_search,
        enable_web_fetch,
        reasoning_effort,
        deleted_at,
        last_modified_by,
        created_at,
        updated_at
      FROM templates
      WHERE deleted_at IS NULL
      ORDER BY datetime(created_at) ASC, id ASC
    `);
    return stmt.all().map((row) => this.normalizeTemplateRow(row));
  }

  /**
   * Query interaction rows for export payload generation.
   * @returns {Array<object>}
   */
  getInteractionsForExport() {
    const stmt = this.db.prepare(`
      SELECT
        id,
        conversation_id,
        turn_index,
        template_id,
        template_name,
        title,
        model,
        prompt_text,
        input_text,
        response_text,
        usage_json,
        tool_activity_json,
        status,
        error,
        deleted_at,
        last_modified_by,
        created_at,
        updated_at
      FROM interactions
      WHERE deleted_at IS NULL
      ORDER BY datetime(created_at) ASC, id ASC
    `);
    return stmt.all();
  }

  /**
   * Query template identity rows used for import dedupe checks.
   * @returns {Array<{name: string, prompt: string}>}
   */
  getTemplateIdentityRowsForImport() {
    const stmt = this.db.prepare(`
      SELECT name, prompt
      FROM templates
      WHERE deleted_at IS NULL
    `);
    return stmt.all();
  }

  /**
   * Query existing interaction rows used for import duplicate/collision checks.
   * @returns {Array<object>}
   */
  getInteractionRowsForImportIndex() {
    const stmt = this.db.prepare(`
      SELECT
        conversation_id,
        turn_index,
        template_id,
        template_name,
        model,
        prompt_text,
        input_text,
        response_text,
        status,
        error
      FROM interactions
      WHERE conversation_id IS NOT NULL AND TRIM(conversation_id) != ''
        AND deleted_at IS NULL
    `);
    return stmt.all();
  }

  /**
   * Insert one normalized imported template row.
   * @param {object} template
   * @returns {void}
   */
  insertImportedTemplate(template) {
    const stmt = this.db.prepare(`
      INSERT INTO templates (
        sync_id,
        name,
        prompt,
        template_hotkey,
        allow_pre_send_input,
        allow_screenshot_input,
        allow_image_input,
        allow_pdf_input,
        enable_web_search,
        enable_web_fetch,
        reasoning_effort,
        deleted_at,
        last_modified_by,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      template.sync_id || randomUUID(),
      template.name,
      template.prompt,
      template.template_hotkey,
      template.allow_pre_send_input,
      template.allow_screenshot_input,
      template.allow_image_input,
      template.allow_pdf_input,
      template.enable_web_search,
      template.enable_web_fetch,
      template.reasoning_effort,
      template.deleted_at ?? null,
      template.last_modified_by ?? null,
      template.created_at,
      template.updated_at
    );
  }

  /**
   * Insert one normalized imported interaction row.
   * @param {object} interaction
   * @returns {void}
   */
  insertImportedInteraction(interaction) {
    const stmt = this.db.prepare(`
      INSERT INTO interactions (
        conversation_id,
        turn_index,
        template_id,
        template_name,
        model,
        prompt_text,
        input_text,
        response_text,
        usage_json,
        tool_activity_json,
        status,
        error,
        deleted_at,
        last_modified_by,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      interaction.conversation_id,
      interaction.turn_index,
      interaction.template_id,
      interaction.template_name,
      interaction.model,
      interaction.prompt_text,
      interaction.input_text,
      interaction.response_text,
      interaction.usage_json ?? null,
      interaction.tool_activity_json ?? null,
      interaction.status,
      interaction.error,
      interaction.deleted_at ?? null,
      interaction.last_modified_by ?? null,
      interaction.created_at,
      interaction.updated_at
    );
  }

  /**
   * Run one callback inside a single SQLite transaction.
   * @param {Function} handler
   * @param {...any} args
   * @returns {any}
   */
  executeTransaction(handler, ...args) {
    const txn = this.db.transaction(handler);
    return txn(...args);
  }

  /**
   * Search interactions with SQLite FTS5 ranking and optional filters.
   * @param {{query: string, limit: number, filters: object}} params
   * @returns {Array<object>}
   */
  searchInteractionsFts(params) {
    const values = [params.query];
    const filtersSql = this.buildInteractionFilterSql(params?.filters || {}, values, 'i');
    const limitValue = Number.isFinite(Number(params?.limit)) ? Number(params.limit) : 200;
    values.push(limitValue);
    const stmt = this.db.prepare(`
      SELECT i.*, bm25(interactions_fts) as fts_rank
      FROM interactions_fts
      INNER JOIN interactions i ON i.id = interactions_fts.rowid
      WHERE interactions_fts MATCH ?
        AND i.deleted_at IS NULL
      ${filtersSql}
      ORDER BY fts_rank ASC, datetime(i.created_at) DESC, i.id DESC
      LIMIT ?
    `);
    return stmt.all(...values);
  }

  /**
   * Return recent interactions used for fuzzy fallback scoring.
   * @param {{limit: number, filters: object}} params
   * @returns {Array<object>}
   */
  getRecentInteractionCandidatesForSearch(params) {
    const values = [];
    const filtersSql = this.buildInteractionFilterSql(params?.filters || {}, values);
    const limitValue = Number.isFinite(Number(params?.limit)) ? Number(params.limit) : 200;
    values.push(limitValue);
    const stmt = this.db.prepare(`
      SELECT *
      FROM interactions
      WHERE deleted_at IS NULL
      ${filtersSql}
      ORDER BY datetime(created_at) DESC, id DESC
      LIMIT ?
    `);
    return stmt.all(...values);
  }

  /**
   * Build the shared CTE classifying each active conversation as regular or untitled one-off.
   * @returns {string}
   */
  buildConversationClassificationCte() {
    return `
      WITH latest_turns AS (
        SELECT
          i.*,
          COALESCE(
            NULLIF(TRIM(i.title), ''),
            (
              SELECT TRIM(t_title.title)
              FROM interactions t_title
              WHERE t_title.conversation_id = i.conversation_id
                AND t_title.deleted_at IS NULL
                AND t_title.title IS NOT NULL
                AND TRIM(t_title.title) != ''
              ORDER BY t_title.turn_index ASC, t_title.id ASC
              LIMIT 1
            )
          ) AS resolved_title,
          COALESCE(i.updated_at, i.created_at) AS latest_time,
          live_t.id AS live_template_id,
          live_t.name AS live_template_name,
          live_t.sync_id AS live_template_sync_id
        FROM interactions i
        INNER JOIN (
          SELECT conversation_id, MAX(id) AS max_id
          FROM interactions
          WHERE deleted_at IS NULL
          GROUP BY conversation_id
        ) latest ON i.id = latest.max_id
        LEFT JOIN templates live_t
          ON live_t.deleted_at IS NULL
          AND live_t.id = COALESCE(
            i.template_id,
            (
              SELECT t2.id
              FROM templates t2
              WHERE t2.deleted_at IS NULL
                AND i.template_name IS NOT NULL
                AND LOWER(TRIM(t2.name)) = LOWER(TRIM(i.template_name))
              ORDER BY t2.id ASC
              LIMIT 1
            )
          )
      ),
      classified_conversations AS (
        SELECT
          conversation_id AS id,
          conversation_id,
          template_id,
          template_name,
          resolved_title AS title,
          model,
          latest_time,
          created_at,
          latest_time AS updated_at,
          SUBSTR(
            COALESCE(
              NULLIF(TRIM(input_text), ''),
              NULLIF(TRIM(response_text), ''),
              NULLIF(TRIM(prompt_text), '')
            ),
            1,
            240
          ) AS preview_text,
          CASE
            WHEN resolved_title IS NULL
              AND LOWER(TRIM(COALESCE(live_template_name, template_name, ''))) != 'chat'
              AND LOWER(TRIM(COALESCE(live_template_sync_id, ''))) != 'chat-basic'
            THEN 1
            ELSE 0
          END AS is_one_off,
          CASE
            WHEN live_template_id IS NOT NULL THEN 'action:' || live_template_id
            WHEN template_id IS NULL AND LOWER(TRIM(COALESCE(template_name, ''))) = 'inline action' THEN 'inline-action'
            ELSE 'deleted-actions'
          END AS folder_key,
          CASE
            WHEN live_template_id IS NOT NULL THEN live_template_id
            ELSE NULL
          END AS folder_template_id,
          CASE
            WHEN live_template_id IS NOT NULL THEN live_template_name
            WHEN template_id IS NULL AND LOWER(TRIM(COALESCE(template_name, ''))) = 'inline action' THEN 'Inline Action'
            ELSE 'Deleted Actions'
          END AS folder_name,
          CASE
            WHEN live_template_id IS NOT NULL THEN 0
            WHEN template_id IS NULL AND LOWER(TRIM(COALESCE(template_name, ''))) = 'inline action' THEN 0
            ELSE 1
          END AS is_deleted_group
        FROM latest_turns
      )
    `;
  }

  /**
   * Normalize one conversation metadata row with consistent IDs and ISO timestamps.
   * @param {object} row
   * @returns {object|null}
   */
  normalizeConversationMetadataRow(row) {
    if (!row) return row;
    const conversationId = typeof row.conversation_id === 'string' && row.conversation_id.trim()
      ? row.conversation_id.trim()
      : (typeof row.id === 'string' ? row.id.trim() : '');
    const normalizedCreatedAt = this.normalizeOptionalTimestamp(row.created_at);
    const normalizedUpdatedAt = this.normalizeOptionalTimestamp(row.updated_at ?? row.latest_time);
    const normalizedLatestTime = this.normalizeOptionalTimestamp(row.latest_time ?? row.updated_at ?? row.created_at);
    return {
      ...row,
      id: conversationId,
      conversation_id: conversationId,
      created_at: normalizedCreatedAt,
      updated_at: normalizedUpdatedAt,
      latest_time: normalizedLatestTime
    };
  }

  /**
   * Return lightweight metadata for unique conversations.
   * @param {number} limit
   * @param {number} offset
   * @returns {Array<object>}
   */
  getConversationsMetadata(limit = 50, offset = 0) {
    const stmt = this.db.prepare(`
      ${this.buildConversationClassificationCte()}
      SELECT
        id,
        conversation_id,
        template_id,
        template_name,
        title,
        model,
        latest_time,
        created_at,
        updated_at,
        preview_text
      FROM classified_conversations
      ORDER BY latest_time DESC
      LIMIT ? OFFSET ?
    `);
    return stmt.all(limit, offset).map((row) => this.normalizeConversationMetadataRow(row));
  }

  /**
   * Return the total count of unique, non-deleted conversations.
   * @returns {number}
   */
  getConversationsCount() {
    const stmt = this.db.prepare(`
      SELECT COUNT(DISTINCT conversation_id) AS count
      FROM interactions
      WHERE deleted_at IS NULL
    `);
    const row = stmt.get();
    return Number(row?.count || 0);
  }

  /**
   * Return lightweight metadata for regular (titled or built-in Chat) conversations.
   * @param {number} limit
   * @param {number} offset
   * @returns {Array<object>}
   */
  getRegularConversationsMetadata(limit = 50, offset = 0) {
    const stmt = this.db.prepare(`
      ${this.buildConversationClassificationCte()}
      SELECT
        id,
        conversation_id,
        template_id,
        template_name,
        title,
        model,
        latest_time,
        created_at,
        updated_at,
        preview_text
      FROM classified_conversations
      WHERE is_one_off = 0
      ORDER BY latest_time DESC
      LIMIT ? OFFSET ?
    `);
    return stmt.all(limit, offset).map((row) => this.normalizeConversationMetadataRow(row));
  }

  /**
   * Return the total count of regular (titled or built-in Chat) conversations.
   * @returns {number}
   */
  getRegularConversationsCount() {
    const stmt = this.db.prepare(`
      ${this.buildConversationClassificationCte()}
      SELECT COUNT(*) AS count
      FROM classified_conversations
      WHERE is_one_off = 0
    `);
    const row = stmt.get();
    return Number(row?.count || 0);
  }

  /**
   * Return grouped folder summaries for untitled one-off action conversations.
   * @returns {Array<{folderKey: string, templateId: number|null, name: string, isDeletedGroup: boolean, count: number, latestTime: string}>}
   */
  getOneOffActionFolders() {
    const stmt = this.db.prepare(`
      ${this.buildConversationClassificationCte()}
      SELECT
        folder_key,
        folder_template_id,
        folder_name,
        is_deleted_group,
        COUNT(*) AS count,
        MAX(latest_time) AS latest_time
      FROM classified_conversations
      WHERE is_one_off = 1
      GROUP BY folder_key, folder_template_id, folder_name, is_deleted_group
      ORDER BY is_deleted_group ASC, MAX(latest_time) DESC, LOWER(folder_name) ASC
    `);
    return stmt.all().map((row) => ({
      folderKey: String(row.folder_key || ''),
      templateId: row.folder_template_id === null || row.folder_template_id === undefined
        ? null
        : Number(row.folder_template_id),
      name: String(row.folder_name || ''),
      isDeletedGroup: Boolean(row.is_deleted_group),
      count: Number(row.count || 0),
      latestTime: this.normalizeOptionalTimestamp(row.latest_time) || ''
    }));
  }

  /**
   * Return untitled one-off conversations belonging to one action folder.
   * @param {string} folderKey
   * @param {number} limit
   * @param {number} offset
   * @returns {Array<object>}
   */
  getOneOffFolderConversations(folderKey, limit = 50, offset = 0) {
    if (typeof folderKey !== 'string' || !folderKey.trim()) {
      return [];
    }
    const stmt = this.db.prepare(`
      ${this.buildConversationClassificationCte()}
      SELECT
        id,
        conversation_id,
        template_id,
        template_name,
        title,
        model,
        latest_time,
        created_at,
        updated_at,
        preview_text
      FROM classified_conversations
      WHERE is_one_off = 1
        AND folder_key = ?
      ORDER BY latest_time DESC
      LIMIT ? OFFSET ?
    `);
    return stmt.all(folderKey.trim(), limit, offset).map((row) => this.normalizeConversationMetadataRow(row));
  }

  /**
   * Return interactions for multiple conversation ids in deterministic order.
   * @param {Array<string>} conversationIds
   * @returns {Array<object>}
   */
  getInteractionsByConversationIds(conversationIds) {
    if (!Array.isArray(conversationIds) || conversationIds.length === 0) return [];
    const normalizedIds = [...new Set(
      conversationIds
        .map((value) => (typeof value === 'string' ? value.trim() : ''))
        .filter((value) => value.length > 0)
    )];
    if (normalizedIds.length === 0) return [];

    const placeholders = normalizedIds.map(() => '?').join(', ');
    const stmt = this.db.prepare(`
      SELECT *
      FROM interactions
      WHERE conversation_id IN (${placeholders})
        AND deleted_at IS NULL
      ORDER BY
        datetime(created_at) DESC,
        id DESC
    `);
    return stmt.all(...normalizedIds).map((row) => this.normalizeInteractionRow(row));
  }

  /**
   * Fetch raw interaction turns for one conversation from SQLite.
   * @param {string} conversationId
   * @returns {Array<object>}
   */
  fetchRawInteractionsByConversationId(conversationId) {
    const stmt = this.db.prepare(`
      SELECT *
      FROM interactions
      WHERE conversation_id = ?
        AND deleted_at IS NULL
      ORDER BY
        turn_index ASC,
        datetime(created_at) ASC,
        id ASC
    `);
    return stmt.all(conversationId).map((row) => this.normalizeInteractionRow(row));
  }

  /**
   * Determine if an action associated with a conversation turn is orphaned.
   * @param {number|null} templateId
   * @param {string|null} templateName
   * @returns {boolean}
   */
  isActionOrphaned(templateId, templateName) {
    const normName = String(templateName || '').trim().toLowerCase();
    if (normName === 'inline action' || normName === 'chat' || normName === 'resumed chat') {
      return false;
    }
    const numericId = Number(templateId);
    if (Number.isFinite(numericId) && numericId > 0) {
      const activeTemplate = this.getTemplate(numericId);
      if (activeTemplate) {
        return false;
      }
    }
    if (templateName) {
      const namedTemplate = this.getTemplateByName(templateName);
      if (namedTemplate) {
        return false;
      }
    }
    return true;
  }

  /**
   * Lazily convert orphaned conversation turns to the built-in Chat action.
   * @param {string} conversationId
   * @param {Array<object>} turns
   * @returns {Array<object>}
   */
  convertOrphanedConversationToChat(conversationId, turns) {
    if (!Array.isArray(turns) || turns.length === 0) {
      return turns;
    }
    if (turns.length === 1 && !String(turns[0]?.title || '').trim()) {
      return turns;
    }
    const latestTurn = turns[turns.length - 1];
    if (!this.isActionOrphaned(latestTurn?.template_id, latestTurn?.template_name)) {
      return turns;
    }
    const chatTemplate = this.getTemplateByName('Chat');
    if (!chatTemplate) {
      return turns;
    }
    turns.forEach((turn) => {
      const existingTitle = String(turn.title || '').trim();
      const preservedTitle = existingTitle.length > 0
        ? existingTitle
        : (String(turn.template_name || '').trim() || 'Chat');
      this.updateInteraction(turn.id, {
        template_id: chatTemplate.id,
        template_name: 'Chat',
        title: preservedTitle
      });
    });
    return this.fetchRawInteractionsByConversationId(conversationId);
  }

  /**
   * Return all turns for one conversation in deterministic order.
   * Converts orphaned turns to the built-in Chat action lazily if needed.
   * @param {string} conversationId
   * @returns {Array<object>}
   */
  getInteractionsByConversationId(conversationId) {
    if (!conversationId || typeof conversationId !== 'string') return [];
    const turns = this.fetchRawInteractionsByConversationId(conversationId);
    return this.convertOrphanedConversationToChat(conversationId, turns);
  }

  deleteInteraction(id) {
    if (this.isSyncEnabled()) {
      return this.markInteractionDeleted(id, this.getSyncClientId(), this.getCurrentTimestampIso());
    }
    const stmt = this.db.prepare('DELETE FROM interactions WHERE id = ?');
    const info = stmt.run(id);
    if (info.changes > 0) {
      this.emitMutationEvent('interaction', 'delete', { id: Number(id) });
      return true;
    }
    return false;
  }

  deleteInteractionsByConversationId(conversationId) {
    if (!conversationId || typeof conversationId !== 'string') return false;
    if (this.isSyncEnabled()) {
      return this.markConversationDeleted(conversationId, this.getSyncClientId(), this.getCurrentTimestampIso());
    }
    const stmt = this.db.prepare('DELETE FROM interactions WHERE conversation_id = ?');
    const info = stmt.run(conversationId);
    if (info.changes > 0) {
      this.emitMutationEvent('history', 'delete', { conversationId });
      return true;
    }
    return false;
  }

  /**
   * Return conversation ids whose latest turn timestamp falls within the requested range.
   * @param {{dateFrom: string|null, dateTo: string|null}} range
   * @returns {string[]}
   */
  getConversationIdsByLastActivityRange(range = {}) {
    const values = [];
    let whereSql = '';

    if (typeof range?.dateFrom === 'string' && range.dateFrom.trim()) {
      whereSql += ' AND datetime(created_at) >= datetime(?)';
      values.push(range.dateFrom.trim());
    }
    if (typeof range?.dateTo === 'string' && range.dateTo.trim()) {
      whereSql += ' AND datetime(created_at) <= datetime(?)';
      values.push(range.dateTo.trim());
    }

    const stmt = this.db.prepare(`
      SELECT conversation_id
      FROM (
        SELECT
          conversation_id,
          MAX(datetime(created_at)) as latest_created_at
        FROM interactions
        WHERE deleted_at IS NULL
        GROUP BY conversation_id
      )
      WHERE 1 = 1
      ${whereSql.replace(/created_at/g, 'latest_created_at')}
      ORDER BY datetime(latest_created_at) DESC
    `);

    return stmt.all(...values)
      .map((row) => (typeof row?.conversation_id === 'string' ? row.conversation_id.trim() : ''))
      .filter((value) => value.length > 0);
  }

  /**
   * Return interaction-row count for one conversation-id set.
   * @param {Array<string>} conversationIds
   * @returns {number}
   */
  getInteractionDeleteCountForConversationIds(conversationIds) {
    const normalizedIds = this.normalizeConversationIds(conversationIds);
    if (normalizedIds.length === 0) return 0;
    const placeholders = normalizedIds.map(() => '?').join(', ');
    const stmt = this.db.prepare(`
      SELECT COUNT(*) as count
      FROM interactions
      WHERE conversation_id IN (${placeholders})
        AND deleted_at IS NULL
    `);
    const row = stmt.get(...normalizedIds);
    return Number(row?.count || 0);
  }

  /**
   * Delete interactions by conversation-id set.
   * @param {Array<string>} conversationIds
   * @returns {number}
   */
  deleteInteractionsByConversationIds(conversationIds) {
    const normalizedIds = this.normalizeConversationIds(conversationIds);
    if (normalizedIds.length === 0) return 0;
    if (this.isSyncEnabled()) {
      const deletionResult = this.markConversationsDeleted(normalizedIds, this.getSyncClientId(), this.getCurrentTimestampIso());
      return Number(deletionResult?.deletedInteractionCount || 0);
    }
    const placeholders = normalizedIds.map(() => '?').join(', ');
    const stmt = this.db.prepare(`DELETE FROM interactions WHERE conversation_id IN (${placeholders})`);
    const info = stmt.run(...normalizedIds);
    if (info.changes > 0) {
      this.emitMutationEvent('history', 'delete', { conversationIds: normalizedIds });
    }
    return Number(info?.changes || 0);
  }

  /**
   * Delete conversation interactions in one transaction and return deletion counts.
   * @param {Array<string>} conversationIds
   * @returns {{deletedConversationCount: number, deletedInteractionCount: number}}
   */
  executeConversationBulkDelete(conversationIds) {
    const normalizedIds = this.normalizeConversationIds(conversationIds);
    if (normalizedIds.length === 0) {
      return { deletedConversationCount: 0, deletedInteractionCount: 0 };
    }

    const transaction = this.db.transaction((ids) => {
      const deleteCount = this.getInteractionDeleteCountForConversationIds(ids);
      const removedCount = this.deleteInteractionsByConversationIds(ids);
      return {
        deletedConversationCount: ids.length,
        deletedInteractionCount: removedCount > 0 ? removedCount : deleteCount
      };
    });

    return transaction(normalizedIds);
  }

  /**
   * Normalize and deduplicate conversation identifiers.
   * @param {Array<string>} conversationIds
   * @returns {Array<string>}
   */
  normalizeConversationIds(conversationIds) {
    if (!Array.isArray(conversationIds)) return [];
    return [...new Set(
      conversationIds
        .map((value) => (typeof value === 'string' ? value.trim() : ''))
        .filter((value) => value.length > 0)
    )];
  }

  /**
   * Build SQL predicate fragment for optional interaction filters.
   * @param {object} filters
   * @param {Array<any>} values
   * @param {string} alias
   * @returns {string}
   */
  buildInteractionFilterSql(filters, values, alias = '') {
    const prefix = alias ? `${alias}.` : '';
    let sql = '';
    if (typeof filters?.status === 'string' && filters.status.trim()) {
      sql += ` AND ${prefix}status = ?`;
      values.push(filters.status.trim());
    }
    if (typeof filters?.model === 'string' && filters.model.trim()) {
      sql += ` AND ${prefix}model = ?`;
      values.push(filters.model.trim());
    }
    if (typeof filters?.dateFrom === 'string' && filters.dateFrom.trim()) {
      sql += ` AND datetime(${prefix}created_at) >= datetime(?)`;
      values.push(filters.dateFrom.trim());
    }
    if (typeof filters?.dateTo === 'string' && filters.dateTo.trim()) {
      sql += ` AND datetime(${prefix}created_at) <= datetime(?)`;
      values.push(filters.dateTo.trim());
    }
    return sql;
  }

  ensureTemplateFeatureColumns() {
    const columns = this.db.prepare('PRAGMA table_info(templates)').all();
    const existing = new Set(columns.map((column) => column.name));
    const additions = [
      'template_hotkey',
      'allow_pre_send_input',
      'allow_screenshot_input',
      'allow_image_input',
      'allow_pdf_input',
      'enable_web_search',
      'enable_web_fetch',
      'reasoning_effort'
    ];

    additions.forEach((columnName) => {
      if (existing.has(columnName)) return;
      if (columnName === 'template_hotkey' || columnName === 'reasoning_effort') {
        this.db.exec(`ALTER TABLE templates ADD COLUMN ${columnName} TEXT DEFAULT NULL`);
      } else {
        this.db.exec(`ALTER TABLE templates ADD COLUMN ${columnName} INTEGER NOT NULL DEFAULT 0`);
      }
      console.log(`[Database] Migration completed: added templates.${columnName}`);
    });
  }

  /**
   * Rebuild the templates table when a legacy schema incorrectly marks reasoning_effort as NOT NULL.
   * @returns {void}
   */
  ensureTemplateReasoningEffortIsNullable() {
    const columns = this.db.prepare('PRAGMA table_info(templates)').all();
    const reasoningColumn = columns.find((column) => column.name === 'reasoning_effort');
    if (!reasoningColumn || Number(reasoningColumn.notnull) !== 1) return;

    this.db.exec(`
      BEGIN TRANSACTION;
      CREATE TABLE templates_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sync_id TEXT,
        name TEXT NOT NULL,
        prompt TEXT NOT NULL,
        template_hotkey TEXT DEFAULT NULL,
        allow_pre_send_input INTEGER NOT NULL DEFAULT 0,
        allow_screenshot_input INTEGER NOT NULL DEFAULT 0,
        allow_image_input INTEGER NOT NULL DEFAULT 0,
        allow_pdf_input INTEGER NOT NULL DEFAULT 0,
        enable_web_search INTEGER NOT NULL DEFAULT 0,
        enable_web_fetch INTEGER NOT NULL DEFAULT 0,
        reasoning_effort TEXT DEFAULT NULL,
        deleted_at DATETIME DEFAULT NULL,
        last_modified_by TEXT DEFAULT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO templates_new (
        id,
        sync_id,
        name,
        prompt,
        template_hotkey,
        allow_pre_send_input,
        allow_screenshot_input,
        allow_image_input,
        allow_pdf_input,
        enable_web_search,
        enable_web_fetch,
        reasoning_effort,
        deleted_at,
        last_modified_by,
        created_at,
        updated_at
      )
      SELECT
        id,
        sync_id,
        name,
        prompt,
        template_hotkey,
        allow_pre_send_input,
        allow_screenshot_input,
        allow_image_input,
        allow_pdf_input,
        enable_web_search,
        enable_web_fetch,
        reasoning_effort,
        deleted_at,
        last_modified_by,
        created_at,
        updated_at
      FROM templates;
      DROP TABLE templates;
      ALTER TABLE templates_new RENAME TO templates;
      COMMIT;
    `);
    console.log('[Database] Migration completed: templates.reasoning_effort is now nullable');
  }

  /**
   * Ensure sync metadata columns exist on templates.
   * @returns {void}
   */
  ensureTemplateSyncColumns() {
    const columns = this.db.prepare('PRAGMA table_info(templates)').all();
    const existing = new Set(columns.map((column) => column.name));
    const additions = [
      { name: 'sync_id', sql: 'ALTER TABLE templates ADD COLUMN sync_id TEXT' },
      { name: 'deleted_at', sql: 'ALTER TABLE templates ADD COLUMN deleted_at DATETIME DEFAULT NULL' },
      { name: 'last_modified_by', sql: 'ALTER TABLE templates ADD COLUMN last_modified_by TEXT DEFAULT NULL' }
    ];

    additions.forEach((item) => {
      if (existing.has(item.name)) return;
      this.db.exec(item.sql);
      console.log(`[Database] Migration completed: added templates.${item.name}`);
    });
  }

  /**
   * Backfill missing template sync identifiers.
   * @returns {void}
   */
  getTemplateSyncIdMissingRows() {
    return this.db.prepare(`
      SELECT id, name
      FROM templates
      WHERE sync_id IS NULL OR TRIM(sync_id) = ''
    `).all();
  }

  updateTemplateSyncId(id, syncId) {
    this.db.prepare('UPDATE templates SET sync_id = ? WHERE id = ?').run(syncId, id);
  }

  backfillTemplateSyncIds() {
    const rows = this.getTemplateSyncIdMissingRows();
    if (rows.length === 0) return;

    const catalog = this.loadBundledTemplateCatalog();
    const catalogMap = new Map((catalog?.templates || []).map((t) => [String(t.name).toLowerCase().trim(), String(t.id).trim()]));
    const transaction = this.db.transaction((items) => {
      items.forEach((row) => {
        const catalogId = catalogMap.get(String(row.name).toLowerCase().trim());
        this.updateTemplateSyncId(row.id, catalogId || randomUUID());
      });
    });
    transaction(rows);
  }

  findDuplicateTemplateGroupNames() {
    return this.db.prepare(`
      SELECT lower(trim(name)) as norm_name, COUNT(*) as cnt
      FROM templates
      WHERE deleted_at IS NULL
      GROUP BY lower(trim(name))
      HAVING cnt > 1
    `).all();
  }

  getTemplatesByNormalizedName(normName) {
    return this.db.prepare(`
      SELECT *
      FROM templates
      WHERE lower(trim(name)) = ?
        AND deleted_at IS NULL
      ORDER BY created_at ASC, id ASC
    `).all(normName);
  }

  /**
   * Relink interaction rows from one template id to another without changing activity timestamps.
   * @param {number} oldId
   * @param {number} newId
   * @returns {void}
   */
  relinkInteractionsTemplateId(oldId, newId) {
    this.db.prepare('UPDATE interactions SET template_id = ? WHERE template_id = ?').run(newId, oldId);
  }

  softDeleteTemplateById(id, timestamp) {
    this.db.prepare('UPDATE templates SET deleted_at = ?, updated_at = ? WHERE id = ?').run(timestamp, timestamp, id);
  }

  deduplicateTemplatesOnStartup() {
    const duplicateGroups = this.findDuplicateTemplateGroupNames();
    if (duplicateGroups.length === 0) return;

    const catalog = this.loadBundledTemplateCatalog();
    const catalogMap = new Map((catalog?.templates || []).map((t) => [String(t.name).toLowerCase().trim(), String(t.id).trim()]));

    const transaction = this.db.transaction((groups) => {
      groups.forEach((group) => {
        const rows = this.getTemplatesByNormalizedName(group.norm_name);
        if (rows.length <= 1) return;

        const catalogId = catalogMap.get(group.norm_name);
        let primary = rows.find((r) => r.sync_id === catalogId) || rows[0];

        if (catalogId && primary.sync_id !== catalogId) {
          this.updateTemplateSyncId(primary.id, catalogId);
          primary.sync_id = catalogId;
        }

        const duplicates = rows.filter((r) => r.id !== primary.id);
        const timestamp = this.getCurrentTimestampIso();

        duplicates.forEach((dup) => {
          this.relinkInteractionsTemplateId(dup.id, primary.id);
          this.softDeleteTemplateById(dup.id, timestamp);
        });
      });
    });

    transaction(duplicateGroups);
  }

  /**
   * Repair missing interaction template ids when one active template name resolves locally.
   * @returns {void}
   */
  backfillInteractionTemplateIds() {
    this.db.prepare(`
      UPDATE interactions
      SET template_id = (
        SELECT id FROM templates
        WHERE lower(trim(templates.name)) = lower(trim(interactions.template_name))
          AND deleted_at IS NULL
        ORDER BY id ASC
        LIMIT 1
      )
      WHERE (template_id IS NULL OR template_id <= 0)
        AND template_name IS NOT NULL
        AND TRIM(template_name) != ''
        AND EXISTS (
          SELECT 1 FROM templates
          WHERE lower(trim(templates.name)) = lower(trim(interactions.template_name))
            AND deleted_at IS NULL
        )
    `).run();
  }

  resolveTemplateIdForSync(templateName) {
    const name = this.normalizeTemplateName(templateName);
    if (!name) return null;
    const row = this.db.prepare(`
      SELECT id FROM templates
      WHERE lower(trim(name)) = lower(trim(?))
        AND deleted_at IS NULL
      ORDER BY id ASC
      LIMIT 1
    `).get(name);
    return row ? Number(row.id) : null;
  }

  seedTemplatesFromBundledCatalogOnFirstLaunch() {
    if (this.getTemplateCount() !== 0) return;

    const catalog = this.loadBundledTemplateCatalog();
    if (!catalog) return;

    const seedTemplates = this.extractFirstLaunchSeedTemplates(catalog);
    seedTemplates.forEach((template) => {
      if (!this.templateExistsByNameAndPrompt(template.name, template.prompt)) {
        this.addTemplate(template);
      }
    });
  }

  getSyncInteractionCount() {
    const row = this.db.prepare('SELECT COUNT(*) as count FROM interactions WHERE deleted_at IS NULL').get();
    return Number(row?.count || 0);
  }

  getTemplateCount() {
    const row = this.db.prepare('SELECT COUNT(*) as count FROM templates').get();
    return Number(row?.count || 0);
  }

  loadBundledTemplateCatalog() {
    try {
      if (!fs.existsSync(BUNDLED_TEMPLATE_CATALOG_PATH)) {
        return null;
      }
      const raw = fs.readFileSync(BUNDLED_TEMPLATE_CATALOG_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed?.templates)) {
        return null;
      }
      return parsed;
    } catch (error) {
      console.warn('[Database] Failed to load bundled prompt template catalog:', error?.message || error);
      return null;
    }
  }

  extractFirstLaunchSeedTemplates(catalog) {
    return (catalog.templates || [])
      .filter((item) => item?.seedOnFirstLaunch === true)
      .map((item) => this.mapCatalogTemplateToDbTemplate(item))
      .filter((item) => typeof item.name === 'string' && item.name.trim() && typeof item.prompt === 'string' && item.prompt.trim());
  }

  /**
   * Map one catalog template payload into a database template object.
   * @param {object} item
   * @returns {object}
   */
  mapCatalogTemplateToDbTemplate(item) {
    return {
      sync_id: item.id || item.sync_id || item.syncId || null,
      name: item.name,
      prompt: item.prompt,
      templateHotkey: item.templateHotkey ?? item.template_hotkey ?? null,
      allowPreSendInput: item.allowPreSendInput ?? item.allow_pre_send_input ?? false,
      allowScreenshotInput: item.allowScreenshotInput ?? item.allow_screenshot_input ?? false,
      allowImageInput: item.allowImageInput ?? item.allow_image_input ?? false,
      allowPdfInput: item.allowPdfInput ?? item.allow_pdf_input ?? false,
      enableWebSearch: item.enableWebSearch ?? item.enable_web_search ?? false,
      enableWebFetch: item.enableWebFetch ?? item.enable_web_fetch ?? false,
      reasoningEffort: item.reasoningEffort ?? item.reasoning_effort ?? null
    };
  }

  /**
   * Check if a template with the same name and prompt already exists.
   * @param {string} name
   * @param {string} prompt
   * @returns {boolean}
   */
  templateExistsByNameAndPrompt(name, prompt) {
    const row = this.db.prepare(`
      SELECT 1
      FROM templates
      WHERE name = ?
        AND prompt = ?
        AND deleted_at IS NULL
      LIMIT 1
    `).get(name, prompt);
    return Boolean(row);
  }

  /**
   * Normalize template name for identity/validation checks.
   * @param {string} value
   * @returns {string}
   */
  normalizeTemplateName(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  /**
   * Normalize one template name into the case-insensitive sync-key form.
   * @param {string} value
   * @returns {string}
   */
  normalizeTemplateNameKey(value) {
    const normalizedName = this.normalizeTemplateName(value);
    return normalizedName ? normalizedName.toLowerCase() : '';
  }

  /**
   * Check whether a template name already exists in storage.
   * Matching is case-insensitive and ignores leading/trailing spaces.
   * @param {string} name
   * @param {number|null} excludeId
   * @returns {boolean}
   */
  templateNameExists(name, excludeId = null) {
    const normalizedName = this.normalizeTemplateName(name);
    if (!normalizedName) return false;

    if (Number.isFinite(Number(excludeId)) && Number(excludeId) > 0) {
      const row = this.db.prepare(`
        SELECT 1
        FROM templates
        WHERE lower(trim(name)) = lower(trim(?))
          AND id != ?
          AND deleted_at IS NULL
        LIMIT 1
      `).get(normalizedName, Number(excludeId));
      return Boolean(row);
    }

    const row = this.db.prepare(`
      SELECT 1
      FROM templates
      WHERE lower(trim(name)) = lower(trim(?))
        AND deleted_at IS NULL
      LIMIT 1
    `).get(normalizedName);
    return Boolean(row);
  }

  /**
   * Enforce unique template-name constraint.
   * @param {string} name
   * @param {number|null} excludeId
   * @returns {void}
   */
  assertTemplateNameAvailable(name, excludeId = null) {
    const normalizedName = this.normalizeTemplateName(name);
    if (!normalizedName) {
      throw new Error('Template name is required.');
    }
    if (this.templateNameExists(normalizedName, excludeId)) {
      throw new Error(`Template name "${normalizedName}" already exists.`);
    }
  }

  /**
   * Assign missing numeric template hotkeys for existing templates on startup.
   * @returns {void}
   */
  assignDefaultTemplateHotkeysOnStartup() {
    const templateIds = this.getTemplateIdsMissingHotkeysInDbOrder();
    if (templateIds.length === 0) return;

    const usedHotkeys = this.getReservedDefaultTemplateHotkeys();
    const updates = [];

    for (const templateId of templateIds) {
      const nextHotkey = this.getFirstAvailableDefaultTemplateHotkey(usedHotkeys);
      if (!nextHotkey) break;
      updates.push({ id: templateId, hotkey: nextHotkey });
      usedHotkeys.add(nextHotkey);
    }

    if (updates.length === 0) return;
    const assign = this.db.prepare('UPDATE templates SET template_hotkey = ? WHERE id = ?');
    const transaction = this.db.transaction((items) => {
      items.forEach((item) => {
        assign.run(item.hotkey, item.id);
      });
    });
    transaction(updates);
  }

  /**
   * Return template IDs without explicit hotkeys in DB list order.
   * @returns {number[]}
   */
  getTemplateIdsMissingHotkeysInDbOrder() {
    const rows = this.db.prepare(`
      SELECT id
      FROM templates
      WHERE (template_hotkey IS NULL OR TRIM(template_hotkey) = '')
        AND deleted_at IS NULL
      ORDER BY datetime(created_at) DESC, id DESC
    `).all();
    return rows
      .map((row) => Number(row.id))
      .filter((id) => Number.isFinite(id) && id > 0);
  }

  /**
   * Return reserved default-hotkey candidates from settings and templates.
   * @returns {Set<string>}
   */
  getReservedDefaultTemplateHotkeys() {
    const used = this.getUsedTemplateHotkeys();
    const globalHotkey = this.normalizeTemplateHotkey(this.getSetting('global_hotkey'));
    if (globalHotkey && DEFAULT_TEMPLATE_HOTKEY_CANDIDATES.includes(globalHotkey)) {
      used.add(globalHotkey);
    }
    return used;
  }

  /**
   * Return all currently assigned template hotkeys that are in the default candidate pool.
   * @returns {Set<string>}
   */
  getUsedTemplateHotkeys() {
    const rows = this.db.prepare(`
      SELECT template_hotkey
      FROM templates
      WHERE template_hotkey IS NOT NULL AND TRIM(template_hotkey) != ''
        AND deleted_at IS NULL
    `).all();

    return rows.reduce((acc, row) => {
      const hotkey = this.normalizeTemplateHotkey(row?.template_hotkey);
      if (hotkey && DEFAULT_TEMPLATE_HOTKEY_CANDIDATES.includes(hotkey)) {
        acc.add(hotkey);
      }
      return acc;
    }, new Set());
  }

  /**
   * Return the first free default numeric hotkey.
   * @param {Set<string>|null} usedHotkeys
   * @returns {string|null}
   */
  getFirstAvailableDefaultTemplateHotkey(usedHotkeys = null) {
    const used = usedHotkeys instanceof Set ? usedHotkeys : this.getReservedDefaultTemplateHotkeys();
    const next = DEFAULT_TEMPLATE_HOTKEY_CANDIDATES.find((candidate) => !used.has(candidate));
    return next || null;
  }

  /**
   * Normalize one optional reasoning effort value.
   * @param {unknown} value
   * @param {{defaultToNone?: boolean}} options
   * @returns {string|null}
   */
  normalizeReasoningEffort(value, options = {}) {
    const normalized = this.normalizeOptionalString(value);
    if (!normalized) {
      return options.defaultToNone ? 'none' : null;
    }

    const effort = normalized.toLowerCase();
    const allowedValues = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']);
    if (!allowedValues.has(effort)) {
      return options.defaultToNone ? 'none' : null;
    }
    return effort;
  }

  /**
   * Normalize one local row into the sync-template shape.
   * @param {object} row
   * @returns {object}
   */
  normalizeExistingTemplateForSync(row) {
    const normalized = this.normalizeTemplateInput(row);
    return {
      sync_id: this.normalizeOptionalString(row?.sync_id),
      name: this.normalizeTemplateName(row?.name),
      prompt: typeof row?.prompt === 'string' ? row.prompt : '',
      allow_pre_send_input: normalized.allow_pre_send_input,
      allow_screenshot_input: normalized.allow_screenshot_input,
      allow_image_input: normalized.allow_image_input,
      allow_pdf_input: normalized.allow_pdf_input,
      enable_web_search: normalized.enable_web_search,
      enable_web_fetch: normalized.enable_web_fetch,
      reasoning_effort: this.normalizeReasoningEffort(
        row?.reasoning_effort !== undefined ? row.reasoning_effort : row?.reasoningEffort,
        { defaultToNone: true }
      ),
      deleted_at: this.normalizeOptionalTimestamp(row?.deleted_at),
      last_modified_by: this.normalizeOptionalString(row?.last_modified_by),
      created_at: this.normalizeOptionalTimestamp(row?.created_at) || this.getCurrentTimestampIso(),
      updated_at: this.normalizeOptionalTimestamp(row?.updated_at) || this.getCurrentTimestampIso()
    };
  }

  /**
   * Resolve one sync template name conflict by preserving local content fields.
   * @param {object} localRow
   * @param {object} remoteRow
   * @returns {object}
   */
  mergeSyncedTemplateConflict(localRow, remoteRow) {
    const local = this.normalizeExistingTemplateForSync(localRow);
    return {
      ...remoteRow,
      sync_id: remoteRow.sync_id || local.sync_id,
      name: remoteRow.name || local.name,
      created_at: local.created_at || remoteRow.created_at,
      deleted_at: remoteRow.deleted_at ?? local.deleted_at,
      last_modified_by: remoteRow.last_modified_by ?? local.last_modified_by
    };
  }

  /**
   * Build one lookup of active remote template replacements keyed by normalized name.
   * @param {Array<object>} templates
   * @returns {Map<string, object>}
   */
  buildActiveRemoteTemplateNameMap(templates) {
    return templates.reduce((acc, template) => {
      const normalized = this.normalizeSyncTemplate(template);
      const normalizedName = this.normalizeTemplateNameKey(normalized?.name);
      if (!normalized.sync_id || !normalizedName || normalized.deleted_at) {
        return acc;
      }

      const existing = acc.get(normalizedName);
      if (!existing || this.shouldApplyRemoteRecord(existing, normalized)) {
        acc.set(normalizedName, normalized);
      }
      return acc;
    }, new Map());
  }

  /**
   * Normalize one template input payload for persistence.
   * @param {object} template
   * @returns {object}
   */
  normalizeTemplateInput(template) {
    const explicitPreSendInput = template?.allowPreSendInput ?? template?.allow_pre_send_input;
    const hasLegacyImageInput = this.toDbBool(template?.allowImageInput ?? template?.allow_image_input) === 1;
    const hasLegacyPdfInput = this.toDbBool(template?.allowPdfInput ?? template?.allow_pdf_input) === 1;
    const legacyAttachmentInput = hasLegacyImageInput || hasLegacyPdfInput;
    const allowPreSendInput = explicitPreSendInput != null ? explicitPreSendInput : legacyAttachmentInput;

    return {
      sync_id: typeof template?.sync_id === 'string' && template.sync_id.trim() ? template.sync_id.trim() : null,
      template_hotkey: this.normalizeTemplateHotkey(template?.templateHotkey ?? template?.template_hotkey),
      allow_pre_send_input: this.toDbBool(allowPreSendInput),
      allow_screenshot_input: this.toDbBool(template?.allowScreenshotInput ?? template?.allow_screenshot_input),
      allow_image_input: this.toDbBool(template?.allowImageInput ?? template?.allow_image_input),
      allow_pdf_input: this.toDbBool(template?.allowPdfInput ?? template?.allow_pdf_input),
      enable_web_search: this.toDbBool(template?.enableWebSearch ?? template?.enable_web_search),
      enable_web_fetch: this.toDbBool(template?.enableWebFetch ?? template?.enable_web_fetch),
      reasoning_effort: this.normalizeReasoningEffort(
        template?.reasoningEffort !== undefined ? template.reasoningEffort : template?.reasoning_effort
      ),
      deleted_at: this.normalizeOptionalTimestamp(template?.deleted_at ?? template?.deletedAt),
      last_modified_by: this.normalizeOptionalString(template?.last_modified_by ?? template?.lastModifiedBy),
      updated_at: this.normalizeOptionalTimestamp(template?.updated_at ?? template?.updatedAt)
    };
  }

  /**
   * Normalize one persisted template row for renderer consumption.
   * @param {object} template
   * @returns {object|null}
   */
  normalizeTemplateRow(template) {
    if (!template) return template;
    return {
      ...template,
      allow_pre_send_input: this.fromDbBool(template.allow_pre_send_input),
      allow_screenshot_input: this.fromDbBool(template.allow_screenshot_input),
      allow_image_input: this.fromDbBool(template.allow_image_input),
      allow_pdf_input: this.fromDbBool(template.allow_pdf_input),
      enable_web_search: this.fromDbBool(template.enable_web_search),
      enable_web_fetch: this.fromDbBool(template.enable_web_fetch),
      created_at: this.normalizeOptionalTimestamp(template.created_at),
      updated_at: this.normalizeOptionalTimestamp(template.updated_at),
      deleted_at: this.normalizeOptionalTimestamp(template.deleted_at),
      last_modified_by: this.normalizeOptionalString(template.last_modified_by),
      templateHotkey: this.normalizeTemplateHotkey(template.template_hotkey),
      allowPreSendInput: this.fromDbBool(template.allow_pre_send_input),
      allowScreenshotInput: this.fromDbBool(template.allow_screenshot_input),
      allowImageInput: this.fromDbBool(template.allow_image_input),
      allowPdfInput: this.fromDbBool(template.allow_pdf_input),
      enableWebSearch: this.fromDbBool(template.enable_web_search),
      enableWebFetch: this.fromDbBool(template.enable_web_fetch),
      reasoningEffort: template.reasoning_effort !== undefined ? template.reasoning_effort : null,
      deletedAt: this.normalizeOptionalTimestamp(template.deleted_at),
      lastModifiedBy: this.normalizeOptionalString(template.last_modified_by)
    };
  }

  /**
   * Normalize one persisted interaction row for renderer and sync consumption.
   * @param {object} interaction
   * @returns {object|null}
   */
  normalizeInteractionRow(interaction) {
    if (!interaction) return interaction;
    return {
      ...interaction,
      deleted_at: this.normalizeOptionalTimestamp(interaction.deleted_at),
      last_modified_by: this.normalizeOptionalString(interaction.last_modified_by),
      created_at: this.normalizeOptionalTimestamp(interaction.created_at),
      updated_at: this.normalizeOptionalTimestamp(interaction.updated_at)
    };
  }

  backfillPreSendInputFromLegacyFlags() {
    this.db.exec(`
      UPDATE templates
      SET allow_pre_send_input = 1
      WHERE allow_pre_send_input = 0
        AND (allow_image_input = 1 OR allow_pdf_input = 1)
    `);
  }

  toDbBool(value) {
    return value ? 1 : 0;
  }

  fromDbBool(value) {
    return value === 1 || value === true || value === '1';
  }

  /**
   * Normalize optional template hotkey values to a persisted string or null.
   * @param {string|null|undefined} value
   * @returns {string|null}
   */
  normalizeTemplateHotkey(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  ensureInteractionConversationColumns() {
    const columns = this.db.prepare('PRAGMA table_info(interactions)').all();
    const existing = new Set(columns.map((column) => column.name));

    if (!existing.has('conversation_id')) {
      this.db.exec('ALTER TABLE interactions ADD COLUMN conversation_id TEXT');
      console.log('[Database] Migration completed: added interactions.conversation_id');
    }

    if (!existing.has('turn_index')) {
      this.db.exec('ALTER TABLE interactions ADD COLUMN turn_index INTEGER NOT NULL DEFAULT 1');
      console.log('[Database] Migration completed: added interactions.turn_index');
    }
  }

  /**
   * Ensure sync metadata columns exist on interactions.
   * @returns {void}
   */
  ensureInteractionSyncColumns() {
    const columns = this.db.prepare('PRAGMA table_info(interactions)').all();
    const existing = new Set(columns.map((column) => column.name));
    const additions = [
      { name: 'deleted_at', sql: 'ALTER TABLE interactions ADD COLUMN deleted_at DATETIME DEFAULT NULL' },
      { name: 'last_modified_by', sql: 'ALTER TABLE interactions ADD COLUMN last_modified_by TEXT DEFAULT NULL' }
    ];

    additions.forEach((item) => {
      if (existing.has(item.name)) return;
      this.db.exec(item.sql);
      console.log(`[Database] Migration completed: added interactions.${item.name}`);
    });
  }

  /**
   * Ensure title column exists on interactions.
   * @returns {void}
   */
  ensureInteractionTitleColumn() {
    const columns = this.db.prepare('PRAGMA table_info(interactions)').all();
    const existing = new Set(columns.map((column) => column.name));

    if (!existing.has('title')) {
      this.db.exec('ALTER TABLE interactions ADD COLUMN title TEXT DEFAULT NULL');
      console.log('[Database] Migration completed: added interactions.title');
    }
  }

  /**
   * Ensure attachments_json column exists on interactions.
   * @returns {void}
   */
  ensureInteractionAttachmentsColumn() {
    const columns = this.db.prepare('PRAGMA table_info(interactions)').all();
    const existing = new Set(columns.map((column) => column.name));

    if (!existing.has('attachments_json')) {
      this.db.exec('ALTER TABLE interactions ADD COLUMN attachments_json TEXT DEFAULT NULL');
      console.log('[Database] Migration completed: added interactions.attachments_json');
    }
  }

  /**
   * Ensure usage_json column exists on interactions.
   * @returns {void}
   */
  ensureInteractionUsageColumn() {
    const columns = this.db.prepare('PRAGMA table_info(interactions)').all();
    const existing = new Set(columns.map((column) => column.name));

    if (!existing.has('usage_json')) {
      this.db.exec('ALTER TABLE interactions ADD COLUMN usage_json TEXT DEFAULT NULL');
      console.log('[Database] Migration completed: added interactions.usage_json');
    }
  }

  /**
   * Ensure tool_activity_json column exists on interactions.
   * @returns {void}
   */
  ensureInteractionToolActivityColumn() {
    const columns = this.db.prepare('PRAGMA table_info(interactions)').all();
    const existing = new Set(columns.map((column) => column.name));

    if (!existing.has('tool_activity_json')) {
      this.db.exec('ALTER TABLE interactions ADD COLUMN tool_activity_json TEXT DEFAULT NULL');
      console.log('[Database] Migration completed: added interactions.tool_activity_json');
    }
  }

  backfillLegacyInteractionTitles() {
    const templates = this.getAllTemplates();
    const chatTemplate = templates.find((t) => this.isChatTemplate(t));
    if (!chatTemplate) return;

    const chatName = chatTemplate.name || 'Chat';
    const chatId = chatTemplate.id;

    // Only backfill legacy rows that specifically belong to the Chat action template,
    // where title is NULL and template_name was previously mutated by title generation.
    this.db.prepare(`
      UPDATE interactions
      SET title = template_name,
          template_name = ?
      WHERE title IS NULL
        AND template_id = ?
        AND template_name IS NOT NULL
        AND LOWER(TRIM(template_name)) != LOWER(TRIM(?))
    `).run(chatName, chatId, chatName);
  }

  backfillLegacyInteractionConversations() {
    this.db.exec(`
      UPDATE interactions
      SET conversation_id = 'legacy-' || id
      WHERE conversation_id IS NULL OR TRIM(conversation_id) = ''
    `);

    this.db.exec(`
      UPDATE interactions
      SET turn_index = 1
      WHERE turn_index IS NULL OR turn_index <= 0
    `);
  }

  ensureInteractionConversationIndex() {
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_interactions_conversation_id
      ON interactions(conversation_id)
    `);
  }

  /**
   * Ensure FTS search table, sync triggers, and index rebuild.
   * @returns {void}
   */
  ensureInteractionSearchSupport() {
    this.ensureInteractionSearchTable();
    this.ensureInteractionSearchInsertTrigger();
    this.ensureInteractionSearchDeleteTrigger();
    this.ensureInteractionSearchUpdateTrigger();
    this.rebuildInteractionSearchIndex();
  }

  /**
   * Ensure interactions FTS5 virtual table exists.
   * @returns {void}
   */
  ensureInteractionSearchTable() {
    this.db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS interactions_fts
      USING fts5(
        prompt_text,
        response_text,
        template_name UNINDEXED,
        title UNINDEXED,
        model UNINDEXED,
        content='interactions',
        content_rowid='id',
        tokenize='unicode61'
      )
    `);

    const info = this.db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='interactions_fts'").get();
    if (info && info.sql && !info.sql.includes('title')) {
      this.db.exec('DROP TABLE IF EXISTS interactions_fts');
      this.db.exec(`
        CREATE VIRTUAL TABLE interactions_fts
        USING fts5(
          prompt_text,
          response_text,
          template_name UNINDEXED,
          title UNINDEXED,
          model UNINDEXED,
          content='interactions',
          content_rowid='id',
          tokenize='unicode61'
        )
      `);
    }
  }

  /**
   * Ensure insert trigger syncs interactions into FTS.
   * @returns {void}
   */
  ensureInteractionSearchInsertTrigger() {
    this.db.exec('DROP TRIGGER IF EXISTS interactions_fts_ai');
    this.db.exec(`
      CREATE TRIGGER interactions_fts_ai
      AFTER INSERT ON interactions
      BEGIN
        INSERT INTO interactions_fts(rowid, prompt_text, response_text, template_name, title, model)
        VALUES (NEW.id, COALESCE(NEW.prompt_text, ''), COALESCE(NEW.response_text, ''), COALESCE(NEW.template_name, ''), COALESCE(NEW.title, ''), COALESCE(NEW.model, ''));
      END
    `);
  }

  /**
   * Ensure delete trigger removes deleted interactions from FTS.
   * @returns {void}
   */
  ensureInteractionSearchDeleteTrigger() {
    this.db.exec('DROP TRIGGER IF EXISTS interactions_fts_ad');
    this.db.exec(`
      CREATE TRIGGER interactions_fts_ad
      AFTER DELETE ON interactions
      BEGIN
        INSERT INTO interactions_fts(interactions_fts, rowid, prompt_text, response_text, template_name, title, model)
        VALUES('delete', OLD.id, COALESCE(OLD.prompt_text, ''), COALESCE(OLD.response_text, ''), COALESCE(OLD.template_name, ''), COALESCE(OLD.title, ''), COALESCE(OLD.model, ''));
      END
    `);
  }

  /**
   * Ensure update trigger refreshes changed interactions in FTS.
   * @returns {void}
   */
  ensureInteractionSearchUpdateTrigger() {
    // Clean up legacy or duplicated triggers
    this.db.exec('DROP TRIGGER IF EXISTS interactions_fts_au');
    this.db.exec('DROP TRIGGER IF EXISTS interactions_fts_bu');

    // Create BEFORE UPDATE trigger to remove the old index entries
    this.db.exec(`
      CREATE TRIGGER interactions_fts_bu
      BEFORE UPDATE OF prompt_text, response_text, template_name, title, model ON interactions
      BEGIN
        INSERT INTO interactions_fts(interactions_fts, rowid, prompt_text, response_text, template_name, title, model)
        VALUES('delete', OLD.id, COALESCE(OLD.prompt_text, ''), COALESCE(OLD.response_text, ''), COALESCE(OLD.template_name, ''), COALESCE(OLD.title, ''), COALESCE(OLD.model, ''));
      END
    `);

    // Create AFTER UPDATE trigger to insert the new index entries
    this.db.exec(`
      CREATE TRIGGER interactions_fts_au
      AFTER UPDATE OF prompt_text, response_text, template_name, title, model ON interactions
      BEGIN
        INSERT INTO interactions_fts(rowid, prompt_text, response_text, template_name, title, model)
        VALUES (NEW.id, COALESCE(NEW.prompt_text, ''), COALESCE(NEW.response_text, ''), COALESCE(NEW.template_name, ''), COALESCE(NEW.title, ''), COALESCE(NEW.model, ''));
      END
    `);
  }

  /**
   * Rebuild the FTS table from interactions content.
   * @returns {void}
   */
  rebuildInteractionSearchIndex() {
    this.db.exec(`INSERT INTO interactions_fts(interactions_fts) VALUES('rebuild')`);
  }

  /**
   * Register one mutation listener for template/history changes.
   * @param {(event: {entity: string, operation: string, row?: object}) => void} listener
   * @returns {void}
   */
  setMutationListener(listener) {
    this.mutationListener = typeof listener === 'function' ? listener : null;
  }

  /**
   * Run a callback without emitting mutation notifications.
   * @param {Function} handler
   * @returns {any}
   */
  withoutMutationEvents(handler) {
    this.mutationEventsSuppressed += 1;
    try {
      return handler();
    } finally {
      this.mutationEventsSuppressed = Math.max(0, this.mutationEventsSuppressed - 1);
    }
  }

  /**
   * Emit one mutation event to the registered listener.
   * @param {string} entity
   * @param {string} operation
   * @param {object} row
   * @returns {void}
   */
  emitMutationEvent(entity, operation, row) {
    if (this.mutationEventsSuppressed > 0) return;
    if (typeof this.mutationListener !== 'function') return;
    try {
      this.mutationListener({ entity, operation, row });
    } catch (error) {
      console.warn('[Database] Mutation listener failed:', error?.message || error);
    }
  }

  /**
   * Return the stable local sync client identifier, creating it on first access.
   * @returns {string}
   */
  getSyncClientId() {
    const existing = this.normalizeOptionalString(this.getSetting('sync_client_id'));
    if (existing) return existing;
    const next = randomUUID();
    this.setSetting('sync_client_id', next);
    return next;
  }

  /**
   * Persist one sync client identifier.
   * @param {string} clientId
   * @returns {string}
   */
  setSyncClientId(clientId) {
    const normalized = this.normalizeOptionalString(clientId) || randomUUID();
    this.setSetting('sync_client_id', normalized);
    return normalized;
  }

  /**
   * Return whether sync is enabled in local settings.
   * @returns {boolean}
   */
  isSyncEnabled() {
    return this.getSetting('sync_enabled') === 'true';
  }

  /**
   * Read the current sync-related settings block.
   * @returns {object}
   */
  getSyncSettings() {
    return {
      enabled: this.getSetting('sync_enabled') === 'true',
      provider: this.normalizeOptionalString(this.getSetting('sync_provider')),
      clientId: this.getSyncClientId(),
      refreshToken: this.normalizeOptionalString(this.getSetting('sync_google_refresh_token')),
      lastSyncAt: this.normalizeOptionalTimestamp(this.getSetting('sync_last_sync_at')),
      lastRemoteRevision: this.normalizeOptionalString(this.getSetting('sync_last_remote_revision')),
      lastError: this.normalizeOptionalString(this.getSetting('sync_last_error'))
    };
  }

  /**
   * Persist one sync-specific setting value.
   * @param {string} key
   * @param {string|null|undefined} value
   * @returns {{key: string, value: string}}
   */
  setSyncSetting(key, value) {
    const serialized = value == null ? '' : String(value);
    return this.setSetting(key, serialized);
  }

  /**
   * Export the sync snapshot payload used for cloud replication.
   * @returns {{format: string, version: number, exportedAt: string, templates: Array<object>, interactions: Array<object>}}
   */
  exportSyncSnapshot() {
    const templates = this.db.prepare(`
      SELECT
        sync_id,
        name,
        prompt,
        allow_pre_send_input,
        allow_screenshot_input,
        allow_image_input,
        allow_pdf_input,
        enable_web_search,
        enable_web_fetch,
        reasoning_effort,
        deleted_at,
        last_modified_by,
        created_at,
        updated_at
      FROM templates
      ORDER BY datetime(created_at) ASC, id ASC
    `).all().map((row) => this.normalizeTemplateRow(row)).map((row) => ({
      sync_id: row.sync_id,
      name: row.name,
      prompt: row.prompt,
      allow_pre_send_input: this.toDbBool(row.allow_pre_send_input),
      allow_screenshot_input: this.toDbBool(row.allow_screenshot_input),
      allow_image_input: this.toDbBool(row.allow_image_input),
      allow_pdf_input: this.toDbBool(row.allow_pdf_input),
      enable_web_search: this.toDbBool(row.enable_web_search),
      enable_web_fetch: this.toDbBool(row.enable_web_fetch),
      reasoning_effort: row.reasoning_effort ?? null,
      deleted_at: this.normalizeOptionalTimestamp(row.deleted_at),
      last_modified_by: this.normalizeOptionalString(row.last_modified_by),
      created_at: this.normalizeOptionalTimestamp(row.created_at),
      updated_at: this.normalizeOptionalTimestamp(row.updated_at)
    }));

    const interactions = this.db.prepare(`
      SELECT
        conversation_id,
        turn_index,
        template_name,
        model,
        prompt_text,
        input_text,
        response_text,
        usage_json,
        tool_activity_json,
        status,
        error,
        deleted_at,
        last_modified_by,
        created_at,
        updated_at
      FROM interactions
      ORDER BY datetime(created_at) ASC, id ASC
    `).all().map((row) => ({
      conversation_id: row.conversation_id,
      turn_index: Number(row.turn_index),
      template_name: row.template_name ?? null,
      model: row.model,
      prompt_text: row.prompt_text,
      input_text: row.input_text ?? null,
      response_text: row.response_text ?? null,
      usage_json: row.usage_json ?? null,
      tool_activity_json: row.tool_activity_json ?? null,
      status: row.status ?? 'completed',
      error: row.error ?? null,
      deleted_at: this.normalizeOptionalTimestamp(row.deleted_at),
      last_modified_by: this.normalizeOptionalString(row.last_modified_by),
      created_at: this.normalizeOptionalTimestamp(row.created_at),
      updated_at: this.normalizeOptionalTimestamp(row.updated_at)
    }));

    return {
      format: 'promptcatcher.sync.snapshot',
      version: 1,
      exportedAt: this.getCurrentTimestampIso(),
      templates,
      interactions
    };
  }

  /**
   * Apply one remote sync snapshot into the local database.
   * @param {{templates?: Array<object>, interactions?: Array<object>}} snapshot
   * @param {{remoteRevision?: string|null}} metadata
   * @returns {{templateChanged: boolean, interactionChanged: boolean}}
   */
  applySyncSnapshot(snapshot = {}, metadata = {}) {
    const templates = Array.isArray(snapshot?.templates) ? snapshot.templates : [];
    const interactions = Array.isArray(snapshot?.interactions) ? snapshot.interactions : [];

    this.syncActive = true;
    try {
      return this.withoutMutationEvents(() => this.executeTransaction(() => {
        const templateMap = this.buildTemplateSyncMap();
        const templateNameMap = this.buildTemplateSyncNameMap();
        const activeRemoteTemplateNameMap = this.buildActiveRemoteTemplateNameMap(templates);
        const interactionMap = this.buildInteractionSyncMap();
        let templateChanged = false;
        let interactionChanged = false;

        templates.forEach((template) => {
          const normalized = this.normalizeSyncTemplate(template);
          if (!normalized.sync_id) return;
          const normalizedName = this.normalizeTemplateNameKey(normalized.name);
          if (normalized.deleted_at && normalizedName && activeRemoteTemplateNameMap.has(normalizedName)) {
            return;
          }
          let existing = templateMap.get(normalized.sync_id);
          let matchedByName = false;
          if (!existing && normalizedName) {
            existing = templateNameMap.get(normalizedName);
            matchedByName = Boolean(existing);
          }
          if (existing && matchedByName && normalized.deleted_at) return;
          const shouldApply = !existing || this.shouldApplyRemoteRecord(existing, normalized);
          if (!shouldApply) return;
          const resolvedTemplate = existing && matchedByName
            ? this.mergeSyncedTemplateConflict(existing, normalized)
            : normalized;
          if (existing) {
            this.updateSyncedTemplate(existing.id, resolvedTemplate);
            templateMap.set(normalized.sync_id, { ...existing, ...resolvedTemplate });
            const resolvedName = this.normalizeTemplateNameKey(resolvedTemplate.name);
            if (resolvedName) {
              templateNameMap.set(resolvedName, { ...existing, ...resolvedTemplate });
            }
          } else {
            const newId = this.insertSyncedTemplate(resolvedTemplate);
            const newRow = { id: newId, ...resolvedTemplate };
            templateMap.set(normalized.sync_id, newRow);
            const resolvedName = this.normalizeTemplateNameKey(resolvedTemplate.name);
            if (resolvedName) {
              templateNameMap.set(resolvedName, newRow);
            }
          }
          templateChanged = true;
        });

        interactions.forEach((interaction) => {
          const normalized = this.normalizeSyncInteraction(interaction);
          const key = this.buildInteractionSyncKey(normalized.conversation_id, normalized.turn_index);
          if (!key) return;
          const existing = interactionMap.get(key);
          const shouldApply = !existing || this.shouldApplyRemoteRecord(existing, normalized);
          if (!shouldApply) return;
          if (existing) {
            this.updateSyncedInteraction(existing.id, normalized);
            interactionMap.set(key, { ...existing, ...normalized });
          } else {
            const newId = this.insertSyncedInteraction(normalized);
            interactionMap.set(key, { id: newId, ...normalized });
          }
          interactionChanged = true;
        });

        if (metadata?.remoteRevision != null) {
          this.setSyncSetting('sync_last_remote_revision', metadata.remoteRevision);
        }

        return { templateChanged, interactionChanged };
      }));
    } finally {
      this.syncActive = false;
    }
  }

  /**
   * Mark one template as deleted using a sync tombstone.
   * @param {number} id
   * @param {string} clientId
   * @param {string} timestamp
   * @returns {boolean}
   */
  markTemplateDeleted(id, clientId, timestamp) {
    if (this.isChatTemplate(id)) {
      return false;
    }
    const stmt = this.db.prepare(`
      UPDATE templates
      SET deleted_at = ?, last_modified_by = ?, updated_at = ?
      WHERE id = ?
        AND deleted_at IS NULL
    `);
    const info = stmt.run(timestamp, clientId, timestamp, id);
    if (info.changes > 0) {
      this.emitMutationEvent('template', 'delete', { id: Number(id), deleted_at: timestamp });
      return true;
    }
    return false;
  }

  /**
   * Mark one interaction as deleted using a sync tombstone.
   * @param {number} id
   * @param {string} clientId
   * @param {string} timestamp
   * @returns {boolean}
   */
  markInteractionDeleted(id, clientId, timestamp) {
    const stmt = this.db.prepare(`
      UPDATE interactions
      SET deleted_at = ?, last_modified_by = ?, updated_at = ?
      WHERE id = ?
        AND deleted_at IS NULL
    `);
    const info = stmt.run(timestamp, clientId, timestamp, id);
    if (info.changes > 0) {
      this.emitMutationEvent('history', 'delete', { id: Number(id), deleted_at: timestamp });
      return true;
    }
    return false;
  }

  /**
   * Mark all turns in one conversation as deleted using tombstones.
   * @param {string} conversationId
   * @param {string} clientId
   * @param {string} timestamp
   * @returns {boolean}
   */
  markConversationDeleted(conversationId, clientId, timestamp) {
    const result = this.markConversationsDeleted([conversationId], clientId, timestamp);
    return Number(result.deletedInteractionCount || 0) > 0;
  }

  /**
   * Mark multiple conversations as deleted using tombstones.
   * @param {Array<string>} conversationIds
   * @param {string} clientId
   * @param {string} timestamp
   * @returns {{deletedConversationCount: number, deletedInteractionCount: number}}
   */
  markConversationsDeleted(conversationIds, clientId, timestamp) {
    const normalizedIds = this.normalizeConversationIds(conversationIds);
    if (normalizedIds.length === 0) {
      return { deletedConversationCount: 0, deletedInteractionCount: 0 };
    }

    const placeholders = normalizedIds.map(() => '?').join(', ');
    const stmt = this.db.prepare(`
      UPDATE interactions
      SET deleted_at = ?, last_modified_by = ?, updated_at = ?
      WHERE conversation_id IN (${placeholders})
        AND deleted_at IS NULL
    `);
    const info = stmt.run(timestamp, clientId, timestamp, ...normalizedIds);
    if (info.changes > 0) {
      this.emitMutationEvent('history', 'delete', {
        conversationIds: normalizedIds,
        deleted_at: timestamp
      });
    }
    return {
      deletedConversationCount: normalizedIds.length,
      deletedInteractionCount: Number(info?.changes || 0)
    };
  }

  /**
   * Return whether any syncable rows changed after the provided timestamp.
   * @param {string|null} lastSyncAt
   * @returns {boolean}
   */
  listPendingSyncChanges(lastSyncAt) {
    const normalized = this.normalizeOptionalTimestamp(lastSyncAt);
    if (!normalized) {
      return this.getTemplateCount() > 0 || this.getInteractions(1).length > 0;
    }

    const templateRow = this.db.prepare(`
      SELECT 1
      FROM templates
      WHERE datetime(updated_at) > datetime(?)
      LIMIT 1
    `).get(normalized);
    if (templateRow) return true;

    const interactionRow = this.db.prepare(`
      SELECT 1
      FROM interactions
      WHERE datetime(updated_at) > datetime(?)
      LIMIT 1
    `).get(normalized);
    return Boolean(interactionRow);
  }

  /**
   * Build the local template map keyed by sync identifier.
   * @returns {Map<string, object>}
   */
  buildTemplateSyncMap() {
    const rows = this.db.prepare(`
      SELECT *
      FROM templates
      WHERE sync_id IS NOT NULL AND TRIM(sync_id) != ''
    `).all();
    return rows.reduce((acc, row) => {
      acc.set(String(row.sync_id).trim(), row);
      return acc;
    }, new Map());
  }

  buildTemplateSyncNameMap() {
    const rows = this.db.prepare(`
      SELECT *
      FROM templates
      WHERE deleted_at IS NULL
    `).all();
    return rows.reduce((acc, row) => {
      if (row.name) {
        acc.set(this.normalizeTemplateNameKey(row.name), row);
      }
      return acc;
    }, new Map());
  }

  /**
   * Build the local interaction map keyed by conversation and turn.
   * @returns {Map<string, object>}
   */
  buildInteractionSyncMap() {
    const rows = this.db.prepare(`
      SELECT *
      FROM interactions
      WHERE conversation_id IS NOT NULL AND TRIM(conversation_id) != ''
    `).all();
    return rows.reduce((acc, row) => {
      const key = this.buildInteractionSyncKey(row.conversation_id, row.turn_index);
      if (key) {
        acc.set(key, row);
      }
      return acc;
    }, new Map());
  }

  /**
   * Normalize one incoming template row from sync snapshot.
   * @param {object} row
   * @returns {object}
   */
  normalizeSyncTemplate(row) {
    const normalized = this.normalizeTemplateInput(row);
    return {
      sync_id: normalized.sync_id,
      name: this.normalizeTemplateName(row?.name),
      prompt: typeof row?.prompt === 'string' ? row.prompt : '',
      allow_pre_send_input: normalized.allow_pre_send_input,
      allow_screenshot_input: normalized.allow_screenshot_input,
      allow_image_input: normalized.allow_image_input,
      allow_pdf_input: normalized.allow_pdf_input,
      enable_web_search: normalized.enable_web_search,
      enable_web_fetch: normalized.enable_web_fetch,
      reasoning_effort: this.normalizeReasoningEffort(normalized.reasoning_effort, { defaultToNone: true }),
      deleted_at: normalized.deleted_at,
      last_modified_by: normalized.last_modified_by,
      created_at: this.normalizeOptionalTimestamp(row?.created_at) || this.getCurrentTimestampIso(),
      updated_at: normalized.updated_at || this.getCurrentTimestampIso()
    };
  }

  /**
   * Normalize one incoming interaction row from sync snapshot.
   * @param {object} row
   * @returns {object}
   */
  normalizeSyncInteraction(row) {
    return {
      conversation_id: this.normalizeOptionalString(row?.conversation_id),
      turn_index: Number(row?.turn_index),
      template_name: this.normalizeOptionalString(row?.template_name),
      title: this.normalizeOptionalString(row?.title),
      model: typeof row?.model === 'string' ? row.model : '',
      prompt_text: typeof row?.prompt_text === 'string' ? row.prompt_text : '',
      input_text: this.normalizeOptionalString(row?.input_text),
      response_text: this.normalizeOptionalString(row?.response_text),
      usage_json: this.normalizeOptionalString(row?.usage_json),
      tool_activity_json: this.normalizeOptionalString(row?.tool_activity_json),
      status: this.normalizeOptionalString(row?.status) || 'completed',
      error: this.normalizeOptionalString(row?.error),
      deleted_at: this.normalizeOptionalTimestamp(row?.deleted_at),
      last_modified_by: this.normalizeOptionalString(row?.last_modified_by),
      created_at: this.normalizeOptionalTimestamp(row?.created_at) || this.getCurrentTimestampIso(),
      updated_at: this.normalizeOptionalTimestamp(row?.updated_at) || this.getCurrentTimestampIso()
    };
  }

  /**
   * Return the stable interaction sync key for one conversation turn.
   * @param {string} conversationId
   * @param {number} turnIndex
   * @returns {string}
   */
  buildInteractionSyncKey(conversationId, turnIndex) {
    const normalizedConversationId = this.normalizeOptionalString(conversationId);
    const normalizedTurnIndex = Number(turnIndex);
    if (!normalizedConversationId || !Number.isInteger(normalizedTurnIndex) || normalizedTurnIndex <= 0) {
      return '';
    }
    return `${normalizedConversationId}::${normalizedTurnIndex}`;
  }

  /**
   * Decide whether a remote row should overwrite the local row.
   * @param {object} localRow
   * @param {object} remoteRow
   * @returns {boolean}
   */
  shouldApplyRemoteRecord(localRow, remoteRow) {
    const localMillis = this.parseTimestampToMillis(localRow?.updated_at);
    const remoteMillis = this.parseTimestampToMillis(remoteRow?.updated_at);

    if (Number.isNaN(remoteMillis)) return false;
    if (Number.isNaN(localMillis)) return true;

    if (remoteMillis > localMillis) return true;
    if (remoteMillis < localMillis) return false;

    const localClient = String(localRow?.last_modified_by || '');
    const remoteClient = String(remoteRow?.last_modified_by || '');
    return remoteClient.localeCompare(localClient) > 0;
  }

  /**
   * Insert one synced template row while preserving local-only hotkey settings.
   * @param {object} row
   * @returns {number}
   */
  insertSyncedTemplate(row) {
    const stmt = this.db.prepare(`
      INSERT INTO templates (
        sync_id,
        name,
        prompt,
        template_hotkey,
        allow_pre_send_input,
        allow_screenshot_input,
        allow_image_input,
        allow_pdf_input,
        enable_web_search,
        enable_web_fetch,
        reasoning_effort,
        deleted_at,
        last_modified_by,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const info = stmt.run(
      row.sync_id,
      row.name,
      row.prompt,
      row.allow_pre_send_input,
      row.allow_screenshot_input,
      row.allow_image_input,
      row.allow_pdf_input,
      row.enable_web_search,
      row.enable_web_fetch,
      row.reasoning_effort,
      row.deleted_at,
      row.last_modified_by,
      row.created_at,
      row.updated_at
    );
    return Number(info.lastInsertRowid);
  }

  /**
   * Update one existing template from the remote snapshot.
   * @param {number} id
   * @param {object} row
   * @returns {void}
   */
  updateSyncedTemplate(id, row) {
    const stmt = this.db.prepare(`
      UPDATE templates
      SET sync_id = ?, name = ?, prompt = ?, allow_pre_send_input = ?, allow_screenshot_input = ?, allow_image_input = ?, allow_pdf_input = ?, enable_web_search = ?, enable_web_fetch = ?, reasoning_effort = ?, deleted_at = ?, last_modified_by = ?, created_at = ?, updated_at = ?
      WHERE id = ?
    `);
    stmt.run(
      row.sync_id,
      row.name,
      row.prompt,
      row.allow_pre_send_input,
      row.allow_screenshot_input,
      row.allow_image_input,
      row.allow_pdf_input,
      row.enable_web_search,
      row.enable_web_fetch,
      row.reasoning_effort,
      row.deleted_at,
      row.last_modified_by,
      row.created_at,
      row.updated_at,
      id
    );
  }

  /**
   * Insert one synced interaction row.
   * @param {object} row
   * @returns {number}
   */
  insertSyncedInteraction(row) {
    const templateId = this.resolveTemplateIdForSync(row.template_name);
    const stmt = this.db.prepare(`
      INSERT INTO interactions (
        conversation_id,
        turn_index,
        template_id,
        template_name,
        title,
        model,
        prompt_text,
        input_text,
        response_text,
        attachments_json,
        usage_json,
        tool_activity_json,
        status,
        error,
        deleted_at,
        last_modified_by,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const info = stmt.run(
      row.conversation_id,
      row.turn_index,
      templateId,
      row.template_name,
      row.title ?? null,
      row.model,
      row.prompt_text,
      row.input_text,
      row.response_text,
      row.attachments_json ?? null,
      row.usage_json ?? null,
      row.tool_activity_json ?? null,
      row.status,
      row.error,
      row.deleted_at,
      row.last_modified_by,
      row.created_at,
      row.updated_at
    );
    return Number(info.lastInsertRowid);
  }

  /**
   * Update one existing interaction from the remote snapshot.
   * @param {number} id
   * @param {object} row
   * @returns {void}
   */
  updateSyncedInteraction(id, row) {
    const templateId = this.resolveTemplateIdForSync(row.template_name);
    const stmt = this.db.prepare(`
      UPDATE interactions
      SET conversation_id = ?, turn_index = ?, template_id = ?, template_name = ?, title = ?, model = ?, prompt_text = ?, input_text = ?, response_text = ?, attachments_json = ?, usage_json = ?, tool_activity_json = ?, status = ?, error = ?, deleted_at = ?, last_modified_by = ?, created_at = ?, updated_at = ?
      WHERE id = ?
    `);
    stmt.run(
      row.conversation_id,
      row.turn_index,
      templateId,
      row.template_name,
      row.title ?? null,
      row.model,
      row.prompt_text,
      row.input_text,
      row.response_text,
      row.attachments_json ?? null,
      row.usage_json ?? null,
      row.tool_activity_json ?? null,
      row.status,
      row.error,
      row.deleted_at,
      row.last_modified_by,
      row.created_at,
      row.updated_at,
      id
    );
  }

  /**
   * Export interaction events modified after a given timestamp.
   * @param {string|null} sinceTimestamp
   * @param {string|null} localClientId
   * @returns {Array<object>}
   */
  exportInteractionEventsSince(sinceTimestamp, localClientId) {
    const normalized = this.normalizeOptionalTimestamp(sinceTimestamp);
    const client = this.normalizeOptionalString(localClientId);
    let rows;
    if (normalized) {
      if (client) {
        rows = this.db.prepare(`
          SELECT *
          FROM interactions
          WHERE datetime(updated_at) > datetime(?)
            AND (last_modified_by IS NULL OR last_modified_by = ?)
          ORDER BY datetime(updated_at) ASC, turn_index ASC
        `).all(normalized, client);
      } else {
        rows = this.db.prepare(`
          SELECT *
          FROM interactions
          WHERE datetime(updated_at) > datetime(?)
          ORDER BY datetime(updated_at) ASC, turn_index ASC
        `).all(normalized);
      }
    } else {
      if (client) {
        rows = this.db.prepare(`
          SELECT *
          FROM interactions
          WHERE last_modified_by IS NULL OR last_modified_by = ?
          ORDER BY datetime(updated_at) ASC, turn_index ASC
        `).all(client);
      } else {
        rows = this.db.prepare(`
          SELECT *
          FROM interactions
          ORDER BY datetime(updated_at) ASC, turn_index ASC
        `).all();
      }
    }

    return rows.map((row) => ({
      type: 'upsert',
      conversation_id: row.conversation_id,
      turn_index: Number(row.turn_index),
      timestamp: this.normalizeOptionalTimestamp(row.updated_at) || this.getCurrentTimestampIso(),
      data: {
        template_name: row.template_name ?? null,
        title: row.title ?? null,
        model: row.model,
        prompt_text: row.prompt_text,
        input_text: row.input_text ?? null,
        response_text: row.response_text ?? null,
        usage_json: row.usage_json ?? null,
        tool_activity_json: row.tool_activity_json ?? null,
        status: row.status ?? 'completed',
        error: row.error ?? null,
        deleted_at: this.normalizeOptionalTimestamp(row.deleted_at),
        last_modified_by: this.normalizeOptionalString(row.last_modified_by),
        created_at: this.normalizeOptionalTimestamp(row.created_at),
        updated_at: this.normalizeOptionalTimestamp(row.updated_at)
      }
    }));
  }

  /**
   * Apply remote interaction events locally.
   * @param {Array<object>} events
   * @returns {{appliedCount: number}}
   */
  applyInteractionEvents(events = []) {
    if (!Array.isArray(events) || events.length === 0) {
      return { appliedCount: 0 };
    }

    this.syncActive = true;
    try {
      return this.withoutMutationEvents(() => this.executeTransaction(() => {
        const interactionMap = this.buildInteractionSyncMap();
        let appliedCount = 0;

        events.forEach((event) => {
          if (event.type !== 'upsert') return;
          const merged = event.data
            ? { ...event.data, conversation_id: event.conversation_id, turn_index: event.turn_index }
            : event;
          const normalized = this.normalizeSyncInteraction(merged);
          const key = this.buildInteractionSyncKey(normalized.conversation_id, normalized.turn_index);
          if (!key) return;

          const existing = interactionMap.get(key);
          const shouldApply = !existing || this.shouldApplyRemoteRecord(existing, normalized);
          if (!shouldApply) return;

          if (existing) {
            this.updateSyncedInteraction(existing.id, normalized);
            interactionMap.set(key, { ...existing, ...normalized });
          } else {
            const newId = this.insertSyncedInteraction(normalized);
            interactionMap.set(key, { id: newId, ...normalized });
          }

          if (normalized.title && normalized.conversation_id) {
            this.db.prepare(`
              UPDATE interactions
              SET title = ?
              WHERE conversation_id = ?
                AND (title IS NULL OR TRIM(title) = '')
            `).run(normalized.title, normalized.conversation_id);
          }
          appliedCount++;
        });

        return { appliedCount };
      }));
    } finally {
      this.syncActive = false;
    }
  }

  /**
   * Normalize optional string input to a trimmed string or null.
   * @param {unknown} value
   * @returns {string|null}
   */
  normalizeOptionalString(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  /**
   * Normalize optional timestamp input to ISO-8601 or null.
   * @param {unknown} value
   * @returns {string|null}
   */
  normalizeOptionalTimestamp(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = this.parseTimestampToMillis(trimmed);
    if (Number.isNaN(parsed)) return null;
    return new Date(parsed).toISOString();
  }

  /**
   * Parse one timestamp string into epoch milliseconds.
   * Bare SQLite timestamps are treated as UTC, not local time.
   * @param {unknown} value
   * @returns {number}
   */
  parseTimestampToMillis(value) {
    if (typeof value !== 'string') return Number.NaN;
    const trimmed = value.trim();
    if (!trimmed) return Number.NaN;

    if (SQLITE_UTC_TIMESTAMP_PATTERN.test(trimmed)) {
      return Date.parse(trimmed.replace(' ', 'T') + 'Z');
    }

    if (ISO_NO_ZONE_TIMESTAMP_PATTERN.test(trimmed)) {
      return Date.parse(trimmed + 'Z');
    }

    return Date.parse(trimmed);
  }

  /**
   * Return the current time as ISO-8601.
   * @returns {string}
   */
  getCurrentTimestampIso() {
    return new Date().toISOString();
  }
}

module.exports = TemplateDatabase;
