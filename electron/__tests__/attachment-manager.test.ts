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

  const nativeHydrated = manager.hydrateMessagesForProvider(messages, { supportsNativePdf: true });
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

  const nonNativeHydrated = manager.hydrateMessagesForProvider(messages, { supportsNativePdf: false });
  const nonNativeTurn1Parts = nonNativeHydrated[0].content as Array<Record<string, unknown>>;
  assert.equal(nonNativeTurn1Parts[1].text, '[Attached image: old-chart.png]');
  assert.equal(nonNativeTurn1Parts[2].type, 'image');
  assert.equal(nonNativeTurn1Parts[3].text, '[Attached PDF: report.pdf]\n\nSelectable PDF body');

  fs.unlinkSync(path.join(storeDir, turn2Meta[0].relativePath));
  const missingHydrated = manager.hydrateMessagesForProvider(messages, { supportsNativePdf: true });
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

  const hydrated = manager.hydrateMessagesForProvider(
    [{ role: 'user', content: 'Read this', attachments: meta }],
    { supportsNativePdf: false }
  );

  const parts = hydrated[0].content as Array<Record<string, unknown>>;
  assert.match(String(parts[1].text), /no selectable text could be extracted/i);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
