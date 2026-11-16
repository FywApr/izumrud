import { Controller, Get, HttpStatus, Res, ServiceUnavailableException } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { HealthCheck, HealthCheckService, HealthIndicatorService } from '@nestjs/terminus';
import type { Response } from 'express';
import { Public } from '../../common/decorators/public.decorator.js';
import { PrismaService } from '../../database/prisma.service.js';
import { QueueHealthService } from '../queues/queues.module.js';
import { StorageService } from '../storage/storage.service.js';

const CHECK_TIMEOUT_MS = 3_000;

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly indicators: HealthIndicatorService,
    private readonly prisma: PrismaService,
    private readonly queues: QueueHealthService,
    private readonly storage: StorageService,
  ) {}

  @Get('live')
  @ApiOperation({ summary: 'Liveness: процесс API жив (без проверки зависимостей)' })
  @ApiOkResponse({ schema: { example: { status: 'ok' } } })
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('ready')
  @HealthCheck()
  @ApiOperation({ summary: 'Readiness: доступность PostgreSQL, Redis и объектного хранилища' })
  @ApiServiceUnavailableResponse({ description: 'Одна или несколько зависимостей недоступны' })
  async ready(@Res({ passthrough: true }) response: Response) {
    try {
      return await this.health.check([
        () =>
          this.indicators
            .check('database')
            .attempt(async () => {
              await this.prisma.$queryRaw`SELECT 1`;
            })
            .withTimeout(CHECK_TIMEOUT_MS),
        () =>
          this.indicators
            .check('redis')
            .attempt(() => this.queues.ping())
            .withTimeout(CHECK_TIMEOUT_MS),
        () =>
          this.indicators
            .check('storage')
            .attempt(() => this.storage.checkHealth())
            .withTimeout(CHECK_TIMEOUT_MS),
      ]);
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        // Отдаём статус зависимостей без внутренних сообщений об ошибках.
        response.status(HttpStatus.SERVICE_UNAVAILABLE);
        const body = error.getResponse() as {
          status?: string;
          details?: Record<string, { status: string }>;
        };
        return {
          status: body.status ?? 'error',
          details: Object.fromEntries(
            Object.entries(body.details ?? {}).map(([key, value]) => [
              key,
              { status: value.status },
            ]),
          ),
        };
      }
      throw error;
    }
  }
}
