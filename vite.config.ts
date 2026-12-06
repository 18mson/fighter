import { defineConfig } from 'vitest/config';

export default defineConfig({
  envPrefix: ['VITE_', 'NEXT_PUBLIC_'],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
