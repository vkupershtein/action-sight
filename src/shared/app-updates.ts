export const GITHUB_RELEASES_OWNER = 'vkupershtein';
export const GITHUB_RELEASES_REPO = 'action-sight';
export const GITHUB_RELEASES_PAGE_URL = `https://github.com/${GITHUB_RELEASES_OWNER}/${GITHUB_RELEASES_REPO}/releases`;
export const GITHUB_LATEST_RELEASE_API_URL = `https://api.github.com/repos/${GITHUB_RELEASES_OWNER}/${GITHUB_RELEASES_REPO}/releases/latest`;

export type AppUpdatePhase =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'error';

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

export interface AppUpdateState {
  phase: AppUpdatePhase;
  currentVersion: string;
  latestVersion: string | null;
  releaseTag: string | null;
  releaseName: string | null;
  releaseNotes: string | null;
  releaseUrl: string;
  publishedAt: string | null;
  canAutoUpdate: boolean;
  autoUpdateDisabledReason: string | null;
  lastCheckedAt: string | null;
  error: string | null;
}

const SEMVER_PATTERN = /^[vV]?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const NUMERIC_IDENTIFIER_PATTERN = /^\d+$/;

/**
 * Parse a semantic version string (with optional leading "v" prefix and prerelease label).
 * @param raw - Version string to parse.
 * @returns Parsed semantic version components, or null when invalid.
 */
export function parseSemver(raw: string): ParsedSemver | null {
  const trimmed = raw.trim();
  const match = SEMVER_PATTERN.exec(trimmed);
  if (!match) {
    return null;
  }

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }

  const prerelease = match[4] ? match[4].split('.').filter(Boolean) : [];
  return { major, minor, patch, prerelease };
}

/**
 * Compare two prerelease identifier arrays according to SemVer 2.0 precedence rules.
 * @param left - Left prerelease identifiers.
 * @param right - Right prerelease identifiers.
 * @returns Negative if left < right, positive if left > right, or 0 if equal.
 */
function comparePrerelease(left: string[], right: string[]): number {
  if (left.length === 0 && right.length === 0) {
    return 0;
  }
  if (left.length === 0) {
    return 1;
  }
  if (right.length === 0) {
    return -1;
  }

  const limit = Math.min(left.length, right.length);
  for (let index = 0; index < limit; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === b) {
      continue;
    }

    const aIsNumeric = NUMERIC_IDENTIFIER_PATTERN.test(a);
    const bIsNumeric = NUMERIC_IDENTIFIER_PATTERN.test(b);
    if (aIsNumeric && bIsNumeric) {
      const diff = Number(a) - Number(b);
      if (diff !== 0) {
        return diff < 0 ? -1 : 1;
      }
      continue;
    }
    if (aIsNumeric !== bIsNumeric) {
      return aIsNumeric ? -1 : 1;
    }
    return a < b ? -1 : 1;
  }

  if (left.length === right.length) {
    return 0;
  }
  return left.length < right.length ? -1 : 1;
}

/**
 * Compare two version strings using semantic versioning rules.
 * @param left - First version string.
 * @param right - Second version string.
 * @returns Negative if left < right, positive if left > right, or 0 if equal or unparseable.
 */
export function compareSemver(left: string, right: string): number {
  const parsedLeft = parseSemver(left);
  const parsedRight = parseSemver(right);
  if (!parsedLeft || !parsedRight) {
    return 0;
  }

  if (parsedLeft.major !== parsedRight.major) {
    return parsedLeft.major < parsedRight.major ? -1 : 1;
  }
  if (parsedLeft.minor !== parsedRight.minor) {
    return parsedLeft.minor < parsedRight.minor ? -1 : 1;
  }
  if (parsedLeft.patch !== parsedRight.patch) {
    return parsedLeft.patch < parsedRight.patch ? -1 : 1;
  }

  return comparePrerelease(parsedLeft.prerelease, parsedRight.prerelease);
}

/**
 * Determine whether a candidate release version is strictly newer than the currently installed version.
 * @param candidate - Release tag or version string from GitHub.
 * @param current - Installed application version string.
 * @returns True when candidate is a valid semver strictly greater than current.
 */
export function isNewerVersion(candidate: string, current: string): boolean {
  const parsedCandidate = parseSemver(candidate);
  const parsedCurrent = parseSemver(current);
  if (!parsedCandidate || !parsedCurrent) {
    return false;
  }
  return compareSemver(candidate, current) > 0;
}

/**
 * Create the initial idle AppUpdateState for a given installed version.
 * @param currentVersion - Installed application version string.
 * @returns Default AppUpdateState object.
 */
export function createInitialAppUpdateState(currentVersion: string): AppUpdateState {
  return {
    phase: 'idle',
    currentVersion,
    latestVersion: null,
    releaseTag: null,
    releaseName: null,
    releaseNotes: null,
    releaseUrl: GITHUB_RELEASES_PAGE_URL,
    publishedAt: null,
    canAutoUpdate: false,
    autoUpdateDisabledReason: null,
    lastCheckedAt: null,
    error: null
  };
}
