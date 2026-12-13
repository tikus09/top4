// @ts-check
import { defineConfig, fontProviders } from 'astro/config';

import svelte from '@astrojs/svelte';

import cloudflare from '@astrojs/cloudflare';

// https://astro.build/config
export default defineConfig({
  integrations: [svelte()],

  // Fonts. Astro downloads the font files when the site is built and serves
  // them from our own site, so visitors never contact Google (faster, more private).
  // Use the font in CSS with var(--font-rubik); see src/styles/tokens.css.
  fonts: [
    {
      provider: fontProviders.google(),
      name: 'Rubik',
      cssVariable: '--font-rubik',
      // Rubik is a "variable font": one file holds every weight from 400 to 800.
      weights: ['400 800'],
      styles: ['normal'],
      // Latin and Cyrillic letters (display names can be in Russian, step 13).
      // Browsers only download the Cyrillic file when a page has Cyrillic text.
      // Rubik has no Armenian letters: those use the system font.
      subsets: ['latin', 'cyrillic'],
      fallbacks: ['system-ui', 'sans-serif'],
    },
  ],

  // Build every page on the server, per request (instead of once at build time),
  // so pages can show who is logged in. A page can opt back in to being built
  // ahead of time with: export const prerender = true;
  output: 'server',

  adapter: cloudflare({
    // Serve images as-is. We don't need Cloudflare Images (an extra service) yet.
    imageService: 'passthrough',
  }),

  // Turn off Astro's built-in sessions. Logins will be handled by Better Auth,
  // which stores its sessions in our D1 database. Without this, the Cloudflare
  // adapter would create an extra KV storage namespace we don't use.
  session: false,
});
