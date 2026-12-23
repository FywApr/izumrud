import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type Paginated,
  type StandardVersionView,
  type StandardView,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { assertNetworkScope, dateOnly, isoDate } from '../franchise/franchise-scope.js';
import type {
  StandardCreateDto,
  StandardListQueryDto,
  StandardVersionCreateDto,
} from './checklists.dto.js';

const P = PERMISSIONS;

function versionView(v: {
  id: string;
  version: number;
  body: string;
  changeNote: string | null;
  effectiveFrom: Date | null;
  publishedAt: Date;
}): StandardVersionView {
  return {
    id: v.id,
    version: v.version,
    body: v.body,
    changeNote: v.changeNote,
    effectiveFrom: isoDate(v.effectiveFrom),
    publishedAt: v.publishedAt.toISOString(),
  };
}

/**
 * Реестр стандартов бренда (ТЗ 2.5.12): сетевой ресурс ГО (ADR-063) — ведётся только в области «Сеть»,
 * читается по `standards.read` в любой области (видят и франчайзи). Версии неизменяемы (триггер БД).
 */
@Injectable()
export class StandardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private view(s: {
    id: string;
    code: string;
    title: string;
    description: string | null;
    archivedAt: Date | null;
    versions: Parameters<typeof versionView>[0][];
    _count?: { versions: number };
  }): StandardView {
    const current = s.versions[0];
    return {
      id: s.id,
      code: s.code,
      title: s.title,
      description: s.description,
      archived: s.archivedAt !== null,
      currentVersion: current ? versionView(current) : null,
      versionsCount: s._count?.versions ?? s.versions.length,
    };
  }

  async list(ctx: AccessContext, q: StandardListQueryDto): Promise<Paginated<StandardView>> {
    const canManage = ctx.scopeFilter(P.STANDARDS_MANAGE).kind === 'all';
    const where: Prisma.StandardWhereInput = {
      ...(q.archived && canManage ? {} : { archivedAt: null }),
      ...(q.q
        ? {
            OR: [
              { title: { contains: q.q, mode: 'insensitive' } },
              { code: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.standard.count({ where }),
      this.prisma.standard.findMany({
        where,
        orderBy: [{ code: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          versions: { orderBy: { version: 'desc' }, take: 1 },
          _count: { select: { versions: true } },
        },
      }),
    ]);
    return {
      items: rows.map((r) => this.view(r)),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  async get(ctx: AccessContext, id: string) {
    const canManage = ctx.scopeFilter(P.STANDARDS_MANAGE).kind === 'all';
    const s = await this.prisma.standard.findUnique({
      where: { id },
      include: { versions: { orderBy: { version: 'desc' } } },
    });
    if (!s || (s.archivedAt && !canManage)) throw AppException.notFound('Стандарт не найден');
    return { ...this.view(s), versions: s.versions.map(versionView) };
  }

  async create(ctx: AccessContext, user: RequestUser, dto: StandardCreateDto, client: ClientInfo) {
    assertNetworkScope(ctx, P.STANDARDS_MANAGE);
    try {
      return await this.prisma
        .$transaction(async (tx) => {
          const s = await tx.standard.create({
            data: {
              code: dto.code,
              title: dto.title,
              description: dto.description ?? null,
              createdById: user.id,
              versions: {
                create: {
                  version: 1,
                  body: dto.body,
                  effectiveFrom: dateOnly(dto.effectiveFrom),
                  publishedById: user.id,
                },
              },
            },
          });
          await this.audit.record(
            {
              actorUserId: user.id,
              action: 'standards.created',
              entityType: 'Standard',
              entityId: s.id,
              data: { code: s.code, version: 1 },
              client,
            },
            tx,
          );
          return s.id;
        })
        .then((id) => this.get(ctx, id));
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw AppException.conflict('Стандарт с таким кодом уже существует');
      throw e;
    }
  }

  async addVersion(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: StandardVersionCreateDto,
    client: ClientInfo,
  ) {
    assertNetworkScope(ctx, P.STANDARDS_MANAGE);
    await this.prisma.$transaction(async (tx) => {
      // Сериализуем новые версии одного стандарта блокировкой строки.
      const rows = await tx.$queryRaw<{ id: string; archived_at: Date | null }[]>`
        SELECT id, archived_at FROM standards WHERE id = ${id}::uuid FOR UPDATE`;
      if (rows.length === 0) throw AppException.notFound('Стандарт не найден');
      if (rows[0]!.archived_at) throw AppException.conflict('Стандарт в архиве');
      const last = await tx.standardVersion.findFirst({
        where: { standardId: id },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const version = (last?.version ?? 0) + 1;
      await tx.standardVersion.create({
        data: {
          standardId: id,
          version,
          body: dto.body,
          changeNote: dto.changeNote ?? null,
          effectiveFrom: dateOnly(dto.effectiveFrom),
          publishedById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'standards.version_published',
          entityType: 'Standard',
          entityId: id,
          data: { version },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  async setArchived(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    archived: boolean,
    client: ClientInfo,
  ) {
    assertNetworkScope(ctx, P.STANDARDS_MANAGE);
    await this.prisma.$transaction(async (tx) => {
      const s = await tx.standard.findUnique({ where: { id } });
      if (!s) throw AppException.notFound('Стандарт не найден');
      await tx.standard.update({
        where: { id },
        data: { archivedAt: archived ? new Date() : null },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: archived ? 'standards.archived' : 'standards.restored',
          entityType: 'Standard',
          entityId: id,
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }
}
