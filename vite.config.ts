import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Generates a self-versioned offline-first Service Worker (`dist/sw.js`)
 * on every production build, precaching the app shell + hashed bundles + all 35 .lut3d files.
 */
function offlinePwaSwPlugin(): Plugin {
  return {
    name: 'junecam-offline-sw',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(import.meta.dirname, 'dist');
      if (!fs.existsSync(distDir)) return;

      const walk = (dir: string, base = ''): string[] => {
        const out: string[] = [];
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const rel = base ? `${base}/${entry.name}` : entry.name;
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            out.push(...walk(full, rel));
          } else if (entry.name !== 'sw.js') {
            out.push(`./${rel}`);
          }
        }
        return out;
      };

      const allFiles = walk(distDir);
      const shellAssets = allFiles.filter(
        (f) => !f.startsWith('./luts/') && !f.startsWith('./samples/')
      );
      const lutAssets = allFiles.filter((f) => f.startsWith('./luts/'));
      const cacheName = `junecam-v-${Date.now()}`;

      const swCode = `// Auto-generated offline-first PWA Service Worker for junecam
const CACHE_NAME = ${JSON.stringify(cacheName)};
const SHELL_ASSETS = ${JSON.stringify(['./', ...shellAssets], null, 2)};
const LUT_ASSETS = ${JSON.stringify(lutAssets, null, 2)};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(SHELL_ASSETS).catch(() => {});
      // Precache all 35 real 3D LUTs in parallel batches so offline shooting works immediately
      await Promise.allSettled(
        LUT_ASSETS.map((url) =>
          fetch(url).then((res) => (res.ok ? cache.put(url, res) : undefined))
        )
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'PRECACHE_ALL') {
    event.waitUntil(
      caches.open(CACHE_NAME).then((cache) =>
        Promise.allSettled(
          [...SHELL_ASSETS, ...LUT_ASSETS].map((url) =>
            fetch(url).then((res) => (res.ok ? cache.put(url, res) : undefined))
          )
        )
      )
    );
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Navigation requests: network-first so updates land immediately, offline fallback to cached index
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', clone)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  // Static assets & 3D LUT binaries: cache-first with background fill
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      });
    })
  );
});
`;
      fs.writeFileSync(path.join(distDir, 'sw.js'), swCode, 'utf-8');
      console.log(`[junecam-offline-sw] Generated dist/sw.js (${shellAssets.length} shell + ${lutAssets.length} LUT assets)`);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), offlinePwaSwPlugin()],
  server: {
    host: true,
    port: 5173,
  },
});
