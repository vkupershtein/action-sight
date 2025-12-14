const Database = require('better-sqlite3');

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
        chatbot TEXT NOT NULL DEFAULT 'chatgpt',
        auto_replace INTEGER NOT NULL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `;
    
    this.db.exec(createTableSQL);

    // Create a trigger to update updated_at timestamp
    const triggerSQL = `
      CREATE TRIGGER IF NOT EXISTS update_templates_timestamp 
      AFTER UPDATE ON templates
      BEGIN
        UPDATE templates SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
      END
    `;
    
    this.db.exec(triggerSQL);

    // Add sample template if database is empty
    const count = this.db.prepare('SELECT COUNT(*) as count FROM templates').get();
    if (count.count === 0) {
      this.addTemplate({
        name: 'Improve Text',
        prompt: 'Please improve the following text, making it more clear and professional:\n\n{{input}}',
        chatbot: 'chatgpt',
        auto_replace: 1
      });
      
      this.addTemplate({
        name: 'Translate to English',
        prompt: 'Translate the following text to English:\n\n{{input}}',
        chatbot: 'chatgpt',
        auto_replace: 1
      });
    }
  }

  getAllTemplates() {
    const stmt = this.db.prepare('SELECT * FROM templates ORDER BY created_at DESC');
    return stmt.all();
  }

  getTemplate(id) {
    const stmt = this.db.prepare('SELECT * FROM templates WHERE id = ?');
    return stmt.get(id);
  }

  addTemplate(template) {
    const stmt = this.db.prepare(`
      INSERT INTO templates (name, prompt, chatbot, auto_replace)
      VALUES (?, ?, ?, ?)
    `);
    
    const info = stmt.run(
      template.name,
      template.prompt,
      template.chatbot || 'chatgpt',
      template.auto_replace ? 1 : 0
    );
    
    return { id: info.lastInsertRowid, ...template };
  }

  updateTemplate(id, template) {
    const stmt = this.db.prepare(`
      UPDATE templates 
      SET name = ?, prompt = ?, chatbot = ?, auto_replace = ?
      WHERE id = ?
    `);
    
    stmt.run(
      template.name,
      template.prompt,
      template.chatbot || 'chatgpt',
      template.auto_replace ? 1 : 0,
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
}

module.exports = TemplateDatabase;
