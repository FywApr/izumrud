import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { configureApp } from './bootstrap/configure-app.js';
import { setupSwagger } from './bootstrap/swagger.js';
import { AppConfig } from './config/app-config.service.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  const logger = app.get(Logger);
  app.useLogger(logger);

  configureApp(app);
  const swagger = setupSwagger(app);
  app.enableShutdownHooks();

  const config = app.get(AppConfig);
  const port = config.get('API_PORT');
  await app.listen(port, '0.0.0.0');
  logger.log(
    `IZUMRUD API слушает порт ${port} (${config.get('NODE_ENV')}); Swagger: ${swagger ? '/api/docs' : 'выключен'}`,
  );
}

await bootstrap();
