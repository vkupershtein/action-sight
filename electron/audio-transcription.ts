import { isDirectByokModelId, parseDirectByokModelId, type DirectByokProviderId } from '../src/shared/direct-byok-providers';
import { isOpenAiCompatibleModelId, parseOpenAiCompatModelId } from '../src/shared/openai-compatible-presets';
import { formatMediaDuration } from '../src/shared/media';
import {
  extractAudioChunks,
  transcodeAudioBuffer,
  type AudioChunk,
  type MediaInspectorDeps
} from './media-inspector';

export type TranscriptionProviderId =
  | 'openai'
  | 'google'
  | 'alibaba'
  | 'deepseek'
  | 'xai'
  | 'openrouter'
  | 'custom';

export interface TranscriptionCandidate {
  providerId: TranscriptionProviderId;
  label: string;
  apiKey: string;
  baseUrl?: string;
  model?: string;
  profileId?: string;
}

export interface TranscriptionCapability {
  available: boolean;
  providers: Array<{ providerId: TranscriptionProviderId; label: string }>;
  preferredProvider?: TranscriptionProviderId;
}

export interface TranscriptSegment {
  startSec: number;
  endSec: number;
  text: string;
}

export interface AudioTranscriptionResult {
  text: string;
  formattedTranscript: string;
  providerId: TranscriptionProviderId;
  providerLabel: string;
  segments: TranscriptSegment[];
}

export interface TranscriptionDirectByokAdapter {
  getApiKey: (providerId: DirectByokProviderId) => string | null;
}

export interface TranscriptionOpenAiCompatProfile {
  id: string;
  name: string;
  presetId: string;
  baseUrl: string;
  hasApiKey: boolean;
}

export interface TranscriptionOpenAiCompatAdapter {
  listProfiles: () => TranscriptionOpenAiCompatProfile[];
  getProfileSecret: (profileId: string) => { profile: TranscriptionOpenAiCompatProfile; apiKey: string | null } | null;
}

export interface TranscriptionOpenRouterAdapter {
  resolveApiKeyWithSource: () => { apiKey: string | null };
  getGlobalTaskModel: (task: string) => string | null;
}

export interface AudioTranscriptionServiceDeps {
  directByokManager?: TranscriptionDirectByokAdapter | null;
  openAiCompatibleManager?: TranscriptionOpenAiCompatAdapter | null;
  openRouterManager?: TranscriptionOpenRouterAdapter | null;
  fetchFn?: typeof fetch;
  mediaDeps?: MediaInspectorDeps;
  logger?: { info?: (...args: unknown[]) => void; warn?: (...args: unknown[]) => void };
}

interface ProviderChunkSpec {
  format: 'mp3' | 'wav' | 'ogg';
  maxChunkDurationSec: number;
}

const PROVIDER_CHUNK_SPECS: Record<TranscriptionProviderId, ProviderChunkSpec> = {
  openai: { format: 'mp3', maxChunkDurationSec: 600 },
  google: { format: 'mp3', maxChunkDurationSec: 600 },
  alibaba: { format: 'wav', maxChunkDurationSec: 180 },
  deepseek: { format: 'wav', maxChunkDurationSec: 110 },
  xai: { format: 'mp3', maxChunkDurationSec: 600 },
  openrouter: { format: 'mp3', maxChunkDurationSec: 300 },
  custom: { format: 'mp3', maxChunkDurationSec: 300 }
};

const PROVIDER_PRIORITY: readonly TranscriptionProviderId[] = [
  'openai',
  'google',
  'alibaba',
  'deepseek',
  'xai',
  'openrouter',
  'custom'
];

/**
 * Normalize a base URL by removing trailing slashes.
 * @param {string} baseUrl - Raw endpoint base URL.
 * @returns {string}
 */
function stripTrailingSlash(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

/**
 * Resolve the origin portion of a URL safely.
 * @param {string} rawUrl - Full URL string.
 * @returns {string}
 */
function getUrlOrigin(rawUrl: string): string {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return stripTrailingSlash(rawUrl).replace(/\/v\d+$/, '');
  }
}

/**
 * Infer a sensible default transcription model for a custom OpenAI-compatible endpoint.
 * @param {string} baseUrl - Endpoint base URL.
 * @returns {string}
 */
function inferCustomTranscriptionModel(baseUrl: string): string {
  const lower = baseUrl.toLowerCase();
  if (lower.includes('bigmodel.cn') || lower.includes('z.ai')) {
    return 'glm-asr-2512';
  }
  if (lower.includes('groq.com')) {
    return 'whisper-large-v3-turbo';
  }
  return 'whisper-1';
}

/**
 * Check whether an HTTP status and body indicate a missing or unsupported model name.
 * @param {number} status - HTTP status code.
 * @param {string} body - Response body text.
 * @returns {boolean}
 */
function isModelUnavailableError(status: number, body: string): boolean {
  if (status === 404) {
    return true;
  }
  if (status !== 400) {
    return false;
  }
  const lower = body.toLowerCase();
  return lower.includes('model') && (lower.includes('not found') || lower.includes('does not exist') || lower.includes('unsupported') || lower.includes('invalid'));
}

/**
 * Format transcript segments into a timestamped multiline string.
 * @param {TranscriptSegment[]} segments - Ordered transcript segments.
 * @returns {string}
 */
export function formatTimestampedTranscript(segments: TranscriptSegment[]): string {
  return segments
    .filter((seg) => seg.text.trim().length > 0)
    .map((seg) => `[${formatMediaDuration(seg.startSec)} - ${formatMediaDuration(seg.endSec)}] ${seg.text.trim()}`)
    .join('\n');
}

/**
 * Transcribe one audio chunk using OpenAI's latest gpt-transcribe model with safe legacy fallback.
 * @param {TranscriptionCandidate} candidate - OpenAI credential info.
 * @param {AudioChunk} chunk - Prepared audio chunk.
 * @param {typeof fetch} fetchFn - Fetch implementation.
 * @returns {Promise<string>}
 */
async function transcribeChunkWithOpenAi(
  candidate: TranscriptionCandidate,
  chunk: AudioChunk,
  fetchFn: typeof fetch
): Promise<string> {
  const rawModels = candidate.model
    ? [candidate.model.startsWith('openai/') ? candidate.model.slice('openai/'.length) : candidate.model]
    : ['gpt-transcribe', 'gpt-4o-transcribe', 'whisper-1'];

  let lastError = 'OpenAI transcription failed.';
  for (let i = 0; i < rawModels.length; i += 1) {
    const model = rawModels[i];
    const formData = new FormData();
    const blob = new Blob([new Uint8Array(chunk.buffer)], { type: chunk.mimeType });
    formData.append('file', blob, `audio.${chunk.format}`);
    formData.append('model', model);

    const response = await fetchFn('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${candidate.apiKey.trim()}`
      },
      body: formData
    });

    if (response.ok) {
      const payload = (await response.json()) as { text?: unknown };
      if (typeof payload?.text !== 'string') {
        throw new Error('Invalid transcription response format from OpenAI.');
      }
      return payload.text.trim();
    }

    const rawBody = await response.text().catch(() => '');
    lastError = `OpenAI transcription error ${response.status}${rawBody.trim() ? `: ${rawBody.trim().slice(0, 200)}` : ''}`;
    if (i < rawModels.length - 1 && isModelUnavailableError(response.status, rawBody)) {
      continue;
    }
    throw new Error(lastError);
  }

  throw new Error(lastError);
}

/**
 * Transcribe one audio chunk using Google Gemini's native inline audio understanding.
 * @param {TranscriptionCandidate} candidate - Google API key and optional model.
 * @param {AudioChunk} chunk - Prepared audio chunk.
 * @param {typeof fetch} fetchFn - Fetch implementation.
 * @returns {Promise<string>}
 */
async function transcribeChunkWithGoogle(
  candidate: TranscriptionCandidate,
  chunk: AudioChunk,
  fetchFn: typeof fetch
): Promise<string> {
  const models = candidate.model
    ? [candidate.model]
    : ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-2.5-flash'];
  const base64Audio = chunk.buffer.toString('base64');

  let lastError = 'Google Gemini transcription failed.';
  for (let i = 0; i < models.length; i += 1) {
    const model = models[i].startsWith('models/') ? models[i].slice('models/'.length) : models[i];
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const response = await fetchFn(url, {
      method: 'POST',
      headers: {
        'x-goog-api-key': candidate.apiKey.trim(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: chunk.mimeType,
                  data: base64Audio
                }
              },
              {
                text: 'Transcribe the spoken audio verbatim. Return only the transcript text with no commentary or preamble. If there is no speech, return an empty string.'
              }
            ]
          }
        ]
      })
    });

    if (response.ok) {
      const payload = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }>;
      };
      const parts = payload.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .map((part) => (typeof part.text === 'string' ? part.text : ''))
        .join('\n')
        .trim();
      return text;
    }

    const rawBody = await response.text().catch(() => '');
    lastError = `Google Gemini transcription error ${response.status}${rawBody.trim() ? `: ${rawBody.trim().slice(0, 200)}` : ''}`;
    if (i < models.length - 1 && isModelUnavailableError(response.status, rawBody)) {
      continue;
    }
    throw new Error(lastError);
  }

  throw new Error(lastError);
}

/**
 * Transcribe one WAV chunk using Alibaba Cloud Model Studio (DashScope) qwen3-asr-flash.
 * @param {TranscriptionCandidate} candidate - Alibaba API key and regional base URL.
 * @param {AudioChunk} chunk - Prepared 16 kHz mono WAV chunk.
 * @param {typeof fetch} fetchFn - Fetch implementation.
 * @returns {Promise<string>}
 */
async function transcribeChunkWithAlibaba(
  candidate: TranscriptionCandidate,
  chunk: AudioChunk,
  fetchFn: typeof fetch
): Promise<string> {
  const baseUrl = stripTrailingSlash(candidate.baseUrl || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1');
  const dataUri = `data:${chunk.mimeType};base64,${chunk.buffer.toString('base64')}`;
  const response = await fetchFn(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${candidate.apiKey.trim()}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: candidate.model || 'qwen3-asr-flash',
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'input_audio',
              input_audio: {
                data: dataUri
              }
            }
          ]
        }
      ],
      stream: false,
      asr_options: {
        enable_itn: true
      }
    })
  });

  if (!response.ok) {
    const rawBody = await response.text().catch(() => '');
    throw new Error(`Alibaba Qwen ASR error ${response.status}${rawBody.trim() ? `: ${rawBody.trim().slice(0, 200)}` : ''}`);
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== 'string') {
    throw new Error('Invalid transcription response format from Alibaba Qwen ASR.');
  }
  return content.trim();
}

/**
 * Transcribe one WAV/OGG chunk (<= 120s, <= 8 MiB) using DeepSeek's /v1/tools/asr endpoint.
 * @param {TranscriptionCandidate} candidate - DeepSeek API key and base URL.
 * @param {AudioChunk} chunk - Prepared 16 kHz mono WAV or OGG chunk.
 * @param {typeof fetch} fetchFn - Fetch implementation.
 * @returns {Promise<string>}
 */
async function transcribeChunkWithDeepSeek(
  candidate: TranscriptionCandidate,
  chunk: AudioChunk,
  fetchFn: typeof fetch
): Promise<string> {
  const origin = getUrlOrigin(candidate.baseUrl || 'https://api.deepseek.com/v1');
  const formData = new FormData();
  const blob = new Blob([new Uint8Array(chunk.buffer)], { type: chunk.mimeType });
  formData.append('file', blob, `audio.${chunk.format}`);

  const response = await fetchFn(`${origin}/v1/tools/asr`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${candidate.apiKey.trim()}`
    },
    body: formData
  });

  if (!response.ok) {
    const rawBody = await response.text().catch(() => '');
    throw new Error(`DeepSeek ASR error ${response.status}${rawBody.trim() ? `: ${rawBody.trim().slice(0, 200)}` : ''}`);
  }

  const payload = (await response.json()) as { text?: unknown };
  if (typeof payload?.text !== 'string') {
    throw new Error('Invalid transcription response format from DeepSeek ASR.');
  }
  return payload.text.trim();
}

/**
 * Transcribe one audio chunk using xAI Grok's speech-to-text endpoint.
 * @param {TranscriptionCandidate} candidate - xAI API key and base URL.
 * @param {AudioChunk} chunk - Prepared audio chunk.
 * @param {typeof fetch} fetchFn - Fetch implementation.
 * @returns {Promise<string>}
 */
async function transcribeChunkWithXai(
  candidate: TranscriptionCandidate,
  chunk: AudioChunk,
  fetchFn: typeof fetch
): Promise<string> {
  const baseUrl = stripTrailingSlash(candidate.baseUrl || 'https://api.x.ai/v1');
  const endpoints = [`${baseUrl}/audio/transcriptions`, `${baseUrl}/stt`];
  let lastError = 'xAI transcription failed.';

  for (let i = 0; i < endpoints.length; i += 1) {
    const formData = new FormData();
    const blob = new Blob([new Uint8Array(chunk.buffer)], { type: chunk.mimeType });
    formData.append('file', blob, `audio.${chunk.format}`);
    formData.append('model', candidate.model || 'grok-stt');

    const response = await fetchFn(endpoints[i], {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${candidate.apiKey.trim()}`
      },
      body: formData
    });

    if (response.ok) {
      const payload = (await response.json()) as { text?: unknown };
      if (typeof payload?.text !== 'string') {
        throw new Error('Invalid transcription response format from xAI.');
      }
      return payload.text.trim();
    }

    const rawBody = await response.text().catch(() => '');
    lastError = `xAI transcription error ${response.status}${rawBody.trim() ? `: ${rawBody.trim().slice(0, 200)}` : ''}`;
    if (i < endpoints.length - 1 && response.status === 404) {
      continue;
    }
    throw new Error(lastError);
  }

  throw new Error(lastError);
}

/**
 * Transcribe one audio chunk using OpenRouter's /api/v1/audio/transcriptions JSON input_audio endpoint.
 * @param {TranscriptionCandidate} candidate - OpenRouter API key and optional model.
 * @param {AudioChunk} chunk - Prepared audio chunk.
 * @param {typeof fetch} fetchFn - Fetch implementation.
 * @returns {Promise<string>}
 */
async function transcribeChunkWithOpenRouter(
  candidate: TranscriptionCandidate,
  chunk: AudioChunk,
  fetchFn: typeof fetch
): Promise<string> {
  const models = candidate.model
    ? [candidate.model, 'openai/whisper-large-v3']
    : ['openai/gpt-transcribe', 'openai/whisper-large-v3'];
  const uniqueModels = models.filter((value, idx, arr) => value.trim().length > 0 && arr.indexOf(value) === idx);
  const base64Audio = chunk.buffer.toString('base64');

  let lastError = 'OpenRouter transcription failed.';
  for (let i = 0; i < uniqueModels.length; i += 1) {
    const response = await fetchFn('https://openrouter.ai/api/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${candidate.apiKey.trim()}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://actionsight.local',
        'X-Title': 'ActionSight'
      },
      body: JSON.stringify({
        model: uniqueModels[i],
        input_audio: {
          data: base64Audio,
          format: chunk.format
        }
      })
    });

    if (response.ok) {
      const payload = (await response.json()) as { text?: unknown };
      if (typeof payload?.text !== 'string') {
        throw new Error('Invalid transcription response format from OpenRouter.');
      }
      return payload.text.trim();
    }

    const rawBody = await response.text().catch(() => '');
    lastError = `OpenRouter transcription error ${response.status}${rawBody.trim() ? `: ${rawBody.trim().slice(0, 200)}` : ''}`;
    if (i < uniqueModels.length - 1 && isModelUnavailableError(response.status, rawBody)) {
      continue;
    }
    throw new Error(lastError);
  }

  throw new Error(lastError);
}

/**
 * Transcribe one audio chunk using a custom OpenAI-compatible endpoint (e.g., Zhipu GLM, Groq, local Whisper).
 * @param {TranscriptionCandidate} candidate - Custom endpoint base URL, key, and inferred model.
 * @param {AudioChunk} chunk - Prepared audio chunk.
 * @param {typeof fetch} fetchFn - Fetch implementation.
 * @returns {Promise<string>}
 */
async function transcribeChunkWithCustomEndpoint(
  candidate: TranscriptionCandidate,
  chunk: AudioChunk,
  fetchFn: typeof fetch
): Promise<string> {
  const baseUrl = stripTrailingSlash(candidate.baseUrl || '');
  if (!baseUrl) {
    throw new Error('Custom transcription endpoint URL is missing.');
  }
  const formData = new FormData();
  const blob = new Blob([new Uint8Array(chunk.buffer)], { type: chunk.mimeType });
  formData.append('file', blob, `audio.${chunk.format}`);
  formData.append('model', candidate.model || inferCustomTranscriptionModel(baseUrl));

  const headers: Record<string, string> = {};
  if (candidate.apiKey.trim()) {
    headers.Authorization = `Bearer ${candidate.apiKey.trim()}`;
  }

  const response = await fetchFn(`${baseUrl}/audio/transcriptions`, {
    method: 'POST',
    headers,
    body: formData
  });

  if (!response.ok) {
    const rawBody = await response.text().catch(() => '');
    throw new Error(`${candidate.label} transcription error ${response.status}${rawBody.trim() ? `: ${rawBody.trim().slice(0, 200)}` : ''}`);
  }

  const payload = (await response.json()) as { text?: unknown };
  if (typeof payload?.text !== 'string') {
    throw new Error(`Invalid transcription response format from ${candidate.label}.`);
  }
  return payload.text.trim();
}

/**
 * Dispatch a single audio chunk to the appropriate provider adapter.
 * @param {TranscriptionCandidate} candidate - Target transcription provider.
 * @param {AudioChunk} chunk - Prepared audio chunk.
 * @param {typeof fetch} fetchFn - Fetch implementation.
 * @returns {Promise<string>}
 */
function dispatchChunkTranscription(
  candidate: TranscriptionCandidate,
  chunk: AudioChunk,
  fetchFn: typeof fetch
): Promise<string> {
  if (candidate.providerId === 'openai') {
    return transcribeChunkWithOpenAi(candidate, chunk, fetchFn);
  }
  if (candidate.providerId === 'google') {
    return transcribeChunkWithGoogle(candidate, chunk, fetchFn);
  }
  if (candidate.providerId === 'alibaba') {
    return transcribeChunkWithAlibaba(candidate, chunk, fetchFn);
  }
  if (candidate.providerId === 'deepseek') {
    return transcribeChunkWithDeepSeek(candidate, chunk, fetchFn);
  }
  if (candidate.providerId === 'xai') {
    return transcribeChunkWithXai(candidate, chunk, fetchFn);
  }
  if (candidate.providerId === 'openrouter') {
    return transcribeChunkWithOpenRouter(candidate, chunk, fetchFn);
  }
  return transcribeChunkWithCustomEndpoint(candidate, chunk, fetchFn);
}

/**
 * Map a selected model identifier to the matching transcription candidate index when available.
 * @param {TranscriptionCandidate[]} candidates - Available configured candidates.
 * @param {string | null | undefined} preferredModelId - Currently active chat model ID.
 * @returns {number}
 */
function findPreferredCandidateIndex(
  candidates: TranscriptionCandidate[],
  preferredModelId?: string | null
): number {
  if (!preferredModelId || !preferredModelId.trim()) {
    return -1;
  }
  const modelId = preferredModelId.trim();
  if (isDirectByokModelId(modelId)) {
    const parsed = parseDirectByokModelId(modelId);
    if (parsed && (parsed.providerId === 'openai' || parsed.providerId === 'google')) {
      return candidates.findIndex((c) => c.providerId === parsed.providerId);
    }
    return -1;
  }
  if (isOpenAiCompatibleModelId(modelId)) {
    const parsed = parseOpenAiCompatModelId(modelId);
    if (parsed) {
      return candidates.findIndex((c) => c.profileId === parsed.profileId);
    }
    return -1;
  }
  if (modelId.startsWith('chatgpt:')) {
    return -1;
  }
  return candidates.findIndex((c) => c.providerId === 'openrouter');
}

/**
 * Unified multi-provider audio transcription service covering OpenAI, Google Gemini,
 * Alibaba Qwen, DeepSeek, xAI Grok, OpenRouter, and custom OpenAI-compatible endpoints (e.g., Zhipu GLM).
 */
export class AudioTranscriptionService {
  private readonly deps: AudioTranscriptionServiceDeps;
  private readonly fetchFn: typeof fetch;

  /**
   * Construct an AudioTranscriptionService.
   * @param {AudioTranscriptionServiceDeps} deps - Provider managers and optional overrides.
   */
  constructor(deps: AudioTranscriptionServiceDeps) {
    this.deps = deps;
    this.fetchFn = deps.fetchFn ?? fetch;
  }

  /**
   * Resolve all configured transcription-capable providers ordered by active-model preference and default priority.
   * @param {string | null} [preferredModelId] - Currently selected model identifier.
   * @returns {TranscriptionCandidate[]}
   */
  resolveCandidates(preferredModelId?: string | null): TranscriptionCandidate[] {
    const candidates: TranscriptionCandidate[] = [];

    const openAiKey = this.deps.directByokManager?.getApiKey('openai');
    if (openAiKey && openAiKey.trim()) {
      candidates.push({
        providerId: 'openai',
        label: 'OpenAI',
        apiKey: openAiKey.trim()
      });
    }

    const googleKey = this.deps.directByokManager?.getApiKey('google');
    if (googleKey && googleKey.trim()) {
      candidates.push({
        providerId: 'google',
        label: 'Google Gemini',
        apiKey: googleKey.trim()
      });
    }

    const compatProfiles = this.deps.openAiCompatibleManager?.listProfiles() ?? [];
    for (const profile of compatProfiles) {
      if (profile.presetId === 'alibaba' || profile.presetId === 'deepseek' || profile.presetId === 'xai' || profile.presetId === 'custom') {
        const secret = this.deps.openAiCompatibleManager?.getProfileSecret(profile.id);
        const apiKey = secret?.apiKey?.trim() ?? '';
        if (profile.presetId !== 'custom' && !apiKey) {
          continue;
        }
        if (profile.presetId === 'custom' && !profile.baseUrl.trim()) {
          continue;
        }
        candidates.push({
          providerId: profile.presetId,
          label: profile.name || profile.presetId,
          apiKey,
          baseUrl: profile.baseUrl,
          profileId: profile.id,
          ...(profile.presetId === 'custom' ? { model: inferCustomTranscriptionModel(profile.baseUrl) } : {})
        });
      }
    }

    const openRouterKey = this.deps.openRouterManager?.resolveApiKeyWithSource().apiKey;
    if (openRouterKey && openRouterKey.trim()) {
      const configuredTaskModel = this.deps.openRouterManager?.getGlobalTaskModel('audio_transcription');
      candidates.push({
        providerId: 'openrouter',
        label: 'OpenRouter',
        apiKey: openRouterKey.trim(),
        ...(configuredTaskModel ? { model: configuredTaskModel } : {})
      });
    }

    candidates.sort((left, right) => {
      return PROVIDER_PRIORITY.indexOf(left.providerId) - PROVIDER_PRIORITY.indexOf(right.providerId);
    });

    const preferredIdx = findPreferredCandidateIndex(candidates, preferredModelId);
    if (preferredIdx > 0) {
      const [preferred] = candidates.splice(preferredIdx, 1);
      candidates.unshift(preferred);
    }

    return candidates;
  }

  /**
   * Report whether audio transcription is available and which providers are configured.
   * @param {string | null} [preferredModelId] - Currently selected model identifier.
   * @returns {TranscriptionCapability}
   */
  getCapability(preferredModelId?: string | null): TranscriptionCapability {
    const candidates = this.resolveCandidates(preferredModelId);
    return {
      available: candidates.length > 0,
      providers: candidates.map((c) => ({ providerId: c.providerId, label: c.label })),
      ...(candidates[0] ? { preferredProvider: candidates[0].providerId } : {})
    };
  }

  /**
   * Transcribe an in-memory audio buffer (such as composer voice recordings) using the best configured provider.
   * Automatically transcodes formats via ffmpeg when a provider requires WAV or MP3.
   * @param {ArrayBuffer | Buffer} audioData - Raw audio bytes.
   * @param {{ preferredModelId?: string | null; inputExt?: string }} [options] - Optional routing and format hint.
   * @returns {Promise<AudioTranscriptionResult>}
   */
  async transcribeAudioBuffer(
    audioData: ArrayBuffer | Buffer,
    options?: { preferredModelId?: string | null; inputExt?: string }
  ): Promise<AudioTranscriptionResult> {
    const candidates = this.resolveCandidates(options?.preferredModelId);
    if (candidates.length === 0) {
      throw new Error(
        'Audio transcription requires at least one configured provider with speech-to-text support (OpenAI, Google Gemini, Alibaba Qwen, DeepSeek, xAI Grok, OpenRouter, or a compatible custom endpoint such as Zhipu GLM).'
      );
    }

    const rawBuffer = Buffer.isBuffer(audioData) ? audioData : Buffer.from(audioData);
    const inputExt = options?.inputExt ?? '.webm';
    const errors: string[] = [];

    for (const candidate of candidates) {
      try {
        const spec = PROVIDER_CHUNK_SPECS[candidate.providerId];
        const prepared = await transcodeAudioBuffer(rawBuffer, inputExt, spec.format, this.deps.mediaDeps);
        const chunk: AudioChunk = {
          startSec: 0,
          endSec: 0,
          buffer: prepared.buffer,
          mimeType: prepared.mimeType,
          format: prepared.format
        };
        const text = await dispatchChunkTranscription(candidate, chunk, this.fetchFn);
        const segments: TranscriptSegment[] = text ? [{ startSec: 0, endSec: 0, text }] : [];
        return {
          text,
          formattedTranscript: text,
          providerId: candidate.providerId,
          providerLabel: candidate.label,
          segments
        };
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        this.deps.logger?.warn?.(`[AudioTranscription] ${candidate.label} failed: ${msg}`);
        errors.push(`${candidate.label}: ${msg}`);
      }
    }

    throw new Error(`All audio transcription providers failed. ${errors.join(' | ')}`);
  }

  /**
   * Extract and transcribe the full audio track of a video file with automatic chunking tailored to each provider.
   * @param {string} filePath - Local video file path.
   * @param {number} durationSec - Total video duration in seconds.
   * @param {{ preferredModelId?: string | null }} [options] - Optional preferred model hint.
   * @returns {Promise<AudioTranscriptionResult>}
   */
  async transcribeVideoFile(
    filePath: string,
    durationSec: number,
    options?: { preferredModelId?: string | null }
  ): Promise<AudioTranscriptionResult> {
    const candidates = this.resolveCandidates(options?.preferredModelId);
    if (candidates.length === 0) {
      throw new Error(
        'No transcription-capable provider is configured to transcribe video audio.'
      );
    }

    const errors: string[] = [];
    for (const candidate of candidates) {
      const spec = PROVIDER_CHUNK_SPECS[candidate.providerId];
      let cleanup: (() => void) | null = null;
      try {
        const extracted = await extractAudioChunks(filePath, {
          format: spec.format,
          maxChunkDurationSec: spec.maxChunkDurationSec,
          totalDurationSec: durationSec,
          deps: this.deps.mediaDeps
        });
        cleanup = extracted.cleanup;

        const segments: TranscriptSegment[] = [];
        for (const chunk of extracted.chunks) {
          const text = await dispatchChunkTranscription(candidate, chunk, this.fetchFn);
          if (text) {
            segments.push({
              startSec: chunk.startSec,
              endSec: chunk.endSec,
              text
            });
          }
        }

        return {
          text: segments.map((s) => s.text).join(' ').trim(),
          formattedTranscript: formatTimestampedTranscript(segments),
          providerId: candidate.providerId,
          providerLabel: candidate.label,
          segments
        };
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        this.deps.logger?.warn?.(`[AudioTranscription] Video transcription via ${candidate.label} failed: ${msg}`);
        errors.push(`${candidate.label}: ${msg}`);
      } finally {
        cleanup?.();
      }
    }

    throw new Error(`All audio transcription providers failed. ${errors.join(' | ')}`);
  }
}

/**
 * Factory helper creating an AudioTranscriptionService instance.
 * @param {AudioTranscriptionServiceDeps} deps - Provider managers and optional overrides.
 * @returns {AudioTranscriptionService}
 */
export function createAudioTranscriptionService(
  deps: AudioTranscriptionServiceDeps
): AudioTranscriptionService {
  return new AudioTranscriptionService(deps);
}
