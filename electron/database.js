const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

const BUNDLED_TEMPLATE_CATALOG_PATH = path.join(__dirname, '..', 'src', 'renderer', 'config', 'prompt-templates.json');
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
  constructor(dbPath) {
    this.db = new Database(dbPath);
    this.initializeDatabase();
  }

  initializeDatabase() {
    // Create templates table if it doesn't exist
    const createTableSQL = `
      CREATE TABLE IF NOT EXISTS templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        prompt TEXT NOT NULL,
        template_hotkey TEXT DEFAULT NULL,
        allow_pre_send_input INTEGER NOT NULL DEFAULT 0,
        allow_screenshot_input INTEGER NOT NULL DEFAULT 0,
        allow_image_input INTEGER NOT NULL DEFAULT 0,
        allow_pdf_input INTEGER NOT NULL DEFAULT 0,
        enable_web_search INTEGER NOT NULL DEFAULT 0,
        reasoning_effort TEXT DEFAULT NULL,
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
          name TEXT NOT NULL,
          prompt TEXT NOT NULL,
          template_hotkey TEXT DEFAULT NULL,
          allow_pre_send_input INTEGER NOT NULL DEFAULT 0,
          allow_screenshot_input INTEGER NOT NULL DEFAULT 0,
          allow_image_input INTEGER NOT NULL DEFAULT 0,
          allow_pdf_input INTEGER NOT NULL DEFAULT 0,
          enable_web_search INTEGER NOT NULL DEFAULT 0,
          reasoning_effort TEXT DEFAULT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO templates_new (id, name, prompt, created_at, updated_at)
        SELECT id, name, prompt, created_at, updated_at FROM templates;
        DROP TABLE templates;
        ALTER TABLE templates_new RENAME TO templates;
        COMMIT;
      `);
      console.log('[Database] Migration completed: templates table updated');
    }

    this.ensureTemplateFeatureColumns();
    this.backfillPreSendInputFromLegacyFlags();

    // Create settings table if it doesn't exist
    const createSettingsTableSQL = `
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `;
    
    this.db.exec(createSettingsTableSQL);

    // Create a trigger to update settings timestamp
    const settingsTriggerSQL = `
      CREATE TRIGGER IF NOT EXISTS update_settings_timestamp 
      AFTER UPDATE ON settings
      BEGIN
        UPDATE settings SET updated_at = CURRENT_TIMESTAMP WHERE key = NEW.key;
      END
    `;
    
    this.db.exec(settingsTriggerSQL);

    // Initialize default hotkey setting if it doesn't exist
    const hotkeySetting = this.getSetting('global_hotkey');
    if (!hotkeySetting) {
      this.setSetting('global_hotkey', 'CommandOrControl+Space');
    }

    const launchAtLoginSetting = this.getSetting('launch_at_login');
    if (!launchAtLoginSetting) {
      this.setSetting('launch_at_login', 'true');
    }

    // Create a trigger to update updated_at timestamp
    const triggerSQL = `
      CREATE TRIGGER IF NOT EXISTS update_templates_timestamp 
      AFTER UPDATE ON templates
      BEGIN
        UPDATE templates SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
      END
    `;
    
    this.db.exec(triggerSQL);

    this.seedTemplatesFromBundledCatalogOnFirstLaunch();
    this.assignDefaultTemplateHotkeysOnStartup();

    // Create interactions table if it doesn't exist
    const createInteractionsSQL = `
      CREATE TABLE IF NOT EXISTS interactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id TEXT,
        turn_index INTEGER NOT NULL DEFAULT 1,
        template_id INTEGER,
        template_name TEXT,
        model TEXT NOT NULL,
        prompt_text TEXT NOT NULL,
        input_text TEXT,
        response_text TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        error TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `;

    this.db.exec(createInteractionsSQL);
    this.ensureInteractionConversationColumns();
    this.backfillLegacyInteractionConversations();
    this.ensureInteractionConversationIndex();
    this.ensureInteractionSearchSupport();

    const interactionsTriggerSQL = `
      CREATE TRIGGER IF NOT EXISTS update_interactions_timestamp
      AFTER UPDATE ON interactions
      BEGIN
        UPDATE interactions SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
      END
    `;

    this.db.exec(interactionsTriggerSQL);
  }

  getAllTemplates() {
    const stmt = this.db.prepare('SELECT * FROM templates ORDER BY datetime(created_at) ASC, id ASC');
    return stmt.all().map((row) => this.normalizeTemplateRow(row));
  }

  getTemplate(id) {
    const stmt = this.db.prepare('SELECT * FROM templates WHERE id = ?');
    return this.normalizeTemplateRow(stmt.get(id));
  }

  addTemplate(template) {
    this.assertTemplateNameAvailable(template?.name);
    const stmt = this.db.prepare(`
      INSERT INTO templates (
        name,
        prompt,
        template_hotkey,
        allow_pre_send_input,
        allow_screenshot_input,
        allow_image_input,
        allow_pdf_input,
        enable_web_search,
        reasoning_effort
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    
    const normalized = this.normalizeTemplateInput(template);
    if (!normalized.template_hotkey) {
      normalized.template_hotkey = this.getFirstAvailableDefaultTemplateHotkey();
    }
    const normalizedName = this.normalizeTemplateName(template?.name);
    const info = stmt.run(
      normalizedName,
      template.prompt,
      normalized.template_hotkey,
      normalized.allow_pre_send_input,
      normalized.allow_screenshot_input,
      normalized.allow_image_input,
      normalized.allow_pdf_input,
      normalized.enable_web_search,
      normalized.reasoning_effort
    );
    
    return this.getTemplate(info.lastInsertRowid);
  }

  updateTemplate(id, template) {
    this.assertTemplateNameAvailable(template?.name, id);
    const stmt = this.db.prepare(`
      UPDATE templates 
      SET name = ?, prompt = ?, template_hotkey = ?, allow_pre_send_input = ?, allow_screenshot_input = ?, allow_image_input = ?, allow_pdf_input = ?, enable_web_search = ?, reasoning_effort = ?
      WHERE id = ?
    `);
    
    const normalized = this.normalizeTemplateInput(template);
    const normalizedName = this.normalizeTemplateName(template?.name);
    stmt.run(
      normalizedName,
      template.prompt,
      normalized.template_hotkey,
      normalized.allow_pre_send_input,
      normalized.allow_screenshot_input,
      normalized.allow_image_input,
      normalized.allow_pdf_input,
      normalized.enable_web_search,
      normalized.reasoning_effort,
      id
    );
    
    return this.getTemplate(id);
  }

  deleteTemplate(id) {
    const stmt = this.db.prepare('DELETE FROM templates WHERE id = ?');
    const info = stmt.run(id);
    return info.changes > 0;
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

  // Interaction history
  addInteraction(interaction) {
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
        status,
        error
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const info = stmt.run(
      interaction.conversation_id ?? null,
      Number.isInteger(interaction.turn_index) && interaction.turn_index > 0 ? interaction.turn_index : 1,
      interaction.template_id ?? null,
      interaction.template_name ?? null,
      interaction.model,
      interaction.prompt_text,
      interaction.input_text ?? null,
      interaction.response_text ?? null,
      interaction.status || 'pending',
      interaction.error ?? null
    );

    return this.getInteraction(info.lastInsertRowid);
  }

  updateInteraction(id, updates) {
    const fields = [];
    const values = [];

    const allowed = {
      template_id: 'template_id',
      template_name: 'template_name',
      conversation_id: 'conversation_id',
      turn_index: 'turn_index',
      model: 'model',
      prompt_text: 'prompt_text',
      input_text: 'input_text',
      response_text: 'response_text',
      status: 'status',
      error: 'error'
    };

    Object.keys(allowed).forEach((key) => {
      if (key in updates) {
        fields.push(`${allowed[key]} = ?`);
        values.push(updates[key]);
      }
    });

    if (fields.length === 0) return this.getInteraction(id);

    const stmt = this.db.prepare(`UPDATE interactions SET ${fields.join(', ')} WHERE id = ?`);
    stmt.run(...values, id);
    return this.getInteraction(id);
  }

  getInteraction(id) {
    const stmt = this.db.prepare('SELECT * FROM interactions WHERE id = ?');
    return stmt.get(id);
  }

  getInteractions(limit = 50) {
    const stmt = this.db.prepare('SELECT * FROM interactions ORDER BY created_at DESC LIMIT ?');
    return stmt.all(limit);
  }

  /**
   * Query template rows for export payload generation.
   * @returns {Array<object>}
   */
  getTemplatesForExport() {
    const stmt = this.db.prepare(`
      SELECT
        id,
        name,
        prompt,
        template_hotkey,
        allow_pre_send_input,
        allow_screenshot_input,
        allow_image_input,
        allow_pdf_input,
        enable_web_search,
        reasoning_effort,
        created_at,
        updated_at
      FROM templates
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
        model,
        prompt_text,
        input_text,
        response_text,
        status,
        error,
        created_at,
        updated_at
      FROM interactions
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
        name,
        prompt,
        template_hotkey,
        allow_pre_send_input,
        allow_screenshot_input,
        allow_image_input,
        allow_pdf_input,
        enable_web_search,
        reasoning_effort,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      template.name,
      template.prompt,
      template.template_hotkey,
      template.allow_pre_send_input,
      template.allow_screenshot_input,
      template.allow_image_input,
      template.allow_pdf_input,
      template.enable_web_search,
      template.reasoning_effort,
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
        status,
        error,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      interaction.status,
      interaction.error,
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
      WHERE 1 = 1
      ${filtersSql}
      ORDER BY datetime(created_at) DESC, id DESC
      LIMIT ?
    `);
    return stmt.all(...values);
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
      ORDER BY
        datetime(created_at) DESC,
        id DESC
    `);
    return stmt.all(...normalizedIds);
  }

  /**
   * Return all turns for one conversation in deterministic order.
   * @param {string} conversationId
   * @returns {Array<object>}
   */
  getInteractionsByConversationId(conversationId) {
    if (!conversationId || typeof conversationId !== 'string') return [];
    const stmt = this.db.prepare(`
      SELECT *
      FROM interactions
      WHERE conversation_id = ?
      ORDER BY
        turn_index ASC,
        datetime(created_at) ASC,
        id ASC
    `);
    return stmt.all(conversationId);
  }

  deleteInteraction(id) {
    const stmt = this.db.prepare('DELETE FROM interactions WHERE id = ?');
    const info = stmt.run(id);
    return info.changes > 0;
  }

  deleteInteractionsByConversationId(conversationId) {
    if (!conversationId || typeof conversationId !== 'string') return false;
    const stmt = this.db.prepare('DELETE FROM interactions WHERE conversation_id = ?');
    const info = stmt.run(conversationId);
    return info.changes > 0;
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
    const placeholders = normalizedIds.map(() => '?').join(', ');
    const stmt = this.db.prepare(`DELETE FROM interactions WHERE conversation_id IN (${placeholders})`);
    const info = stmt.run(...normalizedIds);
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
   * Seed default templates from the bundled JSON catalog on first launch.
   * First launch is defined as an empty templates table.
   */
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

  /**
   * Return the number of templates currently stored.
   * @returns {number}
   */
  getTemplateCount() {
    const row = this.db.prepare('SELECT COUNT(*) as count FROM templates').get();
    return Number(row?.count || 0);
  }

  /**
   * Load and parse the bundled prompt template catalog file.
   * @returns {object|null}
   */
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

  /**
   * Extract templates flagged for first-launch seeding and normalize their shape.
   * @param {object} catalog
   * @returns {Array<object>}
   */
  extractFirstLaunchSeedTemplates(catalog) {
    return (catalog.templates || [])
      .filter((item) => item?.seedOnFirstLaunch === true)
      .map((item) => this.mapCatalogTemplateToDbTemplate(item))
      .filter((item) => typeof item.name === 'string' && item.name.trim() && typeof item.prompt === 'string' && item.prompt.trim());
  }

  /**
   * Map catalog template fields to DB template input fields.
   * @param {object} item
   * @returns {object}
   */
  mapCatalogTemplateToDbTemplate(item) {
    return {
      name: item.name,
      prompt: item.prompt,
      templateHotkey: item.templateHotkey ?? item.template_hotkey ?? null,
      allowPreSendInput: item.allowPreSendInput ?? item.allow_pre_send_input ?? false,
      allowScreenshotInput: item.allowScreenshotInput ?? item.allow_screenshot_input ?? false,
      allowImageInput: item.allowImageInput ?? item.allow_image_input ?? false,
      allowPdfInput: item.allowPdfInput ?? item.allow_pdf_input ?? false,
      enableWebSearch: item.enableWebSearch ?? item.enable_web_search ?? false
    };
  }

  /**
   * Check if a template with the same name and prompt already exists.
   * @param {string} name
   * @param {string} prompt
   * @returns {boolean}
   */
  templateExistsByNameAndPrompt(name, prompt) {
    const row = this.db.prepare('SELECT 1 FROM templates WHERE name = ? AND prompt = ? LIMIT 1').get(name, prompt);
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
        LIMIT 1
      `).get(normalizedName, Number(excludeId));
      return Boolean(row);
    }

    const row = this.db.prepare(`
      SELECT 1
      FROM templates
      WHERE lower(trim(name)) = lower(trim(?))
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
      WHERE template_hotkey IS NULL OR TRIM(template_hotkey) = ''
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

  normalizeTemplateInput(template) {
    const explicitPreSendInput = template?.allowPreSendInput ?? template?.allow_pre_send_input;
    const hasLegacyImageInput = this.toDbBool(template?.allowImageInput ?? template?.allow_image_input) === 1;
    const hasLegacyPdfInput = this.toDbBool(template?.allowPdfInput ?? template?.allow_pdf_input) === 1;
    const legacyAttachmentInput = hasLegacyImageInput || hasLegacyPdfInput;
    const allowPreSendInput = explicitPreSendInput != null ? explicitPreSendInput : legacyAttachmentInput;

    return {
      template_hotkey: this.normalizeTemplateHotkey(template?.templateHotkey ?? template?.template_hotkey),
      allow_pre_send_input: this.toDbBool(allowPreSendInput),
      allow_screenshot_input: this.toDbBool(template?.allowScreenshotInput ?? template?.allow_screenshot_input),
      allow_image_input: this.toDbBool(template?.allowImageInput ?? template?.allow_image_input),
      allow_pdf_input: this.toDbBool(template?.allowPdfInput ?? template?.allow_pdf_input),
      enable_web_search: this.toDbBool(template?.enableWebSearch ?? template?.enable_web_search),
      reasoning_effort: template?.reasoningEffort !== undefined ? template.reasoningEffort : (template?.reasoning_effort !== undefined ? template.reasoning_effort : null)
    };
  }

  normalizeTemplateRow(template) {
    if (!template) return template;
    return {
      ...template,
      allow_pre_send_input: this.fromDbBool(template.allow_pre_send_input),
      allow_screenshot_input: this.fromDbBool(template.allow_screenshot_input),
      allow_image_input: this.fromDbBool(template.allow_image_input),
      allow_pdf_input: this.fromDbBool(template.allow_pdf_input),
      enable_web_search: this.fromDbBool(template.enable_web_search),
      templateHotkey: this.normalizeTemplateHotkey(template.template_hotkey),
      allowPreSendInput: this.fromDbBool(template.allow_pre_send_input),
      allowScreenshotInput: this.fromDbBool(template.allow_screenshot_input),
      allowImageInput: this.fromDbBool(template.allow_image_input),
      allowPdfInput: this.fromDbBool(template.allow_pdf_input),
      enableWebSearch: this.fromDbBool(template.enable_web_search),
      reasoningEffort: template.reasoning_effort !== undefined ? template.reasoning_effort : null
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
        model UNINDEXED,
        content='interactions',
        content_rowid='id',
        tokenize='unicode61'
      )
    `);
  }

  /**
   * Ensure insert trigger syncs interactions into FTS.
   * @returns {void}
   */
  ensureInteractionSearchInsertTrigger() {
    this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS interactions_fts_ai
      AFTER INSERT ON interactions
      BEGIN
        INSERT INTO interactions_fts(rowid, prompt_text, response_text, template_name, model)
        VALUES (NEW.id, COALESCE(NEW.prompt_text, ''), COALESCE(NEW.response_text, ''), COALESCE(NEW.template_name, ''), COALESCE(NEW.model, ''));
      END
    `);
  }

  /**
   * Ensure delete trigger removes deleted interactions from FTS.
   * @returns {void}
   */
  ensureInteractionSearchDeleteTrigger() {
    this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS interactions_fts_ad
      AFTER DELETE ON interactions
      BEGIN
        INSERT INTO interactions_fts(interactions_fts, rowid, prompt_text, response_text, template_name, model)
        VALUES('delete', OLD.id, COALESCE(OLD.prompt_text, ''), COALESCE(OLD.response_text, ''), COALESCE(OLD.template_name, ''), COALESCE(OLD.model, ''));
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
      CREATE TRIGGER IF NOT EXISTS interactions_fts_bu
      BEFORE UPDATE OF prompt_text, response_text, template_name, model ON interactions
      BEGIN
        INSERT INTO interactions_fts(interactions_fts, rowid, prompt_text, response_text, template_name, model)
        VALUES('delete', OLD.id, COALESCE(OLD.prompt_text, ''), COALESCE(OLD.response_text, ''), COALESCE(OLD.template_name, ''), COALESCE(OLD.model, ''));
      END
    `);

    // Create AFTER UPDATE trigger to insert the new index entries
    this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS interactions_fts_au
      AFTER UPDATE OF prompt_text, response_text, template_name, model ON interactions
      BEGIN
        INSERT INTO interactions_fts(rowid, prompt_text, response_text, template_name, model)
        VALUES (NEW.id, COALESCE(NEW.prompt_text, ''), COALESCE(NEW.response_text, ''), COALESCE(NEW.template_name, ''), COALESCE(NEW.model, ''));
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
}

module.exports = TemplateDatabase;
