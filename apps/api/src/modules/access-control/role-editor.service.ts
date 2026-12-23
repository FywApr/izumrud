import { Injectable } from '@nestjs/common';
import {
  FEATURE_CATALOG,
  PERMISSION_CATALOG,
  PERMISSIONS,
  ROLE_CODES,
  type PermissionCatalogView,
  type PermissionCode,
  type RoleView,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { AuditService } from '../audit/audit.service.js';
import type { AccessContext } from './access-context.js';
import { SYSTEM_ADMIN_ROLE_CODE } from './system-admin-guard.service.js';
import type { RoleCreateDto, RolePermissionsDto, RoleUpdateDto } from './dto/role-editor.dto.js';

const ROLE_SELECT = {
  id: true,
  code: true,
  name: true,
  description: true,
  isSystem: true,
  permissions: { select: { permission: { select: { code: true } } } },
} as const;
type RoleRow = Prisma.RoleGetPayload<{ select: typeof ROLE_SELECT }>;

function toView(r: RoleRow): RoleView {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    description: r.description,
    isSystem: r.isSystem,
    permissions: r.permissions.map((p) => p.permission.code as PermissionCode).sort(),
  };
}

const MODULE_BY_PERMISSION = new Map(PERMISSION_CATALOG.map((p) => [p.code, p.module]));

/** Разрешения, сгруппированные по модулю: чтобы массивы в журнале аудита не обрезались лимитом списка. */
function byModule(codes: readonly PermissionCode[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const code of codes) (out[MODULE_BY_PERMISSION.get(code) ?? 'unknown'] ??= []).push(code);
  return out;
}

/**
 * Редактор ролей: создание пользовательских ролей, правка названия/описания и замена набора разрешений.
 *
 * Правила безопасности:
 *  - только область «Сеть» с `access.manage` (роль глобальна и не принадлежит организации);
 *  - нельзя ДОБАВИТЬ роли разрешение, которого нет у исполнителя в области «Сеть» (защита от эскалации);
 *  - набор `system_admin` неизменяем; код любой системной роли неизменяем; системные роли не удаляются;
 *  - все изменения — в одной транзакции с записью в журнал (до/после), под блокировкой роли.
 * Распределение разрешений по ролям в seed НЕ заполняется: роли настраивает только заказчик этим API.
 */
@Injectable()
export class RoleEditorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  permissionCatalog(): PermissionCatalogView {
    const featureOf = new Map<string, { code: string; label: string }>();
    for (const f of FEATURE_CATALOG)
      for (const m of f.modules) featureOf.set(m, { code: f.code, label: f.label });
    const groups = new Map<string, PermissionCatalogView['groups'][number]>();
    for (const p of PERMISSION_CATALOG) {
      let g = groups.get(p.module);
      if (!g) {
        const feature = featureOf.get(p.module);
        g = {
          module: p.module,
          feature: feature?.code ?? null,
          featureLabel: feature?.label ?? null,
          permissions: [],
        };
        groups.set(p.module, g);
      }
      g.permissions.push({ code: p.code, description: p.description });
    }
    return { groups: [...groups.values()] };
  }

  private assertEditor(ctx: AccessContext): void {
    if (ctx.scopeFilter(PERMISSIONS.ACCESS_MANAGE).kind !== 'all') throw AppException.forbidden();
  }

  private async lock(tx: Prisma.TransactionClient, key: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`role_editor:${key}`}))`;
  }

  async create(
    ctx: AccessContext,
    actor: RequestUser,
    dto: RoleCreateDto,
    client: ClientInfo,
  ): Promise<RoleView> {
    this.assertEditor(ctx);
    if ((ROLE_CODES as readonly string[]).includes(dto.code))
      throw AppException.conflict('Код зарезервирован за системной ролью');
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lock(tx, `code:${dto.code}`);
        const row = await tx.role.create({
          data: {
            code: dto.code,
            name: dto.name,
            description: dto.description ?? null,
            isSystem: false,
          },
          select: ROLE_SELECT,
        });
        await this.audit.record(
          {
            actorUserId: actor.id,
            action: 'role.created',
            entityType: 'Role',
            entityId: row.id,
            before: null,
            after: { code: row.code, name: row.name, description: row.description },
            client,
          },
          tx,
        );
        return toView(row);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw AppException.conflict('Роль с таким кодом уже существует');
      throw e;
    }
  }

  async update(
    ctx: AccessContext,
    actor: RequestUser,
    id: string,
    dto: RoleUpdateDto,
    client: ClientInfo,
  ): Promise<RoleView> {
    this.assertEditor(ctx);
    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      const before = await tx.role.findUnique({ where: { id }, select: ROLE_SELECT });
      if (!before) throw AppException.notFound('Роль не найдена');
      // Согласовано с UI: роль «Администратор системы» защищена целиком (название, описание, права).
      if (before.code === SYSTEM_ADMIN_ROLE_CODE)
        throw AppException.conflict('Роль «Администратор системы» изменять нельзя');
      const row = await tx.role.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
        },
        select: ROLE_SELECT,
      });
      await this.audit.record(
        {
          actorUserId: actor.id,
          action: 'role.updated',
          entityType: 'Role',
          entityId: id,
          before: { code: before.code, name: before.name, description: before.description },
          after: { code: row.code, name: row.name, description: row.description },
          client,
        },
        tx,
      );
      return toView(row);
    });
  }

  async replacePermissions(
    ctx: AccessContext,
    actor: RequestUser,
    id: string,
    dto: RolePermissionsDto,
    client: ClientInfo,
  ): Promise<RoleView> {
    this.assertEditor(ctx);
    const wanted = [...new Set(dto.permissions)].sort();
    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      const role = await tx.role.findUnique({ where: { id }, select: ROLE_SELECT });
      if (!role) throw AppException.notFound('Роль не найдена');
      if (role.code === SYSTEM_ADMIN_ROLE_CODE)
        throw AppException.conflict('Набор разрешений роли «Администратор системы» неизменяем');
      const current = new Set(role.permissions.map((p) => p.permission.code));
      const added = wanted.filter((c) => !current.has(c));
      const removed = [...current].filter((c) => !wanted.includes(c as PermissionCode)).sort();
      // Анти-эскалация: добавлять можно только то, что есть у самого исполнителя в области «Сеть».
      const beyond = added.filter((c) => !ctx.canAccess(c, {}));
      if (beyond.length > 0)
        throw AppException.forbidden(
          `Нельзя выдать разрешения, которых нет у вас в области «Сеть» (${beyond.length})`,
        );
      if (added.length === 0 && removed.length === 0) return toView(role);
      const rows = await tx.permission.findMany({
        where: { code: { in: added } },
        select: { id: true, code: true },
      });
      if (rows.length !== added.length)
        throw AppException.conflict('Каталог разрешений в БД не синхронизирован (запустите seed)');
      if (removed.length)
        await tx.rolePermission.deleteMany({
          where: { roleId: id, permission: { code: { in: removed } } },
        });
      if (rows.length)
        await tx.rolePermission.createMany({
          data: rows.map((r) => ({ roleId: id, permissionId: r.id })),
        });
      await tx.role.update({ where: { id }, data: { updatedAt: new Date() } });
      const after = await tx.role.findUniqueOrThrow({ where: { id }, select: ROLE_SELECT });
      await this.audit.record(
        {
          actorUserId: actor.id,
          action: 'role.permissions_replaced',
          entityType: 'Role',
          entityId: id,
          before: {
            code: role.code,
            permissionsCount: current.size,
            removedByModule: byModule(removed as PermissionCode[]),
          },
          after: {
            code: role.code,
            permissionsCount: wanted.length,
            addedByModule: byModule(added),
          },
          client,
        },
        tx,
      );
      return toView(after);
    });
  }

  /** Удаление только пользовательской роли без назначений доступа и чек-листов. */
  async remove(ctx: AccessContext, actor: RequestUser, id: string, client: ClientInfo) {
    this.assertEditor(ctx);
    try {
      await this.removeInTx(actor, id, client);
    } catch (e) {
      // Назначение, созданное параллельно (FK RESTRICT), — это конфликт, а не 500.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003')
        throw AppException.conflict('У роли есть назначения: сначала закройте их');
      throw e;
    }
  }

  private async removeInTx(actor: RequestUser, id: string, client: ClientInfo) {
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      const role = await tx.role.findUnique({
        where: { id },
        select: {
          ...ROLE_SELECT,
          _count: { select: { assignments: true, checklistAssignments: true } },
        },
      });
      if (!role) throw AppException.notFound('Роль не найдена');
      if (role.isSystem || (ROLE_CODES as readonly string[]).includes(role.code))
        throw AppException.conflict('Системную роль удалить нельзя');
      if (role._count.assignments > 0 || role._count.checklistAssignments > 0)
        throw AppException.conflict('У роли есть назначения: сначала закройте их');
      await tx.role.delete({ where: { id } });
      await this.audit.record(
        {
          actorUserId: actor.id,
          action: 'role.deleted',
          entityType: 'Role',
          entityId: id,
          before: {
            code: role.code,
            name: role.name,
            permissionsCount: role.permissions.length,
          },
          after: null,
          client,
        },
        tx,
      );
    });
  }
}
