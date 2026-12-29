import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import electron from 'vite-plugin-electron';
import { resolve } from 'node:path';

const isProduction = process.env.NODE_ENV === 'production';

export default defineConfig(({ mode }) => {
  const isElectron = mode === 'electron' || process.env.BUILD_TARGET === 'electron';
  return {
    plugins: [
      vue(),
      tailwindcss(),
      ...(isElectron
        ? [
            electron([
              {
                vite: {
                  build: {
                    outDir: 'dist-electron/main',
                    lib: {
                      entry: 'electron/main.ts',
                      formats: ['cjs'],
                      fileName: () => 'main.js',
                    },
                  },
                },
              },
              {
                onstart(options) {
                  options.reload();
                },
                vite: {
                  build: {
                    outDir: 'dist-electron/preload',
                    lib: {
                      entry: 'electron/preload.ts',
                      formats: ['cjs'],
                      fileName: () => 'preload.js',
                    },
                  },
                },
              },
            ]),
          ]
        : []),
    ],
    resolve: {
      alias: {
        '@': resolve(import.meta.dirname, 'src'),
      },
    },
    server: {
      port: 7080,
      // Writing a reviewed screenshot fingerprint must not reload a session in progress.
      hmr: mode !== 'e2e',
      watch:
        mode === 'e2e'
          ? null
          : {
              ignored: [
                '**/android/**',
                '**/ios/**',
                '**/playwright-report/**',
                '**/test-results/**',
              ],
            },
    },
    build: {
      outDir: 'dist',
      sourcemap: !isProduction,
      ...(isElectron && {
        rollupOptions: {
          input: {
            main: resolve(import.meta.dirname, 'index.html'),
          },
        },
      }),
    },
    // Base path for Electron (file:// protocol)
    base: isElectron ? './' : '/',
  };
});
