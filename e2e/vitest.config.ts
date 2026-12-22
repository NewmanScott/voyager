import { defineConfig } from 'vitest/config';

/** Unit tests for the pure parts of the live browser check (#51). Playwright ignores e2e/live/. */
export default defineConfig({
  test: {
    root: import.meta.dirname,
    include: ['live/**/*.test.ts'],
    environment: 'node',
  },
});
