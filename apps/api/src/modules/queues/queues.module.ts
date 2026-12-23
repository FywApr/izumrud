import { BullModule } from '@nestjs/bullmq';
import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Redis, type RedisOptions } from 'ioredis';
import { AppConfig } from '../../config/app-config.service.js';

/**
 * Реестр очередей. Сейчас — только техническая очередь `system` для проверки подключения.
 * Бизнес-процессы (напоминания, начисления, перерасчёты) не создаются до согласования с ТЗ.
 */
export const QUEUES = {
  SYSTEM: 'system',
} as const;

export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

export function redisOptionsFromUrl(url: string): RedisOptions {
  const parsed = new URL(url);
  const db = parsed.pathname.replace('/', '');
  return {
    host: parsed.hostname,
    port: Number(parsed.port || 6379),
    ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    db: db ? Number(db) : 0,
    ...(parsed.protocol === 'rediss:' ? { tls: {} } : {}),
    connectTimeout: 5_000,
    // Требование BullMQ для общих соединений (воркеры используют блокирующие команды).
    maxRetriesPerRequest: null,
  };
}

/** Общий Redis-клиент: BullMQ 6 в ESM-окружении принимает только готовый экземпляр. */
@Injectable()
export class RedisLifecycle implements OnApplicationShutdown {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async onApplicationShutdown(): Promise<void> {
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }
}

@Injectable()
export class QueueHealthService {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async ping(waitMs = 2_000): Promise<void> {
    if (this.redis.status !== 'ready') await this.waitForReady(waitMs);
    const reply = await this.redis.ping();
    if (reply !== 'PONG') throw new Error('Unexpected Redis reply to PING');
  }

  /** Ждём установления соединения, не ставя команды в offline-очередь ioredis. */
  private waitForReady(waitMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const onReady = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.redis.off('ready', onReady);
        reject(new Error(`Redis connection status: ${this.redis.status}`));
      }, waitMs);
      this.redis.once('ready', onReady);
    });
  }
}

@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [AppConfig],
      useFactory: (config: AppConfig) => {
        const logger = new Logger('Redis');
        const client = new Redis(redisOptionsFromUrl(config.get('REDIS_URL')));
        // Без обработчика 'error' недоступность Redis приводила бы к необработанному событию.
        client.on('error', (error: Error) =>
          logger.warn({ err: error }, 'Ошибка подключения к Redis'),
        );
        return client;
      },
    },
    RedisLifecycle,
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule {}

@Global()
@Module({
  imports: [
    RedisModule,
    BullModule.forRootAsync({
      imports: [RedisModule],
      inject: [REDIS_CLIENT, AppConfig],
      useFactory: (redis: Redis, config: AppConfig) => ({
        connection: redis,
        prefix: config.get('QUEUE_PREFIX'),
      }),
    }),
    BullModule.registerQueue({ name: QUEUES.SYSTEM }),
  ],
  providers: [QueueHealthService],
  exports: [BullModule, QueueHealthService],
})
export class QueuesModule {}
