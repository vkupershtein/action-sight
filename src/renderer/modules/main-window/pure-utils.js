import { formatHotkeyForDisplay } from '../utils.js';

/**
 * Normalize one template id from unknown value.
 * @param {unknown} value
 * @returns {number|null}
 */
export function toTemplateId(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return numeric;
}

/**
 * Check whether two dates share the same calendar day.
 * @param {Date} left
 * @param {Date} right
 * @returns {boolean}
 */
export function isSameCalendarDay(left, right) {
  return (
    left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate()
  );
}

/**
 * Format one history timestamp for compact rail metadata.
 * @param {string} value
 * @returns {string}
 */
export function formatHistoryRailTimestamp(value) {
  const timestamp = Date.parse(value || '');
  if (!Number.isFinite(timestamp)) return '';

  const date = new Date(timestamp);
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);

  if (isSameCalendarDay(date, now)) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (isSameCalendarDay(date, yesterday)) return 'Yesterday';

  const ageInDays = Math.floor(
    (
      Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
      - Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
    ) / 86400000
  );
  if (ageInDays >= 0 && ageInDays < 7) return date.toLocaleDateString([], { weekday: 'short' });
  if (date.getFullYear() === now.getFullYear()) return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return date.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * Normalize one template object from IPC.
 * @param {object} template
 * @returns {object}
 */
export function normalizeTemplate(template) {
  return {
    ...template,
    id: Number(template.id),
    allowPreSendInput: Boolean(template.allowPreSendInput ?? template.allow_pre_send_input),
    allowScreenshotInput: Boolean(template.allowScreenshotInput ?? template.allow_screenshot_input),
    enableWebSearch: Boolean(template.enableWebSearch ?? template.enable_web_search),
    enableWebFetch: Boolean(template.enableWebFetch ?? template.enable_web_fetch)
  };
}

/**
 * Normalize one raw feature key into canonical id.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeToolFeatureId(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return '';
  if (raw === 'chat' || raw === 'allowpresendinput' || raw === 'allow_pre_send_input') return 'chat';
  if (raw === 'screenshot' || raw === 'allowscreenshotinput' || raw === 'allow_screenshot_input') return 'screenshot';
  if (raw === 'websearch' || raw === 'web_search' || raw === 'enablewebsearch' || raw === 'enable_web_search') return 'web_search';
  if (raw === 'webfetch' || raw === 'web_fetch' || raw === 'enablewebfetch' || raw === 'enable_web_fetch') return 'web_fetch';
  if (raw === 'shortcut' || raw === 'hotkey' || raw === 'templatehotkey' || raw === 'template_hotkey') return 'shortcut';
  return '';
}

/**
 * Extract display-ready shortcut label for one tool.
 * @param {object} tool
 * @returns {string}
 */
export function getToolShortcutLabel(tool) {
  const hotkey = String(tool?.templateHotkey ?? tool?.template_hotkey ?? '').trim();
  if (!hotkey) return '';
  const formatted = formatHotkeyForDisplay(hotkey).trim();
  if (!formatted) return '';
  const isValid = /^[A-Za-z0-9]+(?:\+[A-Za-z0-9]+)*$/.test(formatted);
  return isValid ? formatted : '';
}

/**
 * Resolve one normalized supported-features id set from tool metadata.
 * @param {object} tool
 * @returns {Set<string>}
 */
export function getSupportedToolFeatures(tool) {
  const features = new Set();
  if (!tool || typeof tool !== 'object') return features;

  const explicitFeatures = Array.isArray(tool.supportedFeatures)
    ? tool.supportedFeatures
    : (Array.isArray(tool.supported_features) ? tool.supported_features : []);
  explicitFeatures.forEach((feature) => {
    const normalized = normalizeToolFeatureId(feature);
    if (normalized) features.add(normalized);
  });

  if (tool.allowPreSendInput ?? tool.allow_pre_send_input) features.add('chat');
  if (tool.allowScreenshotInput ?? tool.allow_screenshot_input) features.add('screenshot');
  if (tool.enableWebSearch ?? tool.enable_web_search) features.add('web_search');
  if (tool.enableWebFetch ?? tool.enable_web_fetch) features.add('web_fetch');
  if (getToolShortcutLabel(tool)) features.add('shortcut');

  return features;
}

/**
 * Normalize one message input value.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeMessageContent(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Convert message models into LLM request messages.
 * @param {Array<{role: string, content: string}>} messages
 * @returns {Array<{role: string, content: string}>}
 */
export function toRequestMessages(messages) {
  return (Array.isArray(messages) ? messages : []).map((item) => ({
    role: item?.role === 'assistant' ? 'assistant' : 'user',
    content: String(item?.content || '')
  }));
}

/**
 * Create random conversation id.
 * @param {Window} windowRef
 * @returns {string}
 */
export function createConversationId(windowRef) {
  if (windowRef?.crypto && typeof windowRef.crypto.randomUUID === 'function') return windowRef.crypto.randomUUID();
  return `conversation-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * Format one timestamp into short time label.
 * @param {string} iso
 * @returns {string}
 */
export function formatTimeLabel(iso) {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/**
 * Check if template/tool represents the built-in Chat action.
 * @param {object} tool
 * @returns {boolean}
 */
export function isChatTool(tool) {
  if (!tool || typeof tool !== 'object') return false;
  const nameMatch = String(tool.name || '').trim().toLowerCase() === 'chat';
  const syncIdMatch = String(tool.sync_id || '').trim().toLowerCase() === 'chat-basic';
  return nameMatch || syncIdMatch;
}

/**
 * Get default tool id (if pinned) or Chat action id or first template id as fallback.
 * @param {Array<object>} templates
 * @param {number|null} defaultTemplateId
 * @returns {number|null}
 */
export function getDefaultOrChatToolId(templates, defaultTemplateId) {
  if (!Array.isArray(templates) || templates.length === 0) return null;
  const pinnedId = Number(defaultTemplateId);
  if (Number.isFinite(pinnedId) && pinnedId > 0 && templates.some((t) => Number(t.id) === pinnedId)) {
    return pinnedId;
  }
  const chatTool = templates.find((t) => isChatTool(t));
  if (chatTool && Number.isFinite(Number(chatTool.id)) && Number(chatTool.id) > 0) {
    return Number(chatTool.id);
  }
  const firstId = Number(templates[0]?.id);
  return Number.isFinite(firstId) && firstId > 0 ? firstId : null;
}

/**
 * Build sidebar tool order with pinned tools first, followed by Chat action, then remaining actions.
 * @param {Array<object>} templates
 * @param {number|null} defaultTemplateId
 * @returns {Array<object>}
 */
export function getOrderedToolsForSidebar(templates, defaultTemplateId) {
  if (!Array.isArray(templates) || templates.length === 0) return [];
  const pinnedId = Number(defaultTemplateId);
  const hasPinned = Number.isFinite(pinnedId) && pinnedId > 0;

  const pinnedTools = hasPinned ? templates.filter((tool) => Number(tool.id) === pinnedId) : [];
  const unpinnedTools = hasPinned ? templates.filter((tool) => Number(tool.id) !== pinnedId) : [...templates];

  const chatTools = unpinnedTools.filter((tool) => isChatTool(tool));
  const otherTools = unpinnedTools.filter((tool) => !isChatTool(tool));

  return [...pinnedTools, ...chatTools, ...otherTools];
}
