import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AttachmentManager } from '../attachment-manager';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'actionsight-att-test-'));
}

test('AttachmentManager persists images, screenshots, and PDFs with unique filenames and extracted PDF text', async () => {
  const tmpDir = createTempDir();
  const sourceDir = path.join(tmpDir, 'sources');
  const storeDir = path.join(tmpDir, 'store');
  fs.mkdirSync(sourceDir, { recursive: true });

  const localImgPath = path.join(sourceDir, 'diagram.png');
  fs.writeFileSync(localImgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]));

  const localPdfPath = path.join(sourceDir, 'spec.pdf');
  fs.writeFileSync(localPdfPath, Buffer.from('%PDF-1.4 fake pdf bytes'));

  const manager = new AttachmentManager({
    baseDir: storeDir,
    extractPdfText: async () => 'Extracted PDF specification text'
  });

  const turn1 = await manager.persistTurnAttachments('conv-1', [
    { kind: 'image', name: 'diagram.png', path: localImgPath, source: 'file' },
    { kind: 'image', name: 'screenshot.png', dataUrl: 'data:image/png;base64,AAEC', source: 'screenshot' },
    { kind: 'image', name: 'screenshot.png', dataUrl: 'data:image/png;base64,AwQF', source: 'screenshot' },
    { kind: 'pdf', name: 'spec.pdf', path: localPdfPath, source: 'file' }
  ]);

  assert.equal(turn1.length, 4);
  assert.deepEqual(
    turn1.map((item) => item.name),
    ['diagram.png', 'screenshot.png', 'screenshot-2.png', 'spec.pdf']
  );
  assert.ok(turn1[3].extractedTextPath);

  const turn2 = await manager.persistTurnAttachments(
    'conv-1',
    [{ kind: 'image', name: 'screenshot.png', dataUrl: 'data:image/png;base64,BwgJ', source: 'screenshot' }],
    turn1
  );
  assert.equal(turn2.length, 1);
  assert.equal(turn2[0].name, 'screenshot-3.png');

  const preview = manager.readAttachmentPreview(turn1[1].relativePath, turn1[1].mimeType);
  assert.equal(preview.success, true);
  assert.ok(preview.dataUrl?.startsWith('data:image/png;base64,'));

  manager.deleteConversationAttachments('conv-1');
  assert.equal(fs.existsSync(path.join(storeDir, 'conv-1')), false);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('AttachmentManager hydrates multi-turn messages with filename labels, native vs extracted PDF, binary cap, and missing files', async () => {
  const tmpDir = createTempDir();
  const storeDir = path.join(tmpDir, 'store');

  const manager = new AttachmentManager({
    baseDir: storeDir,
    maxBinaryAttachments: 2,
    extractPdfText: async () => 'Selectable PDF body'
  });

  const turn1Meta = await manager.persistTurnAttachments('conv-2', [
    { kind: 'image', name: 'old-chart.png', dataUrl: 'data:image/png;base64,AQID', source: 'file' },
    { kind: 'pdf', name: 'report.pdf', dataUrl: 'data:application/pdf;base64,JVBERi0xLjQK', source: 'file' }
  ]);

  const turn2Meta = await manager.persistTurnAttachments(
    'conv-2',
    [{ kind: 'image', name: 'latest.png', dataUrl: 'data:image/png;base64,BAUG', source: 'screenshot' }],
    turn1Meta
  );

  const messages = [
    { role: 'user', content: 'Compare these', attachments: turn1Meta },
    { role: 'assistant', content: 'Sure, I see them.' },
    { role: 'user', content: '', attachments: turn2Meta }
  ];

  const nativeHydrated = await manager.hydrateMessagesForProvider(messages, { supportsNativePdf: true });
  assert.equal(nativeHydrated.length, 3);
  const nativeTurn1Parts = nativeHydrated[0].content as Array<Record<string, unknown>>;
  assert.equal(nativeTurn1Parts[0].text, 'Compare these');
  assert.equal(nativeTurn1Parts[1].text, '[Previously attached image: old-chart.png — omitted to save context]');
  assert.equal(nativeTurn1Parts[2].text, '[Attached PDF: report.pdf]');
  assert.equal(nativeTurn1Parts[3].type, 'file');
  assert.equal(nativeTurn1Parts[3].filename, 'report.pdf');

  const nativeTurn2Parts = nativeHydrated[2].content as Array<Record<string, unknown>>;
  assert.equal(nativeTurn2Parts[0].text, '[Attached image: latest.png]');
  assert.equal(nativeTurn2Parts[1].type, 'image');

  const nonNativeHydrated = await manager.hydrateMessagesForProvider(messages, { supportsNativePdf: false });
  const nonNativeTurn1Parts = nonNativeHydrated[0].content as Array<Record<string, unknown>>;
  assert.equal(nonNativeTurn1Parts[1].text, '[Attached image: old-chart.png]');
  assert.equal(nonNativeTurn1Parts[2].type, 'image');
  assert.equal(nonNativeTurn1Parts[3].text, '[Attached PDF: report.pdf]\n\nSelectable PDF body');

  fs.unlinkSync(path.join(storeDir, turn2Meta[0].relativePath));
  const missingHydrated = await manager.hydrateMessagesForProvider(messages, { supportsNativePdf: true });
  const missingTurn2Parts = missingHydrated[2].content as Array<Record<string, unknown>>;
  assert.equal(
    missingTurn2Parts[0].text,
    '[Previously attached image: latest.png — file not available on this device]'
  );

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('AttachmentManager reports scanned PDF notice when no selectable text exists on non-native PDF provider', async () => {
  const tmpDir = createTempDir();
  const manager = new AttachmentManager({
    baseDir: path.join(tmpDir, 'store'),
    extractPdfText: async () => ''
  });

  const meta = await manager.persistTurnAttachments('conv-scan', [
    { kind: 'pdf', name: 'scan.pdf', dataUrl: 'data:application/pdf;base64,JVBERi0xLjQK' }
  ]);

  const hydrated = await manager.hydrateMessagesForProvider(
    [{ role: 'user', content: 'Read this', attachments: meta }],
    { supportsNativePdf: false }
  );

  const parts = hydrated[0].content as Array<Record<string, unknown>>;
  assert.match(String(parts[1].text), /no selectable text could be extracted/i);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('AttachmentManager inspects documents, persists truncated content, replays across turns, and creates scoped partial-read tools', async () => {
  const tmpDir = createTempDir();
  const sourceDir = path.join(tmpDir, 'sources');
  const storeDir = path.join(tmpDir, 'store');
  fs.mkdirSync(sourceDir, { recursive: true });

  const longLines = Array.from({ length: 120 }, (_, i) => `row-${i + 1}: payload-${i + 1}`);
  const longDocPath = path.join(sourceDir, 'server.log');
  fs.writeFileSync(longDocPath, longLines.join('\n'), 'utf8');

  const legacyDocPath = path.join(sourceDir, 'old.doc');
  fs.writeFileSync(legacyDocPath, Buffer.from('legacy'));

  const binaryPath = path.join(sourceDir, 'raw.dat');
  fs.writeFileSync(binaryPath, Buffer.from([0x00, 0x01, 0x02, 0x03]));

  const manager = new AttachmentManager({
    baseDir: storeDir,
    maxDocumentChars: 200
  });

  const inspectedValid = await manager.inspectAttachmentFile({ path: longDocPath, name: 'server.log' });
  assert.equal(inspectedValid.success, true);
  assert.equal(inspectedValid.attachment?.kind, 'document');
  assert.equal(inspectedValid.attachment?.truncated, true);
  assert.ok((inspectedValid.attachment?.charCount ?? 0) > 0);

  const inspectedLegacy = await manager.inspectAttachmentFile({ path: legacyDocPath, name: 'old.doc' });
  assert.equal(inspectedLegacy.success, false);
  assert.match(inspectedLegacy.error || '', /\.docx/i);

  const inspectedBinary = await manager.inspectAttachmentFile({ path: binaryPath, name: 'raw.dat' });
  assert.equal(inspectedBinary.success, false);
  assert.match(inspectedBinary.error || '', /binary/i);

  const persisted = await manager.persistTurnAttachments('conv-doc', [
    { kind: 'document', name: 'server.log', path: longDocPath, source: 'file' }
  ]);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].kind, 'document');
  assert.equal(persisted[0].truncated, true);
  assert.ok(persisted[0].extractedTextPath);

  const hydrated = await manager.hydrateMessagesForProvider(
    [{ role: 'user', content: 'Find row 99', attachments: persisted }],
    { supportsNativePdf: true }
  );
  const parts = hydrated[0].content as Array<Record<string, unknown>>;
  assert.match(String(parts[1].text), /\[Attached file: server\.log\]/);
  assert.match(String(parts[1].text), new RegExp(`attachmentId: "${persisted[0].id}"`));

  const noTools = manager.createToolsForMessages(
    [{ role: 'user', content: 'Hi', attachments: [{ ...persisted[0], truncated: false }] }],
    { supportsNativePdf: true }
  );
  assert.equal(noTools, null);

  const tools = manager.createToolsForMessages(
    [{ role: 'user', content: 'Find row 99', attachments: persisted }],
    { supportsNativePdf: true }
  );
  assert.ok(tools);
  const readTool = tools.read_attachment as { execute: (args: Record<string, unknown>) => Promise<Record<string, unknown>> };
  const searchTool = tools.search_attachment as { execute: (args: Record<string, unknown>) => Promise<Record<string, unknown>> };

  const blocked = await readTool.execute({ attachmentId: 'unknown-id' });
  assert.equal(blocked.ok, false);

  const sliceResult = await readTool.execute({
    attachmentId: persisted[0].id,
    startLine: 98,
    endLine: 100
  });
  assert.equal(sliceResult.ok, true);
  assert.match(String(sliceResult.content), /row-99: payload-99/);

  const searchResult = await searchTool.execute({
    attachmentId: persisted[0].id,
    query: 'payload-115'
  });
  assert.equal(searchResult.ok, true);
  assert.equal(searchResult.totalMatches, 1);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('AttachmentManager persists, hydrates, respects binary budget, and copies embedded document images', async () => {
  const tmpDir = createTempDir();
  const sourceDir = path.join(tmpDir, 'sources');
  const storeDir = path.join(tmpDir, 'store');
  fs.mkdirSync(sourceDir, { recursive: true });

  const docPath = path.join(sourceDir, 'report.docx');
  fs.writeFileSync(docPath, Buffer.from('mock docx'));

  const img1 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01]);
  const img2 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x02]);
  const manager = new AttachmentManager({
    baseDir: storeDir,
    maxBinaryAttachments: 1,
    extractDocumentContent: async () => ({
      format: 'docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      text: 'Summary text\n\n[Embedded image: image-1.png]\n\n[Embedded image: image-2.png]',
      fullCharCount: 70,
      charCount: 70,
      truncated: false,
      embeddedImageCount: 2,
      embeddedImages: [
        { name: 'image-1.png', mimeType: 'image/png', buffer: img1 },
        { name: 'image-2.png', mimeType: 'image/png', buffer: img2 }
      ]
    })
  });

  const persisted = await manager.persistTurnAttachments('conv-emb', [
    { kind: 'document', name: 'report.docx', path: docPath, source: 'file' }
  ]);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].embeddedImages?.length, 2);

  const hydrated = await manager.hydrateMessagesForProvider(
    [{ role: 'user', content: 'Analyze figures', attachments: persisted }],
    { supportsNativePdf: true }
  );
  const parts = hydrated[0].content as Array<Record<string, unknown>>;
  assert.match(String(parts[1].text), /\[Attached file: report\.docx\]/);
  assert.match(String(parts[2].text), /omitted to save context/i);
  assert.equal(parts[3].text, '[Embedded image from report.docx: image-2.png]');
  assert.equal(parts[4].type, 'image');
  assert.ok(String(parts[4].image).startsWith('data:image/png;base64,'));

  const copiedJson = manager.copyTurnAttachments(JSON.stringify(persisted), 'conv-emb-fork');
  assert.ok(copiedJson);
  const copied = JSON.parse(copiedJson) as Array<{ embeddedImages?: Array<{ relativePath: string }> }>;
  assert.equal(copied[0].embeddedImages?.length, 2);
  assert.ok(copied[0].embeddedImages?.[0].relativePath.startsWith('conv-emb-fork/'));
  assert.equal(fs.existsSync(path.join(storeDir, copied[0].embeddedImages?.[0].relativePath || '')), true);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('AttachmentManager inspects, persists, routes, and exposes tools for GIF and video attachments', async () => {
  const tmpDir = createTempDir();
  const sourceDir = path.join(tmpDir, 'sources');
  const storeDir = path.join(tmpDir, 'store');
  fs.mkdirSync(sourceDir, { recursive: true });

  const gifPath = path.join(sourceDir, 'anim.gif');
  fs.writeFileSync(gifPath, Buffer.from('GIF89a_mock'));

  const videoPath = path.join(sourceDir, 'demo.mp4');
  fs.writeFileSync(videoPath, Buffer.from('mock_video_bytes'));

  const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  let geminiUploadCount = 0;

  const manager = new AttachmentManager({
    baseDir: storeDir,
    mediaInspector: {
      inspectGifFile: () => ({
        width: 400,
        height: 300,
        frameCount: 4,
        durationSec: 2.0,
        isAnimated: true
      }),
      probeVideoFile: async () => ({
        durationSec: 90,
        width: 1280,
        height: 720,
        fps: 30,
        hasAudio: true,
        videoCodec: 'h264',
        audioCodec: 'aac'
      }),
      extractVideoFrame: async (_p, ts) => ({
        timestampSec: ts,
        width: 320,
        height: 180,
        mimeType: 'image/jpeg',
        buffer: fakeJpeg
      }),
      extractVideoFrames: async (_p, timestamps) => timestamps.map((ts) => ({
        timestampSec: ts,
        width: 640,
        height: 360,
        mimeType: 'image/jpeg',
        buffer: fakeJpeg
      })),
      extractGifFrames: async () => [
        { timestampSec: 0, width: 400, height: 300, mimeType: 'image/jpeg', buffer: fakeJpeg },
        { timestampSec: 1.0, width: 400, height: 300, mimeType: 'image/jpeg', buffer: fakeJpeg }
      ]
    },
    audioTranscriptionService: {
      getCapability: () => ({ available: true }),
      transcribeVideoFile: async () => ({
        text: 'Welcome to the walkthrough.',
        formattedTranscript: '[0:00 - 1:30] Welcome to the walkthrough.',
        providerId: 'openai',
        providerLabel: 'OpenAI',
        segments: [{ startSec: 0, endSec: 90, text: 'Welcome to the walkthrough.' }]
      })
    },
    uploadGeminiFile: async () => {
      geminiUploadCount += 1;
      return {
        name: 'files/abc123',
        uri: 'https://generativelanguage.googleapis.com/v1beta/files/abc123',
        expiresAt: Date.now() + 60_000
      };
    }
  });

  const inspectedGif = await manager.inspectAttachmentFile({ path: gifPath, name: 'anim.gif' });
  assert.equal(inspectedGif.success, true);
  assert.equal(inspectedGif.attachment?.kind, 'gif');
  assert.equal(inspectedGif.attachment?.isAnimated, true);

  const inspectedVideo = await manager.inspectAttachmentFile({ path: videoPath, name: 'demo.mp4' });
  assert.equal(inspectedVideo.success, true);
  assert.equal(inspectedVideo.attachment?.kind, 'video');
  assert.equal(inspectedVideo.attachment?.durationSec, 90);
  assert.ok(inspectedVideo.attachment?.previewDataUrl?.startsWith('data:image/jpeg;base64,'));

  const persisted = await manager.persistTurnAttachments('conv-media', [
    { kind: 'gif', name: 'anim.gif', path: gifPath, source: 'file' },
    { kind: 'video', name: 'demo.mp4', path: videoPath, source: 'file' }
  ]);
  assert.equal(persisted.length, 2);
  assert.equal(persisted[0].keyframes?.length, 2);
  assert.ok((persisted[1].keyframes?.length ?? 0) > 0);

  const nativeInline = await manager.hydrateMessagesForProvider(
    [{ role: 'user', content: 'Analyze media', attachments: [persisted[1]] }],
    { supportsNativePdf: true, supportsNativeVideo: true, providerId: 'google', modelId: 'google:gemini-3.6-flash', credential: 'g-key' }
  );
  const inlineParts = nativeInline[0].content as Array<Record<string, unknown>>;
  assert.equal(inlineParts[2].type, 'file');
  assert.equal(inlineParts[2].mediaType, 'video/mp4');

  const largeVideoMeta = { ...persisted[1], sizeBytes: 80 * 1024 * 1024, sourcePath: videoPath };
  const geminiFiles = await manager.hydrateMessagesForProvider(
    [{ role: 'user', content: 'Analyze large video', attachments: [largeVideoMeta] }],
    { supportsNativePdf: true, supportsNativeVideo: true, providerId: 'google', modelId: 'google:gemini-3.6-flash', credential: 'g-key' }
  );
  const geminiParts = geminiFiles[0].content as Array<Record<string, unknown>>;
  assert.equal(geminiUploadCount, 1);
  assert.equal(geminiParts[2].type, 'file');
  assert.equal(geminiParts[2].data instanceof URL, true);

  const fallbackHydrated = await manager.hydrateMessagesForProvider(
    [{ role: 'user', content: 'Analyze video', attachments: persisted }],
    { supportsNativePdf: false, supportsNativeVideo: false, providerId: 'anthropic', modelId: 'anthropic:claude-sonnet-5' }
  );
  const fallbackParts = fallbackHydrated[0].content as Array<Record<string, unknown>>;
  assert.ok(fallbackParts.some((part) => String(part.text || '').includes('Welcome to the walkthrough.')));
  assert.ok(fallbackParts.some((part) => part.type === 'image'));

  const tools = manager.createToolsForMessages(
    [{ role: 'user', content: 'Zoom in', attachments: [persisted[1]] }],
    { supportsNativePdf: false, supportsNativeVideo: false }
  );
  assert.ok(tools);
  const inspectFramesTool = tools.inspect_video_frames as {
    execute: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
    toModelOutput: (opts: { output: Record<string, unknown> }) => { type: string; value: unknown[] };
  };
  const frameOut = await inspectFramesTool.execute({
    attachmentId: persisted[1].id,
    timestampsSec: [10, 20]
  });
  assert.equal(frameOut.ok, true);
  const modelOut = inspectFramesTool.toModelOutput({ output: frameOut });
  assert.equal(modelOut.type, 'content');
  assert.ok(modelOut.value.some((item) => (item as { type?: string }).type === 'image-data'));

  const searchTranscriptTool = tools.search_video_transcript as {
    execute: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  };
  const searchOut = await searchTranscriptTool.execute({
    attachmentId: persisted[1].id,
    query: 'walkthrough'
  });
  assert.equal(searchOut.ok, true);
  assert.equal(searchOut.totalMatches, 1);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
