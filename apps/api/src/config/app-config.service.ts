import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from './env.schema.js';

/** Типизированный доступ к провалидированной конфигурации. */
@Injectable()
export class AppConfig {
  constructor(private readonly config: ConfigService<Env, true>) {}

  get<K extends keyof Env>(key: K): Env[K] {
    return this.config.get(key, { infer: true });
  }

  get isProduction(): boolean {
    return this.get('NODE_ENV') === 'production';
  }

  get isTest(): boolean {
    return this.get('NODE_ENV') === 'test';
  }

  /** Origin, которым разрешено обращаться к API с cookie (CORS + проверка Origin в CSRF). */
  get allowedOrigins(): string[] {
    return Array.from(new Set([...this.get('CORS_ORIGINS'), this.get('WEB_ORIGIN')]));
  }
}
