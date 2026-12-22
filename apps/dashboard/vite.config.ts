import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: process.env.VITE_BASE ?? '/',
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:4000' } },
  build: {
    target: 'es2022',
    rolldownOptions: {
      // The contracts package also holds the zod schemas. Only the demo validates messages in the browser,
      // so unused modules may be dropped from the normal build.
      treeshake: { moduleSideEffects: (id) => !/packages\/contracts\/dist\//.test(id) },
    },
  },
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
