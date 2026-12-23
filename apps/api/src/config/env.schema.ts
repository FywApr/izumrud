import { z } from 'zod';

const booleanFromString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

/** Пустая строка в .env трактуется как «не задано». */
const optionalString = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().optional(),
);

/** Base64-ключ заданной минимальной длины в байтах. */
const base64Key = (minBytes: number) =>
  z
    .string()
    .refine((value) => /^[A-Za-z0-9+/]+={0,2}$/.test(value), 'Ожидается base64')
    .refine(
      (value) => Buffer.from(value, 'base64').length >= minBytes,
      `Ключ должен содержать не менее ${minBytes} байт`,
    );

const csvUrls = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.url()).min(1));

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: z.coerce.number().int().positive().default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    WEB_ORIGIN: z.url(),
    CORS_ORIGINS: csvUrls,
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(1),

    /** Размер пула соединений Prisma/pg на процесс API (под нагрузкой дашборды выполняют много запросов параллельно). */
    DATABASE_POOL_MAX: z.coerce.number().int().min(5).max(100).default(20),
    DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, 'Ожидается postgresql:// URL'),
    REDIS_URL: z.string().regex(/^rediss?:\/\//, 'Ожидается redis:// URL'),
    /** Префикс ключей очередей BullMQ. Интеграционные тесты используют свой, чтобы dev-стенд не забирал их задачи. */
    QUEUE_PREFIX: z
      .string()
      .regex(/^[a-z0-9-]+$/, 'Только латиница в нижнем регистре, цифры и дефис')
      .default('izumrud'),

    S3_ENDPOINT: z.url(),
    S3_PUBLIC_ENDPOINT: z.url(),
    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_ACCESS_KEY: z.string().min(1),
    S3_SECRET_KEY: z.string().min(8),
    S3_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'Некорректное имя bucket'),
    S3_FORCE_PATH_STYLE: booleanFromString.default(true),
    S3_AUTO_CREATE_BUCKET: booleanFromString.default(false),
    S3_PRESIGN_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),

    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET должен быть не короче 32 символов'),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    SESSION_MAX_LIFETIME_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    AUTH_COOKIE_SECURE: booleanFromString.default(true),
    PII_ENCRYPTION_KEY: base64Key(32).refine(
      (value) => Buffer.from(value, 'base64').length === 32,
      'PII_ENCRYPTION_KEY должен быть ровно 32 байта (AES-256)',
    ),
    PII_HMAC_KEY: base64Key(32),
    /**
     * Ключ шифрования доступов внешней CRM (AES-256, ровно 32 байта base64; ТЗ 2.4.4, ADR B12).
     * Не задан — доступы сохранить нельзя, интеграция остаётся «не подключена».
     */
    INTEGRATION_SECRET_KEY: z.preprocess(
      (value) => (value === '' ? undefined : value),
      base64Key(32)
        .refine(
          (value) => Buffer.from(value, 'base64').length === 32,
          'INTEGRATION_SECRET_KEY должен быть ровно 32 байта (AES-256)',
        )
        .optional(),
    ),
    AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(10_000).default(10),

    /** Фоновые проверки сроков (BullMQ). В интеграционных тестах выключены — логика вызывается напрямую. */
    JOBS_ENABLED: booleanFromString.default(true),
    /** Горизонт формирования занятий из регулярного шаблона, дней (ТЗ 2.1.20, ADR-037). */
    SCHEDULE_HORIZON_DAYS: z.coerce.number().int().min(7).max(366).default(56),

    SWAGGER_ENABLED: booleanFromString.default(false),
    SWAGGER_USER: optionalString,
    SWAGGER_PASSWORD: optionalString,
  })
  .superRefine((env, ctx) => {
    if (env.REFRESH_TOKEN_TTL_DAYS > env.SESSION_MAX_LIFETIME_DAYS) {
      ctx.addIssue({
        code: 'custom',
        path: ['REFRESH_TOKEN_TTL_DAYS'],
        message: 'Не может превышать SESSION_MAX_LIFETIME_DAYS',
      });
    }
    if (env.NODE_ENV !== 'production') return;

    if (!env.AUTH_COOKIE_SECURE) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_COOKIE_SECURE'],
        message: 'В production cookie обязаны быть Secure',
      });
    }
    if (/CHANGE_ME/i.test(env.JWT_ACCESS_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_ACCESS_SECRET'],
        message: 'Замените пример секрета на сгенерированный',
      });
    }
    if (
      env.SWAGGER_ENABLED &&
      (!env.SWAGGER_USER || !env.SWAGGER_PASSWORD || env.SWAGGER_PASSWORD.length < 12)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['SWAGGER_ENABLED'],
        message: 'В production Swagger требует SWAGGER_USER и SWAGGER_PASSWORD (>= 12 символов)',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

/**
 * Валидация окружения при старте. Сообщение об ошибке содержит только имена переменных
 * и причины — значения (секреты) не выводятся.
 */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Некорректная конфигурация окружения:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
