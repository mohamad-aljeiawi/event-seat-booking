import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['integration/**/*.test.ts'],
    globalSetup: ['support/global-setup.ts'],
    // Each test by name, and what it reports (T2's tally of outcomes).
    reporters: ['verbose'],
    // Every file shares one database and one Redis: run the files one after another.
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 60_000,
  },
});
