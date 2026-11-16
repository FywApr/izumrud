import { timingSafeEqual } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AUTH_COOKIES } from '@izumrud/shared';
import type { NextFunction, Request, Response } from 'express';
import { AppConfig } from '../config/app-config.service.js';

export const SWAGGER_PATH = 'api/docs';

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function basicAuth(user: string, password: string) {
  return (request: Request, response: Response, next: NextFunction) => {
    const header = request.headers.authorization ?? '';
    const [scheme, encoded] = header.split(' ');
    if (scheme === 'Basic' && encoded) {
      const [givenUser, ...rest] = Buffer.from(encoded, 'base64').toString('utf8').split(':');
      if (
        givenUser !== undefined &&
        safeEqual(givenUser, user) &&
        safeEqual(rest.join(':'), password)
      ) {
        next();
        return;
      }
    }
    response.setHeader('WWW-Authenticate', 'Basic realm="IZUMRUD API docs"');
    response.status(401).send('Authentication required');
  };
}

/**
 * Swagger UI (/api/docs) и OpenAPI JSON (/api/docs/openapi.json).
 * Выключен, если SWAGGER_ENABLED=false (по умолчанию в production). В production при
 * включении закрыт Basic Auth (валидация конфигурации требует логин и пароль).
 */
export function setupSwagger(app: NestExpressApplication): boolean {
  const config = app.get(AppConfig);
  if (!config.get('SWAGGER_ENABLED')) return false;

  const user = config.get('SWAGGER_USER');
  const password = config.get('SWAGGER_PASSWORD');
  if (config.isProduction || (user && password)) {
    if (!user || !password) return false;
    app.use(`/${SWAGGER_PATH}`, basicAuth(user, password));
  }

  const document = new DocumentBuilder()
    .setTitle('IZUMRUD API')
    .setDescription(
      'API информационной системы IZUMRUD. Ошибки возвращаются в едином формате ApiErrorResponse ' +
        '(см. docs/api-conventions.md).',
    )
    .setVersion('0.1.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .addCookieAuth(AUTH_COOKIES.REFRESH)
    .build();

  SwaggerModule.setup(SWAGGER_PATH, app, () => SwaggerModule.createDocument(app, document), {
    jsonDocumentUrl: `${SWAGGER_PATH}/openapi.json`,
    swaggerOptions: { persistAuthorization: false },
  });
  return true;
}
