// Copies the pinned Tesseract.js worker, LSTM WASM cores and English model into
// <destDir>/<version>/{worker.min.js,core/,lang/} so the app serves them from its own origin.
// Usage: node scripts/copy-assets.mjs <destDir>
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const dest = process.argv[2];
if (!dest) {
  console.error('usage: copy-assets.mjs <destDir>');
  process.exit(1);
}

const pkgDir = (name) => dirname(require.resolve(`${name}/package.json`));
const tesseractDir = pkgDir('tesseract.js');
const coreDir = pkgDir('tesseract.js-core');
const langDir = join(pkgDir('@tesseract.js-data/eng'), '4.0.0_best_int');
const version = JSON.parse(readFileSync(join(tesseractDir, 'package.json'), 'utf8')).version;

const out = resolve(dest, version);
mkdirSync(join(out, 'core'), { recursive: true });
mkdirSync(join(out, 'lang'), { recursive: true });

copyFileSync(join(tesseractDir, 'dist', 'worker.min.js'), join(out, 'worker.min.js'));
// OEM LSTM_ONLY loads one of these single-file cores, chosen by SIMD support.
const cores = readdirSync(coreDir).filter((f) => /^tesseract-core(-simd|-relaxedsimd)?-lstm\.wasm\.js$/.test(f));
if (cores.length !== 3) throw new Error(`expected 3 LSTM cores, found ${cores.join(', ')}`);
for (const f of cores) copyFileSync(join(coreDir, f), join(out, 'core', f));
const model = join(langDir, 'eng.traineddata.gz');
if (!existsSync(model)) throw new Error(`missing ${model}`);
copyFileSync(model, join(out, 'lang', 'eng.traineddata.gz'));

console.log(out);
