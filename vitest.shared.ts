export const packageTests = {
  environment: 'node',
  include: ['test/**/*.test.ts'],
  coverage: {
    provider: 'v8' as const,
    reporter: ['text', 'lcov'],
    include: ['src/**/*.ts'],
    exclude: ['src/**/*.test.ts'],
    thresholds: {
      statements: 90,
      branches: 85,
      functions: 90,
      lines: 90,
    },
  },
};
