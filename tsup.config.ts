import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src'],
  format: ['cjs', 'esm'], // Build for commonJS and ESmodules
  dts: true, // Generate declaration file (.d.ts)
  splitting: false,
  sourcemap: true,
  clean: true,
  target: 'es2015',
  esbuildOptions(options) {
    options.supported = {
      'dynamic-import': false,
      'import-meta': false
    };
  },
  noExternal: ['commander', 'yaml']
});
