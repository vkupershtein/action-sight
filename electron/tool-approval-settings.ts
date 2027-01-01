import {
  DEFAULT_BLOCKED_FILE_PATTERNS,
  DEFAULT_TOOL_APPROVAL_SETTINGS,
  normalizeBlockedFilePatterns,
  type ToolApprovalSettings
} from '../src/shared/tool-runtime';

export interface ToolApprovalSettingsDbAdapter {
  getSetting: (key: string) => string | null | undefined;
  setSetting: (key: string, value: string) => unknown;
}

export const TOOL_APPROVAL_SETTINGS_KEYS = {
  AUTO_APPROVE_WRITES: 'tool_auto_approve_writes',
  BLOCKED_FILE_PATTERNS: 'tool_blocked_file_patterns'
} as const;

/**
 * Parse a persisted boolean setting string with a fallback default.
 * @param rawValue Raw setting value from SQLite.
 * @param fallback Default value when unset or invalid.
 * @returns Parsed boolean value.
 */
function parseBooleanSetting(rawValue: unknown, fallback: boolean): boolean {
  if (rawValue === 'true') return true;
  if (rawValue === 'false') return false;
  return fallback;
}

/**
 * Parse persisted blocked-file patterns JSON with fallback to safe defaults.
 * @param rawValue Raw setting value from SQLite.
 * @returns Normalized list of blocked-file patterns.
 */
function parseBlockedFilePatternsSetting(rawValue: unknown): string[] {
  if (typeof rawValue !== 'string' || !rawValue.trim()) {
    return [...DEFAULT_BLOCKED_FILE_PATTERNS];
  }
  try {
    const parsed = JSON.parse(rawValue) as unknown;
    if (!Array.isArray(parsed)) {
      return [...DEFAULT_BLOCKED_FILE_PATTERNS];
    }
    return normalizeBlockedFilePatterns(parsed);
  } catch {
    return [...DEFAULT_BLOCKED_FILE_PATTERNS];
  }
}

/**
 * Read the effective local tool-approval and blocked-file policy settings from storage.
 * @param db Database settings adapter.
 * @returns Current ToolApprovalSettings object.
 */
export function getToolApprovalSettings(db: ToolApprovalSettingsDbAdapter | null | undefined): ToolApprovalSettings {
  if (!db) {
    return {
      autoApproveWrites: DEFAULT_TOOL_APPROVAL_SETTINGS.autoApproveWrites,
      blockedFilePatterns: [...DEFAULT_BLOCKED_FILE_PATTERNS]
    };
  }
  return {
    autoApproveWrites: parseBooleanSetting(
      db.getSetting(TOOL_APPROVAL_SETTINGS_KEYS.AUTO_APPROVE_WRITES),
      DEFAULT_TOOL_APPROVAL_SETTINGS.autoApproveWrites
    ),
    blockedFilePatterns: parseBlockedFilePatternsSetting(
      db.getSetting(TOOL_APPROVAL_SETTINGS_KEYS.BLOCKED_FILE_PATTERNS)
    )
  };
}

/**
 * Persist partial updates to local tool-approval settings.
 * @param db Database settings adapter.
 * @param patch Partial settings update containing autoApproveWrites and/or blockedFilePatterns.
 * @returns Operation result with updated settings.
 */
export function setToolApprovalSettings(
  db: ToolApprovalSettingsDbAdapter | null | undefined,
  patch: { autoApproveWrites?: unknown; blockedFilePatterns?: unknown } = {}
): { success: true; settings: ToolApprovalSettings } {
  if (typeof patch.autoApproveWrites === 'boolean') {
    db?.setSetting(
      TOOL_APPROVAL_SETTINGS_KEYS.AUTO_APPROVE_WRITES,
      patch.autoApproveWrites ? 'true' : 'false'
    );
  }
  if (Array.isArray(patch.blockedFilePatterns) || typeof patch.blockedFilePatterns === 'string') {
    const normalized = normalizeBlockedFilePatterns(patch.blockedFilePatterns);
    db?.setSetting(
      TOOL_APPROVAL_SETTINGS_KEYS.BLOCKED_FILE_PATTERNS,
      JSON.stringify(normalized)
    );
  }
  return {
    success: true,
    settings: getToolApprovalSettings(db)
  };
}

/**
 * Reset blocked-file patterns to the built-in safe defaults.
 * @param db Database settings adapter.
 * @returns Operation result with updated settings.
 */
export function resetBlockedFilePatterns(
  db: ToolApprovalSettingsDbAdapter | null | undefined
): { success: true; settings: ToolApprovalSettings } {
  db?.setSetting(
    TOOL_APPROVAL_SETTINGS_KEYS.BLOCKED_FILE_PATTERNS,
    JSON.stringify([...DEFAULT_BLOCKED_FILE_PATTERNS])
  );
  return {
    success: true,
    settings: getToolApprovalSettings(db)
  };
}
