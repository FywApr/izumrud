import { defineConfig } from 'vitest/config';

// Unit-тесты: без БД и внешних сервисов.
export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    environment: 'node',
    env: { NODE_ENV: 'test' },
  },
});
