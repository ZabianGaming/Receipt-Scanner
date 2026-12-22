import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig } from 'vite';

// HTTPS by default so an iPhone on the LAN gets a secure context (crypto.subtle).
// The e2e run sets LAB_HTTPS=0 and uses http://localhost, which is already secure.
const https = process.env.LAB_HTTPS !== '0';

export default defineConfig({
  plugins: https ? [basicSsl()] : [],
  server: { host: https, port: 5173 },
  optimizeDeps: { include: ['@receipts/ocr-tesseract > tesseract.js'] },
});
