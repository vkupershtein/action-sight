import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import {
  createAudioTranscriptionService,
  formatTimestampedTranscript,
  type TranscriptionOpenAiCompatProfile
} from '../audio-transcription';
import { getFfmpegPath } from '../media-inspector';

const execFileAsync = promisify(execFile);

/**
 * Create a tiny synthetic WebM audio clip for testing transcoding + provider calls.
 * @returns {Promise<Buffer>}
 */
async function createTinyAudioBuffer(): Promise<Buffer> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actionsight-asr-test-'));
  const outPath = path.join(workDir, 'tone.webm');
  try {
    await execFileAsync(getFfmpegPath(), [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=0.6',
      '-c:a',
      'libopus',
      outPath
    ]);
    return fs.readFileSync(outPath);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

describe('AudioTranscriptionService', () => {
  it('formats timestamped transcript segments cleanly', () => {
    const formatted = formatTimestampedTranscript([
      { startSec: 0, endSec: 12, text: 'Hello world' },
      { startSec: 65, endSec: 130, text: 'Second segment' }
    ]);
    assert.equal(formatted, '[0:00 - 0:12] Hello world\n[1:05 - 2:10] Second segment');
  });

  it('reports capability across all configured providers and falls back cleanly for Anthropic', () => {
    const compatProfiles: TranscriptionOpenAiCompatProfile[] = [
      {
        id: 'p-alibaba',
        name: 'Alibaba',
        presetId: 'alibaba',
        baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
        hasApiKey: true
      },
      {
        id: 'p-deepseek',
        name: 'DeepSeek',
        presetId: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        hasApiKey: true
      }
    ];

    const service = createAudioTranscriptionService({
      directByokManager: {
        getApiKey: (id) => (id === 'anthropic' ? 'sk-ant-123' : (id === 'google' ? 'g-key' : null))
      },
      openAiCompatibleManager: {
        listProfiles: () => compatProfiles,
        getProfileSecret: (id) => {
          const profile = compatProfiles.find((p) => p.id === id);
          return profile ? { profile, apiKey: 'compat-key' } : null;
        }
      },
      openRouterManager: null
    });

    const capAnthropic = service.getCapability('anthropic:claude-sonnet-5');
    assert.equal(capAnthropic.available, true);
    assert.equal(capAnthropic.preferredProvider, 'google');
    assert.deepEqual(
      capAnthropic.providers.map((p) => p.providerId),
      ['google', 'alibaba', 'deepseek']
    );

    const capDeepSeek = service.getCapability('openai-compat:p-deepseek:deepseek-chat');
    assert.equal(capDeepSeek.preferredProvider, 'deepseek');
  });

  it('transcribes via OpenAI gpt-transcribe with model fallback', async () => {
    const audioBuf = await createTinyAudioBuffer();
    const calledModels: string[] = [];

    const service = createAudioTranscriptionService({
      directByokManager: {
        getApiKey: (id) => (id === 'openai' ? 'sk-openai' : null)
      },
      fetchFn: async (_input, init) => {
        const form = init?.body as FormData;
        calledModels.push(String(form.get('model')));
        if (calledModels.length === 1) {
          return new Response(JSON.stringify({ error: { message: 'model not found' } }), { status: 404 });
        }
        return new Response(JSON.stringify({ text: 'Hello from OpenAI' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
    });

    const result = await service.transcribeAudioBuffer(audioBuf, { preferredModelId: 'openai:gpt-5.6-terra' });
    assert.equal(result.providerId, 'openai');
    assert.equal(result.text, 'Hello from OpenAI');
    assert.deepEqual(calledModels, ['gpt-transcribe', 'gpt-4o-transcribe']);
  });

  it('transcribes via Google Gemini inline audio', async () => {
    const audioBuf = await createTinyAudioBuffer();
    let capturedUrl = '';

    const service = createAudioTranscriptionService({
      directByokManager: {
        getApiKey: (id) => (id === 'google' ? 'g-key' : null)
      },
      fetchFn: async (input) => {
        capturedUrl = String(input);
        return new Response(JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Hello from Gemini' }] } }]
        }), { status: 200 });
      }
    });

    const result = await service.transcribeAudioBuffer(audioBuf);
    assert.equal(result.providerId, 'google');
    assert.equal(result.text, 'Hello from Gemini');
    assert.match(capturedUrl, /gemini-3\.5-flash-lite:generateContent/);
  });

  it('transcribes via Alibaba qwen3-asr-flash, DeepSeek /v1/tools/asr, xAI grok-stt, and Zhipu GLM custom endpoint', async () => {
    const audioBuf = await createTinyAudioBuffer();

    const profiles: TranscriptionOpenAiCompatProfile[] = [
      { id: 'ali', name: 'Alibaba', presetId: 'alibaba', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', hasApiKey: true },
      { id: 'ds', name: 'DeepSeek', presetId: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', hasApiKey: true },
      { id: 'xai', name: 'xAI', presetId: 'xai', baseUrl: 'https://api.x.ai/v1', hasApiKey: true },
      { id: 'glm', name: 'Zhipu GLM', presetId: 'custom', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', hasApiKey: true }
    ];

    const capturedUrls: string[] = [];
    const service = createAudioTranscriptionService({
      openAiCompatibleManager: {
        listProfiles: () => profiles,
        getProfileSecret: (id) => {
          const profile = profiles.find((p) => p.id === id);
          return profile ? { profile, apiKey: 'test-key' } : null;
        }
      },
      fetchFn: async (input, init) => {
        const url = String(input);
        capturedUrls.push(url);
        if (url.includes('dashscope-intl.aliyuncs.com')) {
          const body = JSON.parse(String(init?.body)) as { model: string };
          assert.equal(body.model, 'qwen3-asr-flash');
          return new Response(JSON.stringify({ choices: [{ message: { content: 'Qwen transcript' } }] }), { status: 200 });
        }
        if (url.includes('api.deepseek.com/v1/tools/asr')) {
          return new Response(JSON.stringify({ request_id: 'r1', text: 'DeepSeek transcript', duration_ms: 600 }), { status: 200 });
        }
        if (url.includes('api.x.ai/v1/audio/transcriptions')) {
          const form = init?.body as FormData;
          assert.equal(form.get('model'), 'grok-stt');
          return new Response(JSON.stringify({ text: 'Grok transcript' }), { status: 200 });
        }
        if (url.includes('open.bigmodel.cn/api/paas/v4/audio/transcriptions')) {
          const form = init?.body as FormData;
          assert.equal(form.get('model'), 'glm-asr-2512');
          return new Response(JSON.stringify({ text: 'GLM transcript' }), { status: 200 });
        }
        return new Response('unexpected', { status: 500 });
      }
    });

    assert.equal((await service.transcribeAudioBuffer(audioBuf, { preferredModelId: 'openai-compat:ali:qwen3' })).text, 'Qwen transcript');
    assert.equal((await service.transcribeAudioBuffer(audioBuf, { preferredModelId: 'openai-compat:ds:deepseek-chat' })).text, 'DeepSeek transcript');
    assert.equal((await service.transcribeAudioBuffer(audioBuf, { preferredModelId: 'openai-compat:xai:grok-4' })).text, 'Grok transcript');
    assert.equal((await service.transcribeAudioBuffer(audioBuf, { preferredModelId: 'openai-compat:glm:glm-4.5' })).text, 'GLM transcript');
    assert.equal(capturedUrls.length, 4);
  });

  it('transcribes via OpenRouter using openai/gpt-transcribe', async () => {
    const audioBuf = await createTinyAudioBuffer();
    let capturedBody = '';

    const service = createAudioTranscriptionService({
      openRouterManager: {
        resolveApiKeyWithSource: () => ({ apiKey: 'or-key' }),
        getGlobalTaskModel: () => null
      },
      fetchFn: async (_input, init) => {
        capturedBody = String(init?.body);
        return new Response(JSON.stringify({ text: 'OpenRouter transcript' }), { status: 200 });
      }
    });

    const result = await service.transcribeAudioBuffer(audioBuf);
    assert.equal(result.providerId, 'openrouter');
    assert.equal(result.text, 'OpenRouter transcript');
    assert.match(capturedBody, /openai\/gpt-transcribe/);
  });
});
