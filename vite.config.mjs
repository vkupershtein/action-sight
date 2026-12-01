import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rendererRoot = path.resolve(__dirname, 'src/renderer');
const rendererOutDir = path.resolve(__dirname, 'dist/renderer');

/**
 * Create a Vite plugin that copies runtime-fetched renderer config files into dist/renderer.
 * @returns {import('vite').Plugin}
 */
function copyRendererStaticConfig() {
  return {
    name: 'copy-renderer-static-config',
    closeBundle() {
      const sourcePath = path.join(rendererRoot, 'config', 'tour-steps.json');
      const targetDir = path.join(rendererOutDir, 'config');
      const targetPath = path.join(targetDir, 'tour-steps.json');
      if (fs.existsSync(sourcePath)) {
        fs.mkdirSync(targetDir, { recursive: true });
        fs.copyFileSync(sourcePath, targetPath);
      }
    }
  };
}

export default defineConfig({
  root: rendererRoot,
  base: './',
  esbuild: {
    jsx: 'automatic',
    jsxImportSource: 'preact'
  },
  plugins: [copyRendererStaticConfig()],
  build: {
    outDir: rendererOutDir,
    emptyOutDir: true,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        index: path.join(rendererRoot, 'index.html'),
        'template-selector': path.join(rendererRoot, 'template-selector.html'),
        'snip-overlay': path.join(rendererRoot, 'snip-overlay.html')
      }
    }
  }
});
