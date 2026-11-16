import path from 'node:path';
import { Global, Module } from '@nestjs/common';
import { ConfigModule as NestConfigModule } from '@nestjs/config';
import { AppConfig } from './app-config.service.js';
import { validateEnv } from './env.schema.js';

// Скрипты пакета запускаются из apps/api (pnpm --filter), поэтому пути — от рабочего каталога.
const cwd = process.cwd();

@Global()
@Module({
  imports: [
    NestConfigModule.forRoot({
      // Переменные процесса имеют приоритет; файлы .env — для локального запуска на хосте.
      envFilePath: [path.join(cwd, '.env'), path.resolve(cwd, '..', '..', '.env')],
      ignoreEnvFile: process.env.NODE_ENV === 'test',
      validate: validateEnv,
      cache: true,
    }),
  ],
  providers: [AppConfig],
  exports: [AppConfig],
})
export class AppConfigModule {}
