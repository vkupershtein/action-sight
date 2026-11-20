const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

/** Refresh the macOS icon when its full-artwork PNG source is newer than the existing container. */
function generateIcns() {
  if (process.platform !== 'darwin') {
    console.log('[generate-icns] Skipping: Not on macOS');
    return;
  }

  const assetsDir = path.join(__dirname, '..', 'assets');
  const pngPath = path.join(assetsDir, 'icon.png');
  const icnsPath = path.join(assetsDir, 'icon.icns');

  if (!fs.existsSync(pngPath)) {
    console.error(`[generate-icns] Error: Source PNG not found at ${pngPath}`);
    process.exit(1);
  }

  if (fs.existsSync(icnsPath) && fs.statSync(icnsPath).mtimeMs >= fs.statSync(pngPath).mtimeMs) {
    console.log(`[generate-icns] icon.icns already exists at ${icnsPath}`);
    return;
  }

  console.log(`[generate-icns] Generating icon.icns from ${pngPath}...`);

  const iconsetDir = path.join(assetsDir, 'icon.iconset');
  if (!fs.existsSync(iconsetDir)) {
    fs.mkdirSync(iconsetDir);
  }

  const sizes = [
    { size: 16, name: 'icon_16x16.png' },
    { size: 32, name: 'icon_16x16@2x.png' },
    { size: 32, name: 'icon_32x32.png' },
    { size: 64, name: 'icon_32x32@2x.png' },
    { size: 128, name: 'icon_128x128.png' },
    { size: 256, name: 'icon_128x128@2x.png' },
    { size: 256, name: 'icon_256x256.png' },
    { size: 512, name: 'icon_256x256@2x.png' },
    { size: 512, name: 'icon_512x512.png' },
    { size: 1024, name: 'icon_512x512@2x.png' }
  ];

  try {
    for (const item of sizes) {
      const destPath = path.join(iconsetDir, item.name);
      const cmd = `sips -z ${item.size} ${item.size} "${pngPath}" --out "${destPath}"`;
      execSync(cmd, { stdio: 'ignore' });
    }

    console.log('[generate-icns] Compiling icon.iconset to icon.icns...');
    execSync(`iconutil -c icns "${iconsetDir}"`, { stdio: 'inherit' });
    console.log('[generate-icns] Clean up temporary iconset directory...');
    fs.rmSync(iconsetDir, { recursive: true, force: true });
    
    if (fs.existsSync(icnsPath)) {
      console.log(`[generate-icns] Success! icon.icns generated at ${icnsPath}`);
    } else {
      console.error('[generate-icns] Failed to generate icon.icns');
    }
  } catch (error) {
    console.error('[generate-icns] Error compiling icns:', error.message);
    // Cleanup on error
    if (fs.existsSync(iconsetDir)) {
      fs.rmSync(iconsetDir, { recursive: true, force: true });
    }
  }
}

generateIcns();
