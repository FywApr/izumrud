import { type CanActivate, type ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerLimitDetail,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import { type ApiClientScope } from '@izumrud/shared';
import type { Request } from 'express';
import { AppException } from '../../../common/errors/app.exception.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { activeFranchiseAssignmentWhere } from '../../access-control/access-control.service.js';
import { hashApiToken, hashesEqual, parseApiToken } from './api-token.js';

export const API_SCOPE_KEY = 'izumrud:apiScope';
/** Право, необходимое ключу для эндпоинта внешнего API. */
export const RequireApiScope = (scope: ApiClientScope) => SetMetadata(API_SCOPE_KEY, scope);

/** Аутентифицированный ключ, прикреплённый к запросу. */
export interface ApiClientPrincipal {
  id: string;
  organizationId: string;
  scopes: ApiClientScope[];
  keyPrefix: string;
}

type ExternalRequest = Request & { apiClient?: ApiClientPrincipal };

/** Обновление «последнего использования» не чаще раза в минуту на ключ. */
const LAST_USED_RESOLUTION_MS = 60_000;
/** Фиксированный хэш для выравнивания времени ответа при неизвестном префиксе. */
const DUMMY_HASH = hashApiToken('izk_00000000_dummy');

function bearer(req: Request): string | undefined {
  const h = req.headers.authorization;
  if (typeof h === 'string') {
    const [scheme, token, ...rest] = h.split(' ');
    if (rest.length === 0 && scheme?.toLowerCase() === 'bearer' && token) return token;
  }
  const x = req.headers['x-api-key'];
  return typeof x === 'string' ? x : undefined;
}

/**
 * Аутентификация ключа внешнего API (ТЗ 2.5.10; ADR-078). Все отказы — единый 401 (без различия «нет такого
 * ключа/отозван/истёк»). Область всегда одна организация ключа; права — только его `scopes`. Для организации
 * FRANCHISE требуется, чтобы функция пакета `integrations` была включена (иначе 403, fail-closed).
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ExternalRequest>();
    if (req.apiClient) return true; // уже аутентифицирован ApiKeyThrottlerGuard в этом запросе
    const parsed = parseApiToken(bearer(req));
    const unauthorized = () => AppException.unauthorized('Ключ API недействителен', 'UNAUTHORIZED');
    if (!parsed) throw unauthorized();
    const row = await this.prisma.apiClient.findUnique({ where: { keyPrefix: parsed.prefix } });
    const match = hashesEqual(row?.secretHash ?? DUMMY_HASH, hashApiToken(parsed.token));
    const now = new Date();
    if (!row || !match || row.revokedAt || (row.expiresAt && row.expiresAt <= now))
      throw unauthorized();

    const org = await this.prisma.organization.findUnique({
      where: { id: row.organizationId },
      select: {
        type: true,
        status: true,
        franchiseAssignments: {
          where: activeFranchiseAssignmentWhere(now),
          orderBy: { validFrom: 'desc' },
          take: 1,
          select: { packageVersion: { select: { features: true } } },
        },
      },
    });
    if (!org || org.status !== 'ACTIVE') throw unauthorized();
    if (org.type === 'FRANCHISE') {
      const features = org.franchiseAssignments[0]?.packageVersion.features ?? [];
      if (!features.includes('integrations'))
        throw AppException.forbidden('Функция «Интеграции» не включена в пакет франшизы');
    }

    const required = this.reflector.getAllAndOverride<ApiClientScope | undefined>(API_SCOPE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (required && !(row.scopes as string[]).includes(required))
      throw AppException.forbidden('У ключа нет права на этот ресурс');

    if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS)
      await this.prisma.apiClient.updateMany({
        where: { id: row.id },
        data: { lastUsedAt: now },
      });
    req.apiClient = {
      id: row.id,
      organizationId: row.organizationId,
      scopes: row.scopes as ApiClientScope[],
      keyPrefix: row.keyPrefix,
    };
    return true;
  }
}

/**
 * Лимит запросов. Счётчик «на ключ» (`api:<id>`) используется только после успешной аутентификации ключа
 * (иначе злоумышленник, знающий префикс, исчерпал бы лимит чужого ключа). Неаутентифицированные и
 * невалидные запросы считаются по IP; после подсчёта исходная ошибка аутентификации пробрасывается.
 */
@Injectable()
export class ApiKeyThrottlerGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    reflector: Reflector,
    private readonly apiKeyGuard: ApiKeyGuard,
  ) {
    super(options, storageService, reflector);
  }

  override async canActivate(context: ExecutionContext): Promise<boolean> {
    let authError: unknown;
    try {
      await this.apiKeyGuard.canActivate(context);
    } catch (e) {
      authError = e;
    }
    const allowed = await super.canActivate(context); // 429 имеет приоритет над ошибкой аутентификации
    if (authError) throw authError;
    return allowed;
  }

  /** Стандартный `Retry-After` (секунды) в дополнение к заголовку с суффиксом троттлера. */
  protected override async throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    const res = context.switchToHttp().getResponse<{ header: (n: string, v: string) => unknown }>();
    res.header('Retry-After', String(detail.timeToBlockExpire));
    return super.throwThrottlingException(context, detail);
  }

  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    const principal = (req as unknown as ExternalRequest).apiClient;
    if (principal) return Promise.resolve(`api:${principal.id}`);
    const ip = typeof req.ip === 'string' ? req.ip : 'unknown';
    return Promise.resolve(`ip:${ip}`);
  }
}
