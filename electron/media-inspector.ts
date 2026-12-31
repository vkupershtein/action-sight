import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import ffmpegStatic from 'ffmpeg-static';

const execFileAsync = promisify(execFile);

const MAX_FFMPEG_BUFFER_BYTES = 10 * 1024 * 1024;
const DEFAULT_FRAME_MAX_DIMENSION = 1024;
const DEFAULT_BACKOFF_OFFSETS = [0, 0.05, 0.2, 0.5, 1.0];

export const GEMINI_FILES_UPLOAD_URL = 'https://generativelanguage.googleapis.com/upload/v1beta/files';
export const GEMINI_FILES_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

export interface GifMetadata {
  width: number;
  height: number;
  frameCount: number;
  durationSec: number;
  isAnimated: boolean;
}

export interface VideoMetadata {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  videoCodec?: string;
  audioCodec?: string;
}

export interface ExtractedFrame {
  timestampSec: number;
  width: number;
  height: number;
  mimeType: 'image/jpeg';
  buffer: Buffer;
}

export interface AudioChunk {
  startSec: number;
  endSec: number;
  buffer: Buffer;
  mimeType: string;
  format: 'mp3' | 'wav' | 'ogg';
}

export interface ExtractedAudioChunksResult {
  chunks: AudioChunk[];
  cleanup: () => void;
}

export interface GeminiUploadedFile {
  name: string;
  uri: string;
  expiresAt: number;
}

export interface MediaInspectorDeps {
  fsImpl?: typeof fs;
  ffmpegPath?: string;
  execFileFn?: (file: string, args: string[], options: { maxBuffer: number }) => Promise<{ stdout: string; stderr: string }>;
}

/**
 * Resolve the ffmpeg executable path across environment overrides, packaged resources, and ffmpeg-static.
 * @param {string} [overridePath] - Optional explicit ffmpeg executable path.
 * @returns {string}
 */
export function getFfmpegPath(overridePath?: string): string {
  if (overridePath && overridePath.trim()) {
    return overridePath.trim();
  }
  const envPath = process.env.FFMPEG_PATH?.trim();
  if (envPath) {
    return envPath;
  }
  const binaryName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) {
    const resourceCandidate = path.join(resourcesPath, binaryName);
    if (fs.existsSync(resourceCandidate)) {
      return resourceCandidate;
    }
  }
  if (typeof ffmpegStatic === 'string' && ffmpegStatic.length > 0) {
    const unpackedCandidate = ffmpegStatic.replace('app.asar', 'app.asar.unpacked');
    if (fs.existsSync(unpackedCandidate)) {
      return unpackedCandidate;
    }
    if (fs.existsSync(ffmpegStatic)) {
      return ffmpegStatic;
    }
  }
  return 'ffmpeg';
}

/**
 * Run ffmpeg with arguments, always capturing stdout and stderr even on non-zero exit codes.
 * @param {string[]} args - CLI arguments passed to ffmpeg.
 * @param {MediaInspectorDeps} [deps] - Optional injected dependencies.
 * @returns {Promise<{ stdout: string; stderr: string; exitCode: number }>}
 */
async function runFfmpeg(
  args: string[],
  deps?: MediaInspectorDeps
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const ffmpegExe = getFfmpegPath(deps?.ffmpegPath);
  const runner = deps?.execFileFn ?? ((file, cmdArgs, opts) => execFileAsync(file, cmdArgs, opts));
  try {
    const res = await runner(ffmpegExe, args, { maxBuffer: MAX_FFMPEG_BUFFER_BYTES });
    return { stdout: res.stdout, stderr: res.stderr, exitCode: 0 };
  } catch (error) {
    const errObj = error as { stdout?: string; stderr?: string; code?: number | string; message?: string };
    return {
      stdout: typeof errObj.stdout === 'string' ? errObj.stdout : '',
      stderr: typeof errObj.stderr === 'string' ? errObj.stderr : (errObj.message ?? ''),
      exitCode: typeof errObj.code === 'number' ? errObj.code : 1
    };
  }
}

/**
 * Skip a sequence of GIF data sub-blocks starting at the first sub-block length byte.
 * @param {Buffer} buffer - Raw GIF binary buffer.
 * @param {number} startOffset - Byte offset of the first sub-block length byte.
 * @returns {number} Offset immediately after the terminating zero byte.
 */
function skipGifSubBlocks(buffer: Buffer, startOffset: number): number {
  let offset = startOffset;
  while (offset < buffer.length) {
    const blockSize = buffer[offset];
    offset += 1;
    if (blockSize === 0) {
      return offset;
    }
    offset += blockSize;
  }
  return buffer.length;
}

/**
 * Inspect a GIF87a/GIF89a binary buffer to read dimensions, frame count, and animation duration.
 * @param {Buffer} buffer - Raw GIF file bytes.
 * @returns {GifMetadata}
 */
export function inspectGifBuffer(buffer: Buffer): GifMetadata {
  if (buffer.length < 14) {
    throw new Error('GIF file is corrupt or truncated.');
  }
  const header = buffer.subarray(0, 6).toString('ascii');
  if (header !== 'GIF87a' && header !== 'GIF89a') {
    throw new Error('File is not a valid GIF image.');
  }

  const width = buffer.readUInt16LE(6);
  const height = buffer.readUInt16LE(8);
  if (width <= 0 || height <= 0) {
    throw new Error('GIF file has invalid dimensions.');
  }

  const packed = buffer[10];
  let offset = 13;
  if ((packed & 0x80) !== 0) {
    const gctSize = 3 * (1 << ((packed & 0x07) + 1));
    offset += gctSize;
  }

  let frameCount = 0;
  let totalDelayCs = 0;
  let pendingDelayCs = 0;

  while (offset < buffer.length) {
    const introducer = buffer[offset];
    offset += 1;

    if (introducer === 0x3b) {
      break;
    }

    if (introducer === 0x21) {
      if (offset >= buffer.length) {
        break;
      }
      const label = buffer[offset];
      offset += 1;
      if (label === 0xf9 && offset + 5 <= buffer.length) {
        const blockSize = buffer[offset];
        if (blockSize >= 4 && offset + 4 < buffer.length) {
          pendingDelayCs = buffer.readUInt16LE(offset + 2);
        }
        offset = skipGifSubBlocks(buffer, offset);
      } else {
        offset = skipGifSubBlocks(buffer, offset);
      }
      continue;
    }

    if (introducer === 0x2c) {
      if (offset + 9 > buffer.length) {
        break;
      }
      const imgPacked = buffer[offset + 8];
      offset += 9;
      if ((imgPacked & 0x80) !== 0) {
        const lctSize = 3 * (1 << ((imgPacked & 0x07) + 1));
        offset += lctSize;
      }
      if (offset >= buffer.length) {
        break;
      }
      offset += 1;
      offset = skipGifSubBlocks(buffer, offset);
      frameCount += 1;
      totalDelayCs += pendingDelayCs > 0 ? pendingDelayCs : 10;
      pendingDelayCs = 0;
      continue;
    }

    break;
  }

  const resolvedFrames = Math.max(1, frameCount);
  const isAnimated = resolvedFrames > 1;
  const durationSec = isAnimated ? Number((totalDelayCs / 100).toFixed(2)) : 0;

  return {
    width,
    height,
    frameCount: resolvedFrames,
    durationSec,
    isAnimated
  };
}

/**
 * Inspect a local GIF file on disk using the pure-TypeScript binary parser.
 * @param {string} filePath - Local path to the GIF file.
 * @param {typeof fs} [fsImpl] - Optional filesystem implementation.
 * @returns {GifMetadata}
 */
export function inspectGifFile(filePath: string, fsImpl: typeof fs = fs): GifMetadata {
  const buffer = fsImpl.readFileSync(filePath);
  return inspectGifBuffer(buffer);
}

/**
 * Parse JPEG SOF markers from a buffer to extract pixel dimensions.
 * @param {Buffer} buffer - Raw JPEG bytes.
 * @returns {{ width: number; height: number }}
 */
export function readJpegDimensions(buffer: Buffer): { width: number; height: number } {
  let offset = 2;
  while (offset + 8 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1];
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2 || marker === 0xc3) {
      return {
        height: buffer.readUInt16BE(offset + 5),
        width: buffer.readUInt16BE(offset + 7)
      };
    }
    if (offset + 4 > buffer.length) {
      break;
    }
    const segmentLen = buffer.readUInt16BE(offset + 2);
    if (segmentLen < 2) {
      break;
    }
    offset += 2 + segmentLen;
  }
  return { width: 0, height: 0 };
}

/**
 * Parse ffmpeg probe stderr output into structured video metadata.
 * @param {string} stderr - Raw ffmpeg stderr text from `ffmpeg -hide_banner -i <file>`.
 * @returns {VideoMetadata}
 */
export function parseFfmpegProbeOutput(stderr: string): VideoMetadata {
  const durMatch = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  let durationSec = 0;
  if (durMatch) {
    durationSec = Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + Number(durMatch[3]);
  }

  const videoLineMatch = stderr.match(/Stream #[^\n]*Video:\s*([^\n]+)/i);
  const videoLine = videoLineMatch?.[1] ?? '';
  const videoCodecMatch = videoLine.match(/^([a-zA-Z0-9_.-]+)/);
  const dimMatch = videoLine.match(/\b(\d{2,5})x(\d{2,5})\b/);
  const fpsMatch = videoLine.match(/(\d+(?:\.\d+)?)\s*(?:fps|tbr)/);

  const audioLineMatch = stderr.match(/Stream #[^\n]*Audio:\s*([^\n]+)/i);
  const audioLine = audioLineMatch?.[1] ?? '';
  const audioCodecMatch = audioLine.match(/^([a-zA-Z0-9_.-]+)/);

  return {
    durationSec: Number(durationSec.toFixed(3)),
    width: dimMatch ? Number(dimMatch[1]) : 0,
    height: dimMatch ? Number(dimMatch[2]) : 0,
    fps: fpsMatch ? Number(fpsMatch[1]) : 30,
    hasAudio: Boolean(audioLineMatch),
    ...(videoCodecMatch ? { videoCodec: videoCodecMatch[1] } : {}),
    ...(audioCodecMatch ? { audioCodec: audioCodecMatch[1] } : {})
  };
}

/**
 * Probe a video file on disk using ffmpeg without loading the video into memory.
 * @param {string} filePath - Local video file path.
 * @param {MediaInspectorDeps} [deps] - Optional injected dependencies.
 * @returns {Promise<VideoMetadata>}
 */
export async function probeVideoFile(
  filePath: string,
  deps?: MediaInspectorDeps
): Promise<VideoMetadata> {
  const res = await runFfmpeg(['-hide_banner', '-i', filePath], deps);
  const meta = parseFfmpegProbeOutput(res.stderr);
  if (meta.width <= 0 || meta.height <= 0) {
    throw new Error('Could not read video stream. The file may be corrupt or unsupported.');
  }
  if (meta.durationSec <= 0) {
    throw new Error('Could not determine video duration. The file may be corrupt or incomplete.');
  }
  return meta;
}

/**
 * Compute evenly spaced timestamps across a video duration while avoiding edge fade frames.
 * @param {number} durationSec - Total video duration in seconds.
 * @param {number} maxFrames - Desired maximum frame count.
 * @returns {number[]}
 */
export function computeEvenTimestamps(durationSec: number, maxFrames: number): number[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0 || maxFrames <= 0) {
    return [0];
  }
  if (maxFrames === 1) {
    return [Number(Math.min(1, durationSec * 0.1).toFixed(2))];
  }
  if (durationSec <= 0.5) {
    return [0];
  }
  const start = durationSec * 0.05;
  const end = durationSec * 0.95;
  const span = Math.max(0.01, end - start);
  const seen = new Set<number>();
  const timestamps: number[] = [];

  for (let i = 0; i < maxFrames; i += 1) {
    const raw = maxFrames === 1 ? start : start + (span * i) / (maxFrames - 1);
    const rounded = Number(Math.max(0, Math.min(durationSec - 0.05, raw)).toFixed(2));
    if (!seen.has(rounded)) {
      seen.add(rounded);
      timestamps.push(rounded);
    }
  }

  return timestamps.length > 0 ? timestamps : [0];
}

/**
 * Build an ffmpeg scale filter that caps the longest edge while preserving aspect ratio and even dimensions.
 * @param {number} maxDimension - Maximum width or height in pixels.
 * @returns {string}
 */
function buildScaleFilter(maxDimension: number): string {
  const cap = Math.max(64, Math.floor(maxDimension));
  return `scale='if(gte(iw,ih),min(${cap},iw),-2)':'if(gte(iw,ih),-2,min(${cap},ih))'`;
}

/**
 * Extract a single JPEG frame from a video or GIF file near the requested timestamp.
 * @param {string} filePath - Local media file path.
 * @param {number} timestampSec - Desired timestamp in seconds.
 * @param {{ maxDimension?: number; durationSec?: number; deps?: MediaInspectorDeps }} [options] - Scaling and timing options.
 * @returns {Promise<ExtractedFrame>}
 */
export async function extractVideoFrame(
  filePath: string,
  timestampSec: number,
  options?: { maxDimension?: number; durationSec?: number; deps?: MediaInspectorDeps }
): Promise<ExtractedFrame> {
  const fsImpl = options?.deps?.fsImpl ?? fs;
  const maxDim = options?.maxDimension ?? DEFAULT_FRAME_MAX_DIMENSION;
  const durationLimit = options?.durationSec;
  const targetTs = Math.max(
    0,
    typeof durationLimit === 'number' && durationLimit > 0
      ? Math.min(durationLimit, timestampSec)
      : timestampSec
  );

  const workDir = fsImpl.mkdtempSync(path.join(os.tmpdir(), 'actionsight-frame-'));
  const outPath = path.join(workDir, 'frame.jpg');
  const scaleFilter = buildScaleFilter(maxDim);
  const tried = new Set<number>();

  try {
    for (const offset of DEFAULT_BACKOFF_OFFSETS) {
      const candidateTs = Number(Math.max(0, targetTs - offset).toFixed(3));
      if (tried.has(candidateTs)) {
        continue;
      }
      tried.add(candidateTs);

      await runFfmpeg(
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-ss',
          candidateTs.toFixed(3),
          '-i',
          filePath,
          '-frames:v',
          '1',
          '-vf',
          scaleFilter,
          '-q:v',
          '3',
          outPath
        ],
        options?.deps
      );

      if (fsImpl.existsSync(outPath)) {
        const buffer = fsImpl.readFileSync(outPath);
        if (buffer.length > 0) {
          const dims = readJpegDimensions(buffer);
          return {
            timestampSec: candidateTs,
            width: dims.width,
            height: dims.height,
            mimeType: 'image/jpeg',
            buffer
          };
        }
      }
    }

    throw new Error(`Could not extract frame at ${targetTs.toFixed(2)}s from media file.`);
  } finally {
    fsImpl.rmSync(workDir, { recursive: true, force: true });
  }
}

/**
 * Extract multiple JPEG frames from a video file at the specified timestamps.
 * @param {string} filePath - Local video file path.
 * @param {number[]} timestampsSec - Ordered timestamps in seconds.
 * @param {{ maxDimension?: number; durationSec?: number; deps?: MediaInspectorDeps }} [options] - Scaling and duration bounds.
 * @returns {Promise<ExtractedFrame[]>}
 */
export async function extractVideoFrames(
  filePath: string,
  timestampsSec: number[],
  options?: { maxDimension?: number; durationSec?: number; deps?: MediaInspectorDeps }
): Promise<ExtractedFrame[]> {
  const frames: ExtractedFrame[] = [];
  const seen = new Set<number>();
  for (const rawTs of timestampsSec) {
    if (!Number.isFinite(rawTs) || rawTs < 0) {
      continue;
    }
    const frame = await extractVideoFrame(filePath, rawTs, options);
    const key = Math.round(frame.timestampSec * 100);
    if (!seen.has(key)) {
      seen.add(key);
      frames.push(frame);
    }
  }
  return frames;
}

/**
 * Extract evenly spaced composited JPEG frames from a GIF file using ffmpeg.
 * @param {string} filePath - Local GIF file path.
 * @param {number} maxFrames - Maximum number of frames to extract.
 * @param {{ maxDimension?: number; durationSec?: number; deps?: MediaInspectorDeps }} [options] - Extraction options.
 * @returns {Promise<ExtractedFrame[]>}
 */
export async function extractGifFrames(
  filePath: string,
  maxFrames: number,
  options?: { maxDimension?: number; durationSec?: number; deps?: MediaInspectorDeps }
): Promise<ExtractedFrame[]> {
  const fsImpl = options?.deps?.fsImpl ?? fs;
  const duration = options?.durationSec ?? inspectGifFile(filePath, fsImpl).durationSec;
  if (duration <= 0 || maxFrames <= 1) {
    return [await extractVideoFrame(filePath, 0, { ...options, durationSec: duration })];
  }
  const timestamps = computeEvenTimestamps(duration, maxFrames);
  return extractVideoFrames(filePath, timestamps, { ...options, durationSec: duration });
}

/**
 * Detect silence intervals inside an audio/video file for natural chunk boundaries.
 * @param {string} filePath - Local media file path.
 * @param {MediaInspectorDeps} [deps] - Optional injected dependencies.
 * @returns {Promise<Array<[number, number]>>}
 */
export async function detectSilenceIntervals(
  filePath: string,
  deps?: MediaInspectorDeps
): Promise<Array<[number, number]>> {
  const res = await runFfmpeg(
    [
      '-hide_banner',
      '-i',
      filePath,
      '-vn',
      '-af',
      'silencedetect=noise=-30dB:d=0.3',
      '-f',
      'null',
      '-'
    ],
    deps
  );
  const starts: number[] = [];
  const ends: number[] = [];
  for (const match of res.stderr.matchAll(/silence_start:\s*([0-9.]+)/g)) {
    starts.push(Number(match[1]));
  }
  for (const match of res.stderr.matchAll(/silence_end:\s*([0-9.]+)/g)) {
    ends.push(Number(match[1]));
  }
  const intervals: Array<[number, number]> = [];
  const count = Math.min(starts.length, ends.length);
  for (let i = 0; i < count; i += 1) {
    if (ends[i] > starts[i]) {
      intervals.push([starts[i], ends[i]]);
    }
  }
  return intervals;
}

/**
 * Split a total duration into chunk ranges no longer than maxChunkSec, preferring silence midpoints.
 * @param {number} totalDurationSec - Total media duration in seconds.
 * @param {Array<[number, number]>} silenceIntervals - Detected silence ranges.
 * @param {number} maxChunkSec - Maximum chunk duration in seconds.
 * @returns {Array<{ startSec: number; endSec: number }>}
 */
export function calculateAudioChunkBoundaries(
  totalDurationSec: number,
  silenceIntervals: Array<[number, number]>,
  maxChunkSec: number
): Array<{ startSec: number; endSec: number }> {
  if (!Number.isFinite(totalDurationSec) || totalDurationSec <= 0) {
    return [{ startSec: 0, endSec: 0 }];
  }
  if (totalDurationSec <= maxChunkSec) {
    return [{ startSec: 0, endSec: Number(totalDurationSec.toFixed(2)) }];
  }

  const boundaries: Array<{ startSec: number; endSec: number }> = [];
  let cursor = 0;

  while (cursor < totalDurationSec) {
    const remaining = totalDurationSec - cursor;
    if (remaining <= maxChunkSec) {
      boundaries.push({
        startSec: Number(cursor.toFixed(2)),
        endSec: Number(totalDurationSec.toFixed(2))
      });
      break;
    }

    const idealEnd = cursor + maxChunkSec;
    const minWindow = cursor + Math.max(1, maxChunkSec * 0.65);
    let bestSplit = idealEnd;

    const candidates = silenceIntervals
      .map(([start, end]) => (start + end) / 2)
      .filter((mid) => mid >= minWindow && mid <= idealEnd);
    if (candidates.length > 0) {
      bestSplit = candidates[candidates.length - 1];
    }

    boundaries.push({
      startSec: Number(cursor.toFixed(2)),
      endSec: Number(bestSplit.toFixed(2))
    });
    cursor = bestSplit;
  }

  return boundaries;
}

/**
 * Return ffmpeg codec arguments and MIME type for a requested compact transcription format.
 * @param {'mp3' | 'wav' | 'ogg'} format - Target audio format.
 * @returns {{ codecArgs: string[]; mimeType: string; ext: string }}
 */
function getAudioFormatConfig(format: 'mp3' | 'wav' | 'ogg'): {
  codecArgs: string[];
  mimeType: string;
  ext: string;
} {
  if (format === 'wav') {
    return {
      codecArgs: ['-acodec', 'pcm_s16le', '-ar', '16000', '-ac', '1'],
      mimeType: 'audio/wav',
      ext: '.wav'
    };
  }
  if (format === 'ogg') {
    return {
      codecArgs: ['-acodec', 'libopus', '-b:a', '32k', '-ar', '16000', '-ac', '1'],
      mimeType: 'audio/ogg',
      ext: '.ogg'
    };
  }
  return {
    codecArgs: ['-acodec', 'libmp3lame', '-b:a', '64k', '-ar', '16000', '-ac', '1'],
    mimeType: 'audio/mpeg',
    ext: '.mp3'
  };
}

/**
 * Extract chunked 16 kHz mono audio from a video file for transcription without duration limits.
 * @param {string} filePath - Local video file path.
 * @param {{ format: 'mp3' | 'wav' | 'ogg'; maxChunkDurationSec: number; totalDurationSec?: number; deps?: MediaInspectorDeps }} options - Extraction settings.
 * @returns {Promise<ExtractedAudioChunksResult>}
 */
export async function extractAudioChunks(
  filePath: string,
  options: {
    format: 'mp3' | 'wav' | 'ogg';
    maxChunkDurationSec: number;
    totalDurationSec?: number;
    deps?: MediaInspectorDeps;
  }
): Promise<ExtractedAudioChunksResult> {
  const fsImpl = options.deps?.fsImpl ?? fs;
  const totalDuration = options.totalDurationSec ?? (await probeVideoFile(filePath, options.deps)).durationSec;
  const silenceIntervals = totalDuration > options.maxChunkDurationSec
    ? await detectSilenceIntervals(filePath, options.deps)
    : [];
  const boundaries = calculateAudioChunkBoundaries(totalDuration, silenceIntervals, options.maxChunkDurationSec);
  const workDir = fsImpl.mkdtempSync(path.join(os.tmpdir(), 'actionsight-audio-'));
  const config = getAudioFormatConfig(options.format);
  const chunks: AudioChunk[] = [];

  const cleanup = (): void => {
    fsImpl.rmSync(workDir, { recursive: true, force: true });
  };

  try {
    for (let i = 0; i < boundaries.length; i += 1) {
      const bound = boundaries[i];
      const duration = Math.max(0.1, bound.endSec - bound.startSec);
      const outPath = path.join(workDir, `chunk-${i}${config.ext}`);
      const res = await runFfmpeg(
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-ss',
          bound.startSec.toFixed(3),
          '-i',
          filePath,
          '-t',
          duration.toFixed(3),
          '-vn',
          ...config.codecArgs,
          outPath
        ],
        options.deps
      );

      if (!fsImpl.existsSync(outPath)) {
        throw new Error(`Audio extraction failed: ${res.stderr.trim() || 'no output produced'}`);
      }
      const buffer = fsImpl.readFileSync(outPath);
      if (buffer.length > 0) {
        chunks.push({
          startSec: bound.startSec,
          endSec: bound.endSec,
          buffer,
          mimeType: config.mimeType,
          format: options.format
        });
      }
    }

    return { chunks, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

/**
 * Transcode an in-memory audio buffer (e.g., mic WebM) into a compact 16 kHz mono format via ffmpeg.
 * @param {Buffer} inputBuffer - Raw input audio bytes.
 * @param {string} inputExt - Input extension including dot (e.g., '.webm').
 * @param {'mp3' | 'wav' | 'ogg'} targetFormat - Desired output format.
 * @param {MediaInspectorDeps} [deps] - Optional injected dependencies.
 * @returns {Promise<{ buffer: Buffer; mimeType: string; format: 'mp3' | 'wav' | 'ogg' }>}
 */
export async function transcodeAudioBuffer(
  inputBuffer: Buffer,
  inputExt: string,
  targetFormat: 'mp3' | 'wav' | 'ogg',
  deps?: MediaInspectorDeps
): Promise<{ buffer: Buffer; mimeType: string; format: 'mp3' | 'wav' | 'ogg' }> {
  const fsImpl = deps?.fsImpl ?? fs;
  const workDir = fsImpl.mkdtempSync(path.join(os.tmpdir(), 'actionsight-transcode-'));
  const safeExt = inputExt.startsWith('.') ? inputExt : `.${inputExt}`;
  const inPath = path.join(workDir, `input${safeExt}`);
  const config = getAudioFormatConfig(targetFormat);
  const outPath = path.join(workDir, `output${config.ext}`);

  try {
    fsImpl.writeFileSync(inPath, inputBuffer);
    const res = await runFfmpeg(
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-i',
        inPath,
        '-vn',
        ...config.codecArgs,
        outPath
      ],
      deps
    );
    if (!fsImpl.existsSync(outPath)) {
      throw new Error(`Audio transcoding failed: ${res.stderr.trim() || 'no output produced'}`);
    }
    return {
      buffer: fsImpl.readFileSync(outPath),
      mimeType: config.mimeType,
      format: targetFormat
    };
  } finally {
    fsImpl.rmSync(workDir, { recursive: true, force: true });
  }
}

/**
 * Upload a local media file to the Gemini Files API using resumable upload and poll until ACTIVE.
 * @param {object} params - Upload configuration.
 * @returns {Promise<GeminiUploadedFile>}
 */
export async function uploadFileToGeminiFilesApi(params: {
  apiKey: string;
  filePath: string;
  mimeType: string;
  displayName?: string;
  fetchFn?: typeof fetch;
  fsImpl?: typeof fs;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
}): Promise<GeminiUploadedFile> {
  const fetchFn = params.fetchFn ?? fetch;
  const fsImpl = params.fsImpl ?? fs;
  const fileStat = fsImpl.statSync(params.filePath);
  const displayName = params.displayName ?? path.basename(params.filePath);

  const startRes = await fetchFn(GEMINI_FILES_UPLOAD_URL, {
    method: 'POST',
    headers: {
      'x-goog-api-key': params.apiKey,
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(fileStat.size),
      'X-Goog-Upload-Header-Content-Type': params.mimeType,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ file: { display_name: displayName } })
  });

  if (!startRes.ok) {
    const errText = await startRes.text().catch(() => '');
    throw new Error(`Gemini Files API upload start failed (${startRes.status}): ${errText.slice(0, 300)}`);
  }

  const uploadUrl = startRes.headers.get('x-goog-upload-url');
  if (!uploadUrl) {
    throw new Error('Gemini Files API did not return an upload URL.');
  }

  const fileData = fsImpl.readFileSync(params.filePath);
  const uploadRes = await fetchFn(uploadUrl, {
    method: 'POST',
    headers: {
      'Content-Length': String(fileData.byteLength),
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize'
    },
    body: new Uint8Array(fileData)
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => '');
    throw new Error(`Gemini Files API upload failed (${uploadRes.status}): ${errText.slice(0, 300)}`);
  }

  const uploadJson = (await uploadRes.json()) as {
    file?: { name?: string; uri?: string; state?: string; expirationTime?: string };
  };
  let fileName = uploadJson.file?.name ?? '';
  let fileUri = uploadJson.file?.uri ?? '';
  let state = uploadJson.file?.state ?? 'ACTIVE';
  let expirationTime = uploadJson.file?.expirationTime;

  if (!fileName || !fileUri) {
    throw new Error('Gemini Files API returned incomplete file metadata.');
  }

  const pollInterval = params.pollIntervalMs ?? 2000;
  const maxAttempts = params.maxPollAttempts ?? 60;
  let attempts = 0;

  while (state === 'PROCESSING' && attempts < maxAttempts) {
    attempts += 1;
    await new Promise((resolve) => setTimeout(resolve, pollInterval));
    const statusRes = await fetchFn(`${GEMINI_FILES_BASE_URL}/${fileName}`, {
      method: 'GET',
      headers: {
        'x-goog-api-key': params.apiKey
      }
    });
    if (!statusRes.ok) {
      const errText = await statusRes.text().catch(() => '');
      throw new Error(`Gemini Files API status check failed (${statusRes.status}): ${errText.slice(0, 300)}`);
    }
    const statusJson = (await statusRes.json()) as {
      name?: string;
      uri?: string;
      state?: string;
      expirationTime?: string;
      error?: { message?: string };
    };
    fileName = statusJson.name ?? fileName;
    fileUri = statusJson.uri ?? fileUri;
    state = statusJson.state ?? 'ACTIVE';
    expirationTime = statusJson.expirationTime ?? expirationTime;

    if (state === 'FAILED') {
      throw new Error(`Gemini failed to process video file: ${statusJson.error?.message ?? 'unknown error'}`);
    }
  }

  if (state !== 'ACTIVE') {
    throw new Error('Timed out waiting for Gemini to process the uploaded video.');
  }

  const parsedExpiry = expirationTime ? Date.parse(expirationTime) : NaN;
  const expiresAt = Number.isFinite(parsedExpiry)
    ? parsedExpiry
    : Date.now() + 47 * 60 * 60 * 1000;

  return {
    name: fileName,
    uri: fileUri,
    expiresAt
  };
}
