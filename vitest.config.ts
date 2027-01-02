import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // many tests run the whole program or hundreds of random histories, and GitHub's runners are slow
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})
