import { VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppConfig } from '../config/app-config.service.js';

export const API_PREFIX = 'api';

/**
 * Общая HTTP-конфигурация приложения (используется в main.ts и в интеграционных тестах).
 * Pipes/filters/guards регистрируются в модулях (APP_PIPE/APP_FILTER/APP_GUARD).
 */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get(AppConfig);
  const allowedOrigins = config.allowedOrigins;

  app.set('trust proxy', config.get('TRUST_PROXY_HOPS'));
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          // Swagger UI использует inline-стили; скрипты — только с того же origin.
          'style-src': ["'self'", "'unsafe-inline'"],
          'img-src': ["'self'", 'data:'],
        },
      },
      crossOriginResourcePolicy: { policy: 'same-site' },
      hsts: config.isProduction ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    }),
  );
  app.use(cookieParser());

  app.enableCors({
    origin: (origin, callback) => {
      // Запросы без Origin (curl, health-checks, same-origin GET) CORS не касаются.
      callback(null, !origin || allowedOrigins.includes(origin));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 600,
  });

  app.setGlobalPrefix(API_PREFIX);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
}
