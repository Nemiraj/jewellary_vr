import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const srcDir = path.join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const destDir = path.join(root, 'public', 'mediapipe', 'wasm');

if (!fs.existsSync(srcDir)) {
  console.warn('[copy-mediapipe-wasm] Source WASM directory not found:', srcDir);
  process.exit(0);
}

fs.mkdirSync(destDir, { recursive: true });
for (const file of fs.readdirSync(srcDir)) {
  if (!file.startsWith('vision_wasm')) continue;
  const srcFile = path.join(srcDir, file);
  const destFile = path.join(destDir, file);
  if (fs.statSync(srcFile).isFile()) {
    fs.copyFileSync(srcFile, destFile);
  }
}

console.log('[copy-mediapipe-wasm] Copied vision_wasm* runtime files to public/mediapipe/wasm');
