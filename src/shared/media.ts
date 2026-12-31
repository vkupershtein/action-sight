export const GIF_MIME_TYPE = 'image/gif';

export const VIDEO_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska'
};

export const DEFAULT_INLINE_VIDEO_MAX_BYTES = 15 * 1024 * 1024;
export const DEFAULT_GEMINI_FILES_MAX_BYTES = 2 * 1024 * 1024 * 1024;
export const DEFAULT_STORED_VIDEO_COPY_MAX_BYTES = 25 * 1024 * 1024;
export const DEFAULT_OVERVIEW_FRAME_COUNT = 8;
export const DEFAULT_FRAME_MAX_DIMENSION = 1024;

export type VideoDeliveryMode = 'native-inline' | 'native-gemini-files' | 'keyframes-and-tools';

export interface MediaClassification {
  kind: 'gif' | 'video';
  mimeType: string;
}

const KNOWN_OPENROUTER_VIDEO_PREFIXES = [
  'google/gemini-',
  'qwen/qwen2.5-vl',
  'qwen/qwen3-vl',
  'qwen/qwen3-omni',
  'moonshotai/kimi-k2.5'
];

/**
 * Extract the lowercase file extension from a filename or path without Node path dependencies.
 * @param {string} filePath - File path or filename.
 * @returns {string}
 */
function getLowerMediaExtension(filePath: string): string {
  const base = filePath.replace(/\\/g, '/').split('/').pop() ?? '';
  const dotIndex = base.lastIndexOf('.');
  if (dotIndex <= 0 || dotIndex === base.length - 1) {
    return '';
  }
  return base.slice(dotIndex).toLowerCase();
}

/**
 * Classify a file path and optional MIME hint as GIF, video, or non-media.
 * @param {string} filePath - Local file path or filename.
 * @param {string} [hintedMimeType] - Optional MIME type hint.
 * @returns {MediaClassification | null}
 */
export function classifyMediaPath(
  filePath: string,
  hintedMimeType = ''
): MediaClassification | null {
  const ext = getLowerMediaExtension(filePath);
  const hinted = hintedMimeType.trim().toLowerCase();

  if (ext === '.gif' || hinted === GIF_MIME_TYPE) {
    return { kind: 'gif', mimeType: GIF_MIME_TYPE };
  }

  if (ext && VIDEO_MIME_BY_EXT[ext]) {
    return { kind: 'video', mimeType: VIDEO_MIME_BY_EXT[ext] };
  }

  if (hinted.startsWith('video/')) {
    return { kind: 'video', mimeType: hinted };
  }

  return null;
}

/**
 * Format a duration in seconds as M:SS or H:MM:SS.
 * @param {number} durationSec - Duration in seconds.
 * @returns {string}
 */
export function formatMediaDuration(durationSec: number): string {
  if (!Number.isFinite(durationSec) || durationSec < 0) {
    return '0:00';
  }
  const totalSeconds = Math.floor(durationSec);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const paddedSeconds = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${paddedSeconds}`;
  }
  return `${minutes}:${paddedSeconds}`;
}

/**
 * Normalize an optional collection of OpenRouter video-capable model IDs into a lowercase Set.
 * @param {ReadonlySet<string> | string[] | undefined} rawModels - Optional model ID collection.
 * @returns {Set<string>}
 */
function toLowerModelSet(rawModels?: ReadonlySet<string> | string[]): Set<string> {
  const set = new Set<string>();
  if (!rawModels) {
    return set;
  }
  for (const id of rawModels) {
    const trimmed = id.trim().toLowerCase();
    if (trimmed) {
      set.add(trimmed);
    }
  }
  return set;
}

/**
 * Determine whether a provider/model pair supports native video input.
 * @param {string} providerId - Active provider identifier.
 * @param {string} modelId - Active model identifier.
 * @param {ReadonlySet<string> | string[]} [openRouterVideoModels] - Optional cached OpenRouter video model IDs.
 * @returns {boolean}
 */
export function supportsNativeVideoModel(
  providerId: string,
  modelId: string,
  openRouterVideoModels?: ReadonlySet<string> | string[]
): boolean {
  const normalizedProvider = providerId.trim().toLowerCase();
  const normalizedModel = modelId.trim().toLowerCase();

  if (normalizedProvider === 'google' || normalizedModel.startsWith('google:')) {
    return true;
  }

  if (normalizedProvider === 'openrouter') {
    if (normalizedModel === 'provider:google') {
      return true;
    }
    const videoSet = toLowerModelSet(openRouterVideoModels);
    if (videoSet.size > 0 && videoSet.has(normalizedModel)) {
      return true;
    }
    if (videoSet.size === 0 || !normalizedModel.includes('/')) {
      return KNOWN_OPENROUTER_VIDEO_PREFIXES.some((prefix) => normalizedModel.startsWith(prefix));
    }
    return false;
  }

  return false;
}

/**
 * Choose how a video attachment should be delivered to the target model without rejecting large files.
 * @param {object} params - Delivery routing parameters.
 * @returns {VideoDeliveryMode}
 */
export function resolveVideoDeliveryMode(params: {
  providerId: string;
  modelId: string;
  sizeBytes: number;
  openRouterVideoModels?: ReadonlySet<string> | string[];
  inlineMaxBytes?: number;
}): VideoDeliveryMode {
  const inlineMax = typeof params.inlineMaxBytes === 'number' && params.inlineMaxBytes > 0
    ? params.inlineMaxBytes
    : DEFAULT_INLINE_VIDEO_MAX_BYTES;
  const nativeCapable = supportsNativeVideoModel(
    params.providerId,
    params.modelId,
    params.openRouterVideoModels
  );
  if (!nativeCapable) {
    return 'keyframes-and-tools';
  }

  const normalizedProvider = params.providerId.trim().toLowerCase();
  const normalizedModel = params.modelId.trim().toLowerCase();
  const isDirectGoogle = normalizedProvider === 'google' || normalizedModel.startsWith('google:');

  if (params.sizeBytes > 0 && params.sizeBytes <= inlineMax) {
    return 'native-inline';
  }

  if (isDirectGoogle && params.sizeBytes <= DEFAULT_GEMINI_FILES_MAX_BYTES) {
    return 'native-gemini-files';
  }

  return 'keyframes-and-tools';
}
