import { defineConfig } from 'tsup';

// With emitDecoratorMetadata in tsconfig.json, tsup compiles through SWC, which writes the
// constructor parameter types Nest's injection reads. Only this app's own files are compiled:
// every dependency stays external, and Node loads the workspace packages from their .ts source.
export default defineConfig({
  entry: ['src/main.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node24',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
});
