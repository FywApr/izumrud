import { Injectable } from '@nestjs/common';
import {
  API_CLIENT_SCOPES,
  PERMISSIONS,
  type ApiClientIssued,
  type ApiClientScope,
  type ApiClientStatus,
  type ApiClientView,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { ApiClient } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { generateApiToken } from './api-token.js';
import type { IssueApiClientDto } from './api-clients.dto.js';

const P = PERMISSIONS;

export function toApiClientView(c: ApiClient, now = new Date()): ApiClientView {
  const status: ApiClientStatus = c.revokedAt
    ? 'REVOKED'
    : c.expiresAt && c.expiresAt <= now
      ? 'EXPIRED'
      : 'ACTIVE';
  return {
    id: c.id,
    organizationId: c.organizationId,
    name: c.name,
    keyPrefix: c.keyPrefix,
    scopes: c.scopes as ApiClientScope[],
    status,
    expiresAt: c.expiresAt?.toISOString() ?? null,
    lastUsedAt: c.lastUsedAt?.toISOString() ?? null,
    revokedAt: c.revokedAt?.toISOString() ?? null,
    createdAt: c.createdAt.toISOString(),
  };
}

/**
 * Ключи внешнего API франчайзи (ТЗ 2.5.10; ADR-078). Выпускает ГО (область «Сеть») либо владелец франчайзи в
 * своей организации (разрешение `api_clients.manage` в области организации; гейтинг пакета — функция `integrations`).
 * Токен показывается один раз; в БД — SHA-256. В аудит токен и его хэш не попадают.
 */
@Injectable()
export class ApiClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async assertOrg(ctx: AccessContext, organizationId: string) {
    if (!ctx.canAccess(P.API_CLIENTS_MANAGE, { organizationId }))
      throw ctx.has(P.API_CLIENTS_MANAGE)
        ? AppException.notFound('Организация не найдена')
        : AppException.forbidden();
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { type: true },
    });
    if (!org) throw AppException.notFound('Организация не найдена');
    if (org.type !== 'FRANCHISE')
      throw AppException.conflict(
        'Ключи внешнего API выпускаются только для организаций-франчайзи',
      );
  }

  private async load(ctx: AccessContext, id: string): Promise<ApiClient> {
    const c = await this.prisma.apiClient.findUnique({ where: { id } });
    if (!c || !ctx.canAccess(P.API_CLIENTS_MANAGE, { organizationId: c.organizationId }))
      throw AppException.notFound('Ключ не найден');
    return c;
  }

  async list(ctx: AccessContext, organizationId: string): Promise<ApiClientView[]> {
    await this.assertOrg(ctx, organizationId);
    const rows = await this.prisma.apiClient.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
    });
    const now = new Date();
    return rows.map((r) => toApiClientView(r, now));
  }

  async issue(
    ctx: AccessContext,
    user: RequestUser,
    dto: IssueApiClientDto,
    client: ClientInfo,
  ): Promise<ApiClientIssued> {
    await this.assertOrg(ctx, dto.organizationId);
    const scopes = [...new Set(dto.scopes)].filter((s): s is ApiClientScope =>
      (API_CLIENT_SCOPES as readonly string[]).includes(s),
    );
    if (scopes.length === 0) throw AppException.badRequest('Укажите хотя бы одно право ключа');
    const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    if (expiresAt && expiresAt <= new Date())
      throw AppException.badRequest('Срок действия должен быть в будущем');
    const t = generateApiToken();
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.apiClient.create({
        data: {
          organizationId: dto.organizationId,
          name: dto.name,
          keyPrefix: t.prefix,
          secretHash: t.hash,
          scopes,
          expiresAt,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'api_clients.issued',
          entityType: 'ApiClient',
          entityId: created.id,
          organizationId: dto.organizationId,
          data: { name: dto.name, scopes, keyPrefix: t.prefix, expiresAt: dto.expiresAt ?? null },
          client,
        },
        tx,
      );
      return created;
    });
    return { ...toApiClientView(row), token: t.token };
  }

  /** Ротация: новый префикс и хэш; прежний токен недействителен сразу. */
  async rotate(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    client: ClientInfo,
  ): Promise<ApiClientIssued> {
    const current = await this.load(ctx, id);
    if (current.revokedAt) throw AppException.conflict('Ключ отозван — выпустите новый');
    const t = generateApiToken();
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.apiClient.updateMany({
        where: { id, revokedAt: null },
        data: { keyPrefix: t.prefix, secretHash: t.hash, rotatedAt: new Date() },
      });
      if (updated.count === 0) throw AppException.conflict('Ключ отозван — выпустите новый');
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'api_clients.rotated',
          entityType: 'ApiClient',
          entityId: id,
          organizationId: current.organizationId,
          data: { fromPrefix: current.keyPrefix, toPrefix: t.prefix },
          client,
        },
        tx,
      );
      return tx.apiClient.findUniqueOrThrow({ where: { id } });
    });
    return { ...toApiClientView(row), token: t.token };
  }

  async revoke(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    client: ClientInfo,
  ): Promise<ApiClientView> {
    const current = await this.load(ctx, id);
    if (current.revokedAt) return toApiClientView(current);
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.apiClient.updateMany({
        where: { id, revokedAt: null },
        data: { revokedAt: new Date(), revokedById: user.id },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'api_clients.revoked',
          entityType: 'ApiClient',
          entityId: id,
          organizationId: current.organizationId,
          data: { keyPrefix: current.keyPrefix },
          client,
        },
        tx,
      );
      return tx.apiClient.findUniqueOrThrow({ where: { id } });
    });
    return toApiClientView(row);
  }
}
