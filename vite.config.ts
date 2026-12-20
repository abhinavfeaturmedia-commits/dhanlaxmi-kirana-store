import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { cloudflare } from '@cloudflare/vite-plugin';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(() => {
  const enableCloudflarePlugin = process.env.DISABLE_CLOUDFLARE_VITE_PLUGIN !== 'true';
  return {
    plugins: [
      react(),
      ...(enableCloudflarePlugin ? [cloudflare({ types: { includeRuntime: false } })] : []),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'favicon.ico',
          'favicon-32x32.png',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
          'logo-128.avif',
          'logo-256.avif',
          'logo-128.webp',
          'logo-256.webp',
          'logo-256.png',
        ],
        manifest: {
          id: '/',
          name: 'Dhanlaxmi Kirana Store — Neighbourhood Kirana',
          short_name: 'Dhanlaxmi Kirana',
          description: 'Fresh neighbourhood groceries delivered fast with UPI and Cash on Delivery.',
          theme_color: '#F8CB46',
          background_color: '#F4F6FB',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 2 * 1024 * 1024,
          navigateFallbackDenylist: [/^\/api\//, /^\/__\//],
          globPatterns: ['**/*.{js,css,html,ico,png,svg,jpg,webp,avif,woff,woff2}'],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          if (!fs.existsSync(srcAssets)) return;
          const candidateTargets = [
            path.resolve(import.meta.dirname, '.cloudflare/output/v1/workers/default/assets'),
            path.resolve(import.meta.dirname, 'dist/client'),
            path.resolve(import.meta.dirname, 'dist'),
          ];
          for (const targetBase of candidateTargets) {
            if (fs.existsSync(targetBase)) {
              fs.cpSync(srcAssets, path.resolve(targetBase, 'src/assets'), {
                recursive: true,
                force: true,
              });
            }
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
