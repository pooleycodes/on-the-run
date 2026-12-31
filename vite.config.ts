import { defineConfig } from 'vite';

export default defineConfig({
  // GitHub Pages serves the game from a subfolder, so built paths must be relative.
  base: './',
});
