import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import snappyjs from 'snappyjs';
import {
  classifyDocumentPath,
  extractBufferContent,
  extractFileContent,
  isLikelyBinaryBuffer,
  searchFileContent
} from '../file-content-extractor';

/**
 * Create an isolated temporary directory for extractor test fixtures.
 * @returns {string}
 */
function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'actionsight-extractor-test-'));
}

/**
 * Encode a positive integer as a protobuf base-128 varint.
 * @param {number} value - Non-negative integer to encode.
 * @returns {number[]}
 */
function encodeVarint(value: number): number[] {
  const bytes: number[] = [];
  let remaining = value;
  do {
    let byte = remaining & 0x7f;
    remaining = Math.floor(remaining / 128);
    if (remaining > 0) {
      byte |= 0x80;
    }
    bytes.push(byte);
  } while (remaining > 0);
  return bytes;
}

/**
 * Build a minimal Snappy-compressed IWA buffer containing UTF-8 strings in protobuf field 1.
 * @param {string[]} strings - Text strings to embed as slide content.
 * @returns {Buffer}
 */
function buildSyntheticIwaBuffer(strings: string[]): Buffer {
  const messageBytes: number[] = [];
  for (const text of strings) {
    const utf8 = Buffer.from(text, 'utf8');
    messageBytes.push(0x0a, ...encodeVarint(utf8.length), ...utf8);
  }
  const framed = Uint8Array.from([...encodeVarint(messageBytes.length), ...messageBytes]);
  const compressed = snappyjs.compress(framed);
  const header = Buffer.alloc(4);
  header[0] = 0x00;
  header[1] = compressed.length & 0xff;
  header[2] = (compressed.length >> 8) & 0xff;
  header[3] = (compressed.length >> 16) & 0xff;
  return Buffer.concat([header, Buffer.from(compressed)]);
}

/**
 * Build a minimal valid DOCX OOXML archive buffer with heading, paragraph, list, and table.
 * @returns {Promise<Buffer>}
 */
async function buildSyntheticDocxBuffer(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
      <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
    </Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
    </Relationships>`);
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
    </Relationships>`);
  zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8"?>
    <w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
    </w:styles>`);
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Quarterly Report</w:t></w:r></w:p>
        <w:p><w:r><w:t>Revenue grew steadily this quarter.</w:t></w:r></w:p>
        <w:tbl>
          <w:tr>
            <w:tc><w:p><w:r><w:t>Region</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>Sales</w:t></w:r></w:p></w:tc>
          </w:tr>
          <w:tr>
            <w:tc><w:p><w:r><w:t>Europe</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>1200</w:t></w:r></w:p></w:tc>
          </w:tr>
        </w:tbl>
      </w:body>
    </w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

/**
 * Build a minimal PPTX archive buffer with 3 ordered slides and speaker notes on slide 2.
 * @returns {Promise<Buffer>}
 */
async function buildSyntheticPptxBuffer(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('ppt/slides/slide1.xml', `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Intro &amp; Overview</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`);
  zip.file('ppt/slides/slide2.xml', `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Key Metrics</a:t></a:r></a:p><a:p><a:r><a:t>Conversion reached 4.5%</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`);
  zip.file('ppt/slides/_rels/slide2.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide2.xml"/></Relationships>`);
  zip.file('ppt/notesSlides/notesSlide2.xml', `<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Mention seasonality caveat.</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`);
  zip.file('ppt/slides/slide3.xml', `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Next Steps</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

test('classifyDocumentPath rejects legacy Office and binary extensions and accepts code/extensionless files', () => {
  const docRes = classifyDocumentPath('report.doc');
  assert.equal(docRes.supported, false);
  if (!docRes.supported) {
    assert.match(docRes.error, /\.docx/i);
  }

  const xlsRes = classifyDocumentPath('sheet.xls');
  assert.equal(xlsRes.supported, false);
  if (!xlsRes.supported) {
    assert.match(xlsRes.error, /\.xlsx/i);
  }

  const pptRes = classifyDocumentPath('deck.ppt');
  assert.equal(pptRes.supported, false);
  if (!pptRes.supported) {
    assert.match(pptRes.error, /\.pptx/i);
  }

  const zipRes = classifyDocumentPath('archive.zip');
  assert.equal(zipRes.supported, false);

  const makefileRes = classifyDocumentPath('Makefile');
  assert.equal(makefileRes.supported, true);
  if (makefileRes.supported) {
    assert.equal(makefileRes.format, 'text');
    assert.equal(makefileRes.requiresBinaryCheck, true);
  }
});

test('extractFileContent handles UTF-8 text/code, line slicing, truncation, binary rejection, and size limit', async () => {
  const tmpDir = createTempDir();
  const textPath = path.join(tmpDir, 'notes.ts');
  const lines = Array.from({ length: 20 }, (_, i) => `const line${i + 1} = "value-${i + 1}";`);
  fs.writeFileSync(textPath, lines.join('\n'), 'utf8');

  const full = await extractFileContent(textPath);
  assert.equal(full.format, 'text');
  assert.equal(full.truncated, false);
  assert.equal(full.structure?.totalLines, 20);

  const sliced = await extractFileContent(textPath, { startLine: 5, endLine: 7 });
  assert.equal(sliced.truncated, true);
  assert.equal(sliced.text, lines.slice(4, 7).join('\n'));
  assert.match(sliced.truncationSummary || '', /5-7 of 20/);

  const capped = await extractFileContent(textPath, { maxChars: 90 });
  assert.equal(capped.truncated, true);
  assert.match(capped.text, /Truncated at 90 chars/);

  const binaryPath = path.join(tmpDir, 'mystery.dat');
  fs.writeFileSync(binaryPath, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01, 0x02]));
  assert.equal(isLikelyBinaryBuffer(fs.readFileSync(binaryPath)), true);
  await assert.rejects(() => extractFileContent(binaryPath), /Binary files are not supported/i);

  const oversizedPath = path.join(tmpDir, 'big.txt');
  fs.writeFileSync(oversizedPath, 'a'.repeat(2048), 'utf8');
  await assert.rejects(() => extractFileContent(oversizedPath, { maxFileBytes: 1024 }), /too large/i);

  const searchRes = await searchFileContent(textPath, 'VALUE-14');
  assert.equal(searchRes.totalMatches, 1);
  assert.equal(searchRes.matches[0].lineNumber, 14);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('extractFileContent preserves raw CSV/TSV without Markdown table conversion', async () => {
  const tmpDir = createTempDir();
  const csvPath = path.join(tmpDir, 'data.csv');
  fs.writeFileSync(csvPath, 'name,amount\nAlice,10\nBob,25\n', 'utf8');

  const result = await extractFileContent(csvPath);
  assert.equal(result.format, 'csv');
  assert.equal(result.text, 'name,amount\nAlice,10\nBob,25\n');
  assert.equal(result.text.includes('|'), false);

  const searchRes = await searchFileContent(csvPath, 'bob');
  assert.equal(searchRes.totalMatches, 1);
  assert.equal(searchRes.matches[0].lineNumber, 3);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('extractFileContent extracts multi-sheet XLSX as compact CSV with slicing and search', async () => {
  const tmpDir = createTempDir();
  const xlsxPath = path.join(tmpDir, 'sales.xlsx');
  const wb = new ExcelJS.Workbook();
  const summary = wb.addWorksheet('Summary');
  summary.addRow(['Metric', 'Value']);
  summary.addRow(['Total', { formula: 'SUM(1,2)', result: 3 }]);
  summary.addRow(['Updated', new Date('2026-01-15T00:00:00.000Z')]);

  const returns = wb.addWorksheet('Returns');
  returns.addRow(['Order', 'Reason']);
  for (let i = 1; i <= 10; i += 1) {
    returns.addRow([`ORD-${i}`, i === 8 ? 'Damaged refund' : 'Changed mind']);
  }
  await wb.xlsx.writeFile(xlsxPath);

  const full = await extractFileContent(xlsxPath);
  assert.equal(full.format, 'xlsx');
  assert.match(full.text, /## Sheet: Summary \(rows 1-3 of 3\)/);
  assert.match(full.text, /Total,3/);
  assert.match(full.text, /2026-01-15T00:00:00.000Z/);
  assert.match(full.text, /## Sheet: Returns \(rows 1-11 of 11\)/);

  const sliced = await extractFileContent(xlsxPath, { sheetName: 'Returns', startRow: 2, maxRows: 3 });
  assert.equal(sliced.truncated, true);
  assert.match(sliced.text, /ORD-1/);
  assert.match(sliced.text, /ORD-3/);
  assert.equal(sliced.text.includes('ORD-4'), false);

  const capped = await extractFileContent(xlsxPath, { maxChars: 120 });
  assert.equal(capped.truncated, true);
  assert.match(capped.truncationSummary || '', /"Summary" \(3 rows\)/);
  assert.match(capped.truncationSummary || '', /"Returns" \(11 rows\)/);

  const searchRes = await searchFileContent(xlsxPath, 'damaged refund');
  assert.equal(searchRes.totalMatches, 1);
  assert.equal(searchRes.matches[0].sheetName, 'Returns');
  assert.equal(searchRes.matches[0].rowNumber, 9);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('extractBufferContent converts DOCX to clean Markdown via mammoth and turndown', async () => {
  const docxBuffer = await buildSyntheticDocxBuffer();
  const result = await extractBufferContent(docxBuffer, 'report.docx');
  assert.equal(result.format, 'docx');
  assert.match(result.text, /# Quarterly Report/);
  assert.match(result.text, /Revenue grew steadily this quarter\./);
  assert.match(result.text, /Europe/);
  assert.match(result.text, /1200/);
});

test('extractFileContent extracts PPTX slides in order with speaker notes and supports slide slicing', async () => {
  const tmpDir = createTempDir();
  const pptxPath = path.join(tmpDir, 'deck.pptx');
  fs.writeFileSync(pptxPath, await buildSyntheticPptxBuffer());

  const full = await extractFileContent(pptxPath);
  assert.equal(full.format, 'pptx');
  assert.equal(full.structure?.totalSlides, 3);
  assert.match(full.text, /## Slide 1\nIntro & Overview/);
  assert.match(full.text, /## Slide 2\nKey Metrics\nConversion reached 4\.5%\n\n### Speaker Notes\nMention seasonality caveat\./);
  assert.match(full.text, /## Slide 3\nNext Steps/);

  const sliced = await extractFileContent(pptxPath, { startSlide: 2, endSlide: 2 });
  assert.equal(sliced.truncated, true);
  assert.match(sliced.text, /Key Metrics/);
  assert.equal(sliced.text.includes('Intro & Overview'), false);

  const searchRes = await searchFileContent(pptxPath, 'seasonality');
  assert.equal(searchRes.totalMatches, 1);
  assert.equal(searchRes.matches[0].slideNumber, 2);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('extractFileContent extracts Keynote ZIP and macOS bundle directory and rejects corrupt .key', async () => {
  const tmpDir = createTempDir();
  const keyZipPath = path.join(tmpDir, 'talk.key');
  const zip = new JSZip();
  zip.file('Index/Slide-1.iwa', buildSyntheticIwaBuffer(['Welcome Keynote', 'Opening remarks']));
  zip.file('Index/Slide-2.iwa', buildSyntheticIwaBuffer(['Roadmap 2027', 'Launch milestone']));
  fs.writeFileSync(keyZipPath, await zip.generateAsync({ type: 'nodebuffer' }));

  const zipResult = await extractFileContent(keyZipPath);
  assert.equal(zipResult.format, 'keynote');
  assert.equal(zipResult.structure?.totalSlides, 2);
  assert.match(zipResult.text, /Welcome Keynote/);
  assert.match(zipResult.text, /Roadmap 2027/);

  const sliced = await extractFileContent(keyZipPath, { startSlide: 2, endSlide: 2 });
  assert.match(sliced.text, /Roadmap 2027/);
  assert.equal(sliced.text.includes('Welcome Keynote'), false);

  const bundleDir = path.join(tmpDir, 'bundle.key');
  fs.mkdirSync(path.join(bundleDir, 'Index'), { recursive: true });
  fs.writeFileSync(
    path.join(bundleDir, 'Index', 'Slide-1.iwa'),
    buildSyntheticIwaBuffer(['Bundle Slide Heading'])
  );
  const bundleResult = await extractFileContent(bundleDir);
  assert.equal(bundleResult.format, 'keynote');
  assert.match(bundleResult.text, /Bundle Slide Heading/);

  const corruptPath = path.join(tmpDir, 'encrypted.key');
  fs.writeFileSync(corruptPath, Buffer.from('not a valid keynote zip'));
  await assert.rejects(() => extractFileContent(corruptPath), /export it as \.pptx or \.pdf/i);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('extractFileContent slices and searches PDF pages cleanly', async () => {
  const tmpDir = createTempDir();
  const pdfPath = path.join(tmpDir, 'book.pdf');
  fs.writeFileSync(pdfPath, Buffer.from('%PDF-1.4 mock'));

  const pages = ['Alpha intro page', 'Beta methods page', 'Gamma conclusion target'];
  const sliced = await extractFileContent(pdfPath, {
    startPage: 2,
    endPage: 3,
    extractPdfPages: async () => pages
  });
  assert.equal(sliced.format, 'pdf');
  assert.equal(sliced.truncated, true);
  assert.equal(sliced.structure?.totalPages, 3);
  assert.match(sliced.text, /## Page 2\nBeta methods page/);
  assert.match(sliced.text, /## Page 3\nGamma conclusion target/);
  assert.equal(sliced.text.includes('Alpha intro page'), false);

  const searchRes = await searchFileContent(pdfPath, 'conclusion target', {
    extractPdfPages: async () => pages
  });
  assert.equal(searchRes.totalMatches, 1);
  assert.equal(searchRes.matches[0].pageNumber, 3);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('extractBufferContent extracts DOCX embedded PNG images separately without leaking base64 data URIs', async () => {
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Default Extension="png" ContentType="image/png"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
      <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
    </Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
    </Relationships>`);
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
      <Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
    </Relationships>`);
  zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8"?>
    <w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>`);
  zip.file('word/media/image1.png', pngBytes);
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
      xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
      xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
      xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
      xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
      <w:body>
        <w:p><w:r><w:t>Before figure</w:t></w:r></w:p>
        <w:tbl>
          <w:tr><w:tc>
            <w:p><w:r><w:drawing><wp:inline>
              <wp:docPr id="1" name="Chart" descr="Training loss curve"/>
              <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                <pic:pic><pic:blipFill><a:blip r:embed="rIdImg1"/></pic:blipFill></pic:pic>
              </a:graphicData></a:graphic>
            </wp:inline></w:drawing></w:r></w:p>
          </w:tc></w:tr>
        </w:tbl>
        <w:p><w:r><w:t>After figure</w:t></w:r></w:p>
      </w:body>
    </w:document>`);

  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  const result = await extractBufferContent(buffer, 'figures.docx');
  assert.equal(result.truncated, false);
  assert.equal(result.text.includes('data:image/'), false);
  assert.match(result.text, /\[Embedded image: image-1\.png — Training loss curve\]/);
  assert.match(result.text, /Before figure/);
  assert.match(result.text, /After figure/);
  assert.equal(result.embeddedImageCount, 1);
  assert.equal(result.embeddedImages?.length, 1);
  assert.equal(result.embeddedImages?.[0].mimeType, 'image/png');
  assert.deepEqual(result.embeddedImages?.[0].buffer, pngBytes);
});

test('extractBufferContent extracts PPTX embedded slide images and advances single-line truncation hint', async () => {
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
  const zip = new JSZip();
  zip.file('ppt/slides/slide1.xml', `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Diagram Slide</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`);
  zip.file('ppt/slides/_rels/slide1.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>`);
  zip.file('ppt/media/image1.png', pngBytes);

  const pptxRes = await extractBufferContent(await zip.generateAsync({ type: 'nodebuffer' }), 'slides.pptx');
  assert.match(pptxRes.text, /\[Embedded image: slide-image-1\.png\]/);
  assert.equal(pptxRes.embeddedImageCount, 1);
  assert.deepEqual(pptxRes.embeddedImages?.[0].buffer, pngBytes);

  const singleLongLine = `${'x'.repeat(250)}\nsecond line`;
  const truncRes = await extractBufferContent(Buffer.from(singleLongLine, 'utf8'), 'wide.txt', { maxChars: 100 });
  assert.equal(truncRes.truncated, true);
  assert.match(truncRes.truncationSummary || '', /advance to startLine 2/i);
});
