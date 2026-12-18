// Copies the OCR worker, WebAssembly cores and language data from node_modules
// into public/ so the app never loads them from a CDN.
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'ocr');
const modules = join(root, 'node_modules');

const files = [
  ['tesseract.js/dist/worker.min.js', 'worker.min.js'],
  // LSTM-only builds: the worker picks one according to the CPU's SIMD support.
  ['tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js', 'core/tesseract-core-relaxedsimd-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'core/tesseract-core-simd-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-lstm.wasm.js', 'core/tesseract-core-lstm.wasm.js'],
  ['@tesseract.js-data/kat/4.0.0/kat.traineddata.gz', 'lang/kat.traineddata.gz'],
  ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'lang/eng.traineddata.gz'],
];

for (const [from, to] of files) {
  const source = join(modules, from);
  const target = join(out, to);
  mkdirSync(dirname(target), { recursive: true });
  try {
    if (statSync(target).size === statSync(source).size) continue;
  } catch {
    // Target missing: copy it.
  }
  copyFileSync(source, target);
}
console.log('OCR assets ready in public/ocr');
