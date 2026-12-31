import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import {
  classifyMediaPath,
  formatMediaDuration,
  resolveVideoDeliveryMode,
  supportsNativeVideoModel
} from '../../src/shared/media';
import {
  calculateAudioChunkBoundaries,
  computeEvenTimestamps,
  extractAudioChunks,
  extractGifFrames,
  extractVideoFrame,
  getFfmpegPath,
  inspectGifBuffer,
  parseFfmpegProbeOutput,
  probeVideoFile
} from '../media-inspector';

const execFileAsync = promisify(execFile);

/**
 * Build a minimal valid GIF89a binary buffer containing the specified number of frames and delay.
 * @param {number} width - Canvas width in pixels.
 * @param {number} height - Canvas height in pixels.
 * @param {number} frameCount - Number of image frames to include.
 * @param {number} delayCs - Frame delay in centiseconds.
 * @returns {Buffer}
 */
function buildSyntheticGifBuffer(width: number, height: number, frameCount: number, delayCs: number): Buffer {
  const parts: Buffer[] = [];
  const header = Buffer.alloc(13);
  header.write('GIF89a', 0, 'ascii');
  header.writeUInt16LE(width, 6);
  header.writeUInt16LE(height, 8);
  header[10] = 0x00;
  header[11] = 0x00;
  header[12] = 0x00;
  parts.push(header);

  for (let i = 0; i < frameCount; i += 1) {
    const gce = Buffer.alloc(8);
    gce[0] = 0x21;
    gce[1] = 0xf9;
    gce[2] = 0x04;
    gce[3] = 0x00;
    gce.writeUInt16LE(delayCs, 4);
    gce[6] = 0x00;
    gce[7] = 0x00;
    parts.push(gce);

    const imgDesc = Buffer.alloc(10);
    imgDesc[0] = 0x2c;
    imgDesc.writeUInt16LE(0, 1);
    imgDesc.writeUInt16LE(0, 3);
    imgDesc.writeUInt16LE(width, 5);
    imgDesc.writeUInt16LE(height, 7);
    imgDesc[9] = 0x00;
    parts.push(imgDesc);

    parts.push(Buffer.from([0x02, 0x01, 0x44, 0x00]));
  }

  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

describe('shared media helpers', () => {
  it('classifies GIF and video extensions and MIME types', () => {
    assert.deepEqual(classifyMediaPath('demo.gif'), { kind: 'gif', mimeType: 'image/gif' });
    assert.deepEqual(classifyMediaPath('clip.mp4'), { kind: 'video', mimeType: 'video/mp4' });
    assert.deepEqual(classifyMediaPath('clip.webm'), { kind: 'video', mimeType: 'video/webm' });
    assert.deepEqual(classifyMediaPath('clip.mov'), { kind: 'video', mimeType: 'video/quicktime' });
    assert.deepEqual(classifyMediaPath('clip.mkv'), { kind: 'video', mimeType: 'video/x-matroska' });
    assert.equal(classifyMediaPath('photo.png', 'image/png'), null);
    assert.equal(classifyMediaPath('notes.pdf', 'application/pdf'), null);
  });

  it('formats durations cleanly across seconds, minutes, and hours', () => {
    assert.equal(formatMediaDuration(0), '0:00');
    assert.equal(formatMediaDuration(14.8), '0:14');
    assert.equal(formatMediaDuration(125), '2:05');
    assert.equal(formatMediaDuration(3922), '1:05:22');
  });

  it('detects native video support and resolves delivery mode without rejecting large files', () => {
    assert.equal(supportsNativeVideoModel('google', 'google:gemini-3.6-flash'), true);
    assert.equal(supportsNativeVideoModel('openrouter', 'google/gemini-2.5-flash', ['google/gemini-2.5-flash']), true);
    assert.equal(supportsNativeVideoModel('openrouter', 'anthropic/claude-sonnet-4.5', ['google/gemini-2.5-flash']), false);
    assert.equal(supportsNativeVideoModel('openai', 'openai:gpt-5.6-terra'), false);
    assert.equal(supportsNativeVideoModel('anthropic', 'anthropic:claude-sonnet-5'), false);

    assert.equal(
      resolveVideoDeliveryMode({ providerId: 'google', modelId: 'google:gemini-3.6-flash', sizeBytes: 5 * 1024 * 1024 }),
      'native-inline'
    );
    assert.equal(
      resolveVideoDeliveryMode({ providerId: 'google', modelId: 'google:gemini-3.6-flash', sizeBytes: 80 * 1024 * 1024 }),
      'native-gemini-files'
    );
    assert.equal(
      resolveVideoDeliveryMode({
        providerId: 'openrouter',
        modelId: 'google/gemini-2.5-flash',
        sizeBytes: 80 * 1024 * 1024,
        openRouterVideoModels: ['google/gemini-2.5-flash']
      }),
      'keyframes-and-tools'
    );
    assert.equal(
      resolveVideoDeliveryMode({ providerId: 'anthropic', modelId: 'anthropic:claude-sonnet-5', sizeBytes: 2 * 1024 * 1024 }),
      'keyframes-and-tools'
    );
  });
});

describe('media-inspector pure parsers', () => {
  it('parses static and animated GIF buffers and rejects invalid headers', () => {
    const staticGif = buildSyntheticGifBuffer(320, 240, 1, 10);
    assert.deepEqual(inspectGifBuffer(staticGif), {
      width: 320,
      height: 240,
      frameCount: 1,
      durationSec: 0,
      isAnimated: false
    });

    const animatedGif = buildSyntheticGifBuffer(640, 360, 5, 25);
    assert.deepEqual(inspectGifBuffer(animatedGif), {
      width: 640,
      height: 360,
      frameCount: 5,
      durationSec: 1.25,
      isAnimated: true
    });

    assert.throws(() => inspectGifBuffer(Buffer.from('NOT_A_GIF_FILE_CONTENT')), /valid GIF/i);
  });

  it('parses ffmpeg probe stderr output accurately', () => {
    const stderr = [
      'Input #0, mov,mp4,m4a,3gp,3g2,mj2, from \'demo.mp4\':',
      '  Duration: 00:02:15.50, start: 0.000000, bitrate: 1200 kb/s',
      '  Stream #0:0(und): Video: h264 (High), yuv420p, 1920x1080, 30 fps, 30 tbr',
      '  Stream #0:1(und): Audio: aac (LC), 48000 Hz, stereo, fltp, 128 kb/s'
    ].join('\n');

    assert.deepEqual(parseFfmpegProbeOutput(stderr), {
      durationSec: 135.5,
      width: 1920,
      height: 1080,
      fps: 30,
      hasAudio: true,
      videoCodec: 'h264',
      audioCodec: 'aac'
    });
  });

  it('computes even timestamps and silence-aware audio chunk boundaries', () => {
    const ts = computeEvenTimestamps(100, 5);
    assert.equal(ts.length, 5);
    assert.equal(ts[0], 5);
    assert.equal(ts[4], 95);

    const boundaries = calculateAudioChunkBoundaries(300, [[95, 99], [190, 196]], 110);
    assert.equal(boundaries.length, 3);
    assert.equal(boundaries[0].startSec, 0);
    assert.equal(boundaries[0].endSec, 97);
    assert.equal(boundaries[1].startSec, 97);
    assert.equal(boundaries[1].endSec, 193);
    assert.equal(boundaries[2].startSec, 193);
    assert.equal(boundaries[2].endSec, 300);
  });
});

describe('media-inspector real ffmpeg-static integration', () => {
  it('probes synthetic MP4, extracts JPEG frames and audio chunks, and rejects corrupt files', async () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actionsight-media-test-'));
    const videoPath = path.join(workDir, 'sample.mp4');
    const gifPath = path.join(workDir, 'sample.gif');
    const badPath = path.join(workDir, 'corrupt.mp4');
    const ffmpeg = getFfmpegPath();

    try {
      await execFileAsync(ffmpeg, [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=320x240:d=1.5:r=10',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1.5',
        '-shortest',
        '-c:v',
        'mpeg4',
        '-c:a',
        'aac',
        videoPath
      ]);

      await execFileAsync(ffmpeg, [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-i',
        videoPath,
        '-t',
        '1.0',
        '-vf',
        'fps=5,scale=160:-1',
        gifPath
      ]);

      fs.writeFileSync(badPath, Buffer.from('corrupt video bytes'));

      const meta = await probeVideoFile(videoPath);
      assert.equal(meta.width, 320);
      assert.equal(meta.height, 240);
      assert.equal(meta.hasAudio, true);
      assert.ok(meta.durationSec > 1.0);

      const frame = await extractVideoFrame(videoPath, 0.5, { maxDimension: 200, durationSec: meta.durationSec });
      assert.equal(frame.mimeType, 'image/jpeg');
      assert.equal(frame.buffer[0], 0xff);
      assert.equal(frame.buffer[1], 0xd8);
      assert.ok(frame.width > 0 && frame.width <= 200);

      const gifFrames = await extractGifFrames(gifPath, 3, { maxDimension: 160, durationSec: 1.0 });
      assert.ok(gifFrames.length >= 2);
      assert.equal(gifFrames[0].mimeType, 'image/jpeg');

      const audio = await extractAudioChunks(videoPath, {
        format: 'wav',
        maxChunkDurationSec: 110,
        totalDurationSec: meta.durationSec
      });
      try {
        assert.equal(audio.chunks.length, 1);
        assert.equal(audio.chunks[0].mimeType, 'audio/wav');
        assert.equal(audio.chunks[0].buffer.subarray(0, 4).toString('ascii'), 'RIFF');
      } finally {
        audio.cleanup();
      }

      await assert.rejects(() => probeVideoFile(badPath), /corrupt|unsupported/i);
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  });
});
