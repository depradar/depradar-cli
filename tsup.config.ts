import { defineConfig } from 'tsup';

export default defineConfig({
  // The CLI is the only entry point: everything else is bundled into it.
  entry: ['src/cli.ts'],
  format: ['cjs'],
  splitting: false,
  sourcemap: true,
  clean: true,
  // Lists the bundled files for scripts/third-party-licenses.mjs, which deletes it after use.
  metafile: true,
  target: 'node22',
  esbuildOptions(options) {
    options.supported = {
      'dynamic-import': false,
      'import-meta': false,
    };
  },
  // Bundle everything the CLI imports so users install nothing beyond the package itself.
  noExternal: ['commander', 'smol-toml', 'zod', 'yaml', '@depradar/schema'],
});
