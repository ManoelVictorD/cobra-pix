import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts', 'src/scripts/**', 'src/__tests__/**'],
      thresholds: { statements: 70, branches: 63, functions: 70, lines: 73 },
    },
    
    environment: 'node',
    include: ['src/__tests__/**/*.test.ts'],
    // 60s: a instrumentação de coverage (elevação onda 11) desacelera o
    // teste de flood do rate limiter além dos 15s originais.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
