import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** Writes sw.js with the list of files the page needs to open without a connection. */
function serviceWorker(): Plugin {
  return {
    name: 'receipts-service-worker',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const entry = Object.values(bundle).find((file) => file.type === 'chunk' && file.isEntry);
      if (entry?.type !== 'chunk') throw new Error('No entry file');
      // The PDF and HEIC readers are large and rarely used, so they are kept after their first use instead.
      const needed = new Set([entry.fileName, ...entry.imports]);
      for (const file of Object.values(bundle)) if (file.type === 'asset' && file.fileName.endsWith('.css')) needed.add(file.fileName);
      const files = [...needed].sort();
      const source = readFileSync(new URL('./src/sw.js', import.meta.url), 'utf8');
      const page = readFileSync(new URL('./index.html', import.meta.url), 'utf8') + readFileSync(new URL('./public/symbols.svg', import.meta.url), 'utf8');
      const version = createHash('sha256').update(files.join() + source + page).digest('hex').slice(0, 12);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: source.replace('__VERSION__', version).replace("'__FILES__'", files.map((file) => `'/receipts/${file}'`).join(', ')),
      });
    },
  };
}

export default defineConfig({
  base: '/receipts/',
  // Safari 16.4 is the first version with everything the app needs.
  build: { outDir: 'dist/receipts', emptyOutDir: true, target: 'safari16.4', assetsInlineLimit: 0, modulePreload: { polyfill: false }, chunkSizeWarningLimit: 3000 },
  plugins: [serviceWorker()],
});
