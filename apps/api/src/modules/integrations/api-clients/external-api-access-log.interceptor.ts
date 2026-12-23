import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { Observable, tap } from 'rxjs';
import { AuditService } from '../../audit/audit.service.js';
import type { ApiClientPrincipal } from './api-key.guard.js';

/**
 * Лёгкий журнал обращений внешнего API (CLAUDE.md п.5, ТЗ 2.5.10): ключ, шаблон пути, число записей, время —
 * в существующий `audit_logs` (action `external_api.read`). Тела ответов, параметры запроса и ПДн не пишутся.
 * Сбой журналирования не ломает запрос.
 */
@Injectable()
export class ExternalApiAccessLogInterceptor implements NestInterceptor {
  private readonly logger = new Logger(ExternalApiAccessLogInterceptor.name);

  constructor(private readonly audit: AuditService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request & { apiClient?: ApiClientPrincipal }>();
    return next.handle().pipe(
      tap((body) => {
        const p = req.apiClient;
        if (!p) return;
        const items = (body as { items?: unknown } | null)?.items;
        const count = Array.isArray(items) ? items.length : body ? 1 : 0;
        const route = (req.route as { path?: string } | undefined)?.path ?? 'unknown';
        void this.audit
          .record({
            actorUserId: null,
            action: 'external_api.read',
            entityType: 'ApiClient',
            entityId: p.id,
            organizationId: p.organizationId,
            // req.route.path уже содержит полный путь (с глобальным префиксом и /external).
            data: { endpoint: route, count, keyPrefix: p.keyPrefix },
            client: { ipAddress: req.ip ?? null },
          })
          .catch((e: unknown) =>
            this.logger.warn(`access log failed: ${e instanceof Error ? e.message : String(e)}`),
          );
      }),
    );
  }
}
