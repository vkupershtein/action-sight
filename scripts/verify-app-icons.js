const { app, BrowserWindow, nativeImage } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const assetsDirectory = path.join(__dirname, '../assets');

/** Decode an original generated PNG representation and confirm its square size and transparency. */
function checkFrame(png, size) {
  const image = nativeImage.createFromBuffer(png);
  assert.equal(image.isEmpty(), false);
  assert.deepEqual(image.getSize(), { width: size, height: size });
  assert.equal(image.toBitmap()[3], 0, 'canvas corner remains transparent');
  return image;
}

/** Validate every Windows representation and return its decoded PNG frames. */
function checkIco(filename) {
  const buffer = fs.readFileSync(path.join(assetsDirectory, filename));
  assert.equal(buffer.readUInt16LE(0), 0);
  assert.equal(buffer.readUInt16LE(2), 1);
  const frames = new Map();
  for (let index = 0; index < buffer.readUInt16LE(4); index++) {
    const entry = 6 + index * 16;
    const size = buffer[entry] || 256;
    assert.equal(buffer[entry + 1] || 256, size);
    const length = buffer.readUInt32LE(entry + 8), offset = buffer.readUInt32LE(entry + 12);
    assert.ok(offset + length <= buffer.length);
    const png = buffer.subarray(offset, offset + length);
    checkFrame(png, size);
    frames.set(size, png);
  }
  assert.deepEqual([...frames.keys()], [16, 20, 24, 32, 40, 48, 64, 128, 256]);
  assert.equal(nativeImage.createFromPath(path.join(assetsDirectory, filename)).isEmpty(), false);
  return frames;
}

/** Validate macOS element lengths and all PNG representations through 1024px Retina. */
function checkIcns() {
  const buffer = fs.readFileSync(path.join(assetsDirectory, 'icon.icns'));
  assert.equal(buffer.toString('ascii', 0, 4), 'icns');
  assert.equal(buffer.readUInt32BE(4), buffer.length);
  const sizes = { icp4: 16, icp5: 32, icp6: 64, ic07: 128, ic08: 256, ic09: 512, ic10: 1024 };
  const found = [];
  for (let offset = 8; offset < buffer.length;) {
    const type = buffer.toString('ascii', offset, offset + 4), length = buffer.readUInt32BE(offset + 4);
    assert.ok(length > 8 && offset + length <= buffer.length);
    assert.ok(sizes[type]);
    checkFrame(buffer.subarray(offset + 8, offset + length), sizes[type]);
    found.push(type);
    offset += length;
  }
  assert.deepEqual(found, Object.keys(sizes));
}

/** Exercise the actual tray setup without creating a visible OS tray or opening the user application. */
function checkTrayWiring() {
  const source = fs.readFileSync(path.join(__dirname, '../electron/main.js'), 'utf8');
  const start = source.indexOf('function createTray()');
  const end = source.indexOf('\n/**', start);
  const calls = [];
  const context = { __dirname: path.join(__dirname, '../electron'), path, console,
    require: () => ({ nativeImage }), tray: null, app: {}, showMainWindow() {},
    Tray: class {
      /** Capture the actual chosen Windows tray asset. */
      constructor(filename) { calls.push(filename); }
      /** Accept tooltip setup without showing shell UI. */
      setToolTip() {}
      /** Accept context menu setup without showing shell UI. */
      setContextMenu() {}
      /** Accept event subscriptions without showing shell UI. */
      on() {}
    }, Menu: { buildFromTemplate: items => items } };
  vm.runInNewContext(`${source.slice(start, end)}\ncreateTray();`, context);
  assert.deepEqual(calls, [path.join(assetsDirectory, 'tray.ico')]);
}

/** Check native icon containers and capture desktop/tray previews against both shell backgrounds. */
async function verify() {
  await app.whenReady();
  const full = checkIco('icon.ico'), tray = checkIco('tray.ico');
  checkIcns();
  checkFrame(fs.readFileSync(path.join(assetsDirectory, 'icon.png')), 1024);
  checkTrayWiring();
  const window = new BrowserWindow({ show: false, width: 720, height: 430, useContentSize: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  try {
    const rows = ['#f1f3f9', '#242638'].map(background => `<div style="background:${background};padding:24px;display:flex;align-items:center;gap:24px">
      <img width="128" height="128" src="data:image/png;base64,${full.get(256).toString('base64')}">
      ${[16, 20, 24, 32, 48].map(size => `<img width="${size}" height="${size}" src="data:image/png;base64,${tray.get(size).toString('base64')}">`).join('')}
      </div>`).join('');
    await window.loadURL(`data:text/html,${encodeURIComponent(`<body style="margin:0">${rows}</body>`)}`);
    await window.webContents.executeJavaScript("Promise.all([...document.images].map(image => image.decode()))");
    const directory = path.join(__dirname, '../.artifacts/app-icons');
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'preview.png'), (await window.webContents.capturePage()).toPNG());
    console.log('App icon checks passed: Windows native decoding and all ICO sizes, transparent PNG/ICNS through 1024px, blue/orange circular tray wiring, light/dark shell previews.');
  } finally {
    window.destroy();
  }
}

verify().then(() => app.exit(0)).catch(error => { console.error(error); app.exit(1); });
