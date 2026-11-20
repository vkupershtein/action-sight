const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const assetsDirectory = path.join(__dirname, '../assets');
const windowsSizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const macSizes = new Map([[16, 'icp4'], [32, 'icp5'], [64, 'icp6'], [128, 'ic07'],
  [256, 'ic08'], [512, 'ic09'], [1024, 'ic10']]);

/** Rasterize original artwork on transparent square canvases without distorting its aspect ratio. */
async function renderFrames(window, filename, mimeType, sizes) {
  const data = fs.readFileSync(path.join(assetsDirectory, filename)).toString('base64');
  const encoded = await window.webContents.executeJavaScript(`(async () => {
    const image = new Image();
    image.src = 'data:${mimeType};base64,${data}';
    await image.decode();
    return ${JSON.stringify(sizes)}.map(size => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const scale = size / Math.max(image.naturalWidth, image.naturalHeight);
      const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
      const context = canvas.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
      return [size, canvas.toDataURL('image/png').split(',')[1]];
    });
  })()`);
  return new Map(encoded.map(([size, png]) => [size, Buffer.from(png, 'base64')]));
}

/** Encode a Windows icon directory with PNG frames for standard and scaled desktop/tray sizes. */
function encodeIco(frames) {
  const directory = Buffer.alloc(6 + frames.size * 16);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(frames.size, 4);
  let offset = directory.length;
  const images = [];
  let index = 0;
  for (const [size, png] of frames) {
    const entry = 6 + index++ * 16;
    directory[entry] = directory[entry + 1] = size === 256 ? 0 : size;
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(png.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    images.push(png);
    offset += png.length;
  }
  return Buffer.concat([directory, ...images]);
}

/** Encode macOS icon elements with PNG artwork through the 1024px Retina Dock representation. */
function encodeIcns(frames) {
  const chunks = [];
  for (const [size, type] of macSizes) {
    const png = frames.get(size);
    const header = Buffer.alloc(8);
    header.write(type, 0, 4, 'ascii');
    header.writeUInt32BE(png.length + 8, 4);
    chunks.push(header, png);
  }
  const header = Buffer.alloc(8);
  header.write('icns', 0, 4, 'ascii');
  header.writeUInt32BE(8 + chunks.reduce((length, chunk) => length + chunk.length, 0), 4);
  return Buffer.concat([header, ...chunks]);
}

/** Generate desktop/Dock containers from the Figma SVG and the Windows tray from the blue/orange header mark. */
async function generateIcons() {
  await app.whenReady();
  const window = new BrowserWindow({ show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'icon-generation' } });
  try {
    await window.loadURL('data:text/html,<html></html>');
    const sizes = [...new Set([...windowsSizes, ...macSizes.keys()])].sort((a, b) => a - b);
    const full = await renderFrames(window, 'icon.svg', 'image/svg+xml', sizes);
    const tray = await renderFrames(window, 'top_left_blue.png', 'image/png', windowsSizes);
    fs.writeFileSync(path.join(assetsDirectory, 'icon.png'), full.get(1024));
    fs.writeFileSync(path.join(assetsDirectory, 'icon.ico'), encodeIco(new Map(windowsSizes.map(size => [size, full.get(size)]))));
    fs.writeFileSync(path.join(assetsDirectory, 'icon.icns'), encodeIcns(full));
    fs.writeFileSync(path.join(assetsDirectory, 'tray.ico'), encodeIco(tray));
    console.log('Generated full desktop/Dock icons and the blue/orange circular Windows tray icon.');
  } finally {
    window.destroy();
  }
}

generateIcons().then(() => app.exit(0)).catch(error => { console.error(error); app.exit(1); });
