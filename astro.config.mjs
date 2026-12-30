import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { codeBlocks } from './src/lib/code-blocks.ts';

export default defineConfig({
  site: 'https://alexyoung.info',
  integrations: [sitemap()],
  markdown: { shikiConfig: { theme: 'vesper', transformers: [codeBlocks] } },
  prefetch: { prefetchAll: true },
});
