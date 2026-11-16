import path from 'node:path';
import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Единый .env в корне репозитория; локальный apps/api/.env (если есть) имеет приоритет.
loadEnv({
  path: [
    path.resolve(import.meta.dirname, '.env'),
    path.resolve(import.meta.dirname, '../../.env'),
  ],
  quiet: true,
});

const databaseUrl = process.env.DATABASE_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  // URL нужен только для migrate/studio/seed; generate работает и без него (CI, Docker build).
  ...(databaseUrl ? { datasource: { url: databaseUrl } } : {}),
});
