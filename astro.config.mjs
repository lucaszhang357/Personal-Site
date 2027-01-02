// @ts-check
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import { writeFileSync } from 'node:fs';

/**
 * Dev only: the footage calibration overlay saves its correction here.
 * @type {import('vite').Plugin}
 */
const footageCalibration = {
  name: 'footage-calibration',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use('/__footage/calibration', (req, res) => {
      if (req.method !== 'POST') {
        res.statusCode = 405;
        res.end();
        return;
      }
      let body = '';
      req.on('data', (/** @type {Buffer} */ c) => (body += c));
      req.on('end', () => {
        try {
          const data = JSON.parse(body);
          const ok = Object.values(data).every((/** @type {any} */ c) => ['s', 'tx', 'ty'].every((k) => Number.isFinite(c?.[k])));
          if (!ok) throw new Error('bad calibration');
          writeFileSync(new URL('./src/data/footage-calibration.json', import.meta.url), JSON.stringify(data, null, 2) + '\n');
          res.end('ok');
        } catch {
          res.statusCode = 400;
          res.end('bad request');
        }
      });
    });
  },
};

// Hosting is not decided yet. Set SITE_URL at build time once it is.
const site = process.env.SITE_URL ?? 'http://localhost:4321';

export default defineConfig({
  site,
  output: 'static',
  trailingSlash: 'ignore',
  integrations: [mdx(), sitemap()],
  build: { inlineStylesheets: 'auto' },
  vite: { plugins: [footageCalibration] },
});
