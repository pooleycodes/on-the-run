import { defineConfig, type Plugin } from 'vite';

/**
 * Rapier's package holds its WebAssembly as text inside the script, which is a third bigger
 * and slower to start. This puts it back in a file of its own for the published game.
 */
function rapierAsFile(): Plugin {
  return {
    name: 'rapier-as-file',
    apply: 'build',
    transform(code, id) {
      if (!id.includes('rapier3d-compat/dist/rapier')) return;
      const inline = /\w+\.toByteArray\("([A-Za-z0-9+/=]{100000,})"\)\.buffer/;
      const text = inline.exec(code)?.[1];
      if (!text) this.error('Rapier has changed how it stores its WebAssembly. Update rapierAsFile in vite.config.ts.');
      const file = this.emitFile({ type: 'asset', name: 'rapier.wasm', source: Buffer.from(text, 'base64') });
      return { code: code.replace(inline, `import.meta.ROLLUP_FILE_URL_${file}`), map: null };
    },
  };
}

export default defineConfig({
  // GitHub Pages serves the game from a subfolder, so built paths must be relative.
  base: './',
  plugins: [rapierAsFile()],
});
