import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type CreateEmployeeAccountResult,
  type EmployeeAccountView,
  type Paginated,
  type ResetPasswordResult,
  type UserAccountView,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { activeAssignmentWhere } from '../access-control/access-control.service.js';
import { ManagedUsersService } from '../access-control/managed-users.service.js';
import { SystemAdminGuardService } from '../access-control/system-admin-guard.service.js';
import { AuditService } from '../audit/audit.service.js';
import { PasswordService, PASSWORD_MIN_LENGTH } from '../auth/password.service.js';
import { EmployeeAccess } from '../employees/employee-access.js';
import type { BlockUserDto, CreateEmployeeAccountDto, UsersListQueryDto } from './users.dto.js';
import { normalizeEmail } from './users.service.js';

const USER_VIEW_SELECT = {
  id: true,
  email: true,
  fullName: true,
  status: true,
  lastLoginAt: true,
  passwordChangedAt: true,
  mustChangePassword: true,
  employeeProfile: {
    select: { id: true, organizationId: true, lastName: true, firstName: true, middleName: true },
  },
} as const;

type UserRow = Prisma.UserGetPayload<{ select: typeof USER_VIEW_SELECT }>;

/** Без неоднозначных символов (0/O, 1/l/I). */
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const TEMP_PASSWORD_LENGTH = Math.max(16, PASSWORD_MIN_LENGTH);

export function generateTemporaryPassword(): string {
  let value = '';
  for (let i = 0; i < TEMP_PASSWORD_LENGTH; i += 1) {
    value += PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)];
  }
  return value;
}

function toView(row: UserRow): UserAccountView {
  const e = row.employeeProfile;
  return {
    id: row.id,
    email: row.email,
    fullName: row.fullName,
    status: row.status,
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
    passwordChangedAt: row.mustChangePassword
      ? null
      : (row.passwordChangedAt?.toISOString() ?? null),
    passwordChangeRequired: row.mustChangePassword,
    employee: e
      ? {
          id: e.id,
          organizationId: e.organizationId,
          fullName: [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' '),
        }
      : null,
  };
}

@Injectable()
export class UsersAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly passwords: PasswordService,
    private readonly employeeAccess: EmployeeAccess,
    private readonly managed: ManagedUsersService,
    private readonly adminGuard: SystemAdminGuardService,
  ) {}

  async list(ctx: AccessContext, query: UsersListQueryDto): Promise<Paginated<UserAccountView>> {
    const { page, pageSize } = query;
    const scope = this.managed.where(ctx, PERMISSIONS.USERS_READ);
    if (!scope) return { items: [], meta: { page, pageSize, total: 0, totalPages: 0 } };
    const where: Prisma.UserWhereInput = {
      AND: [
        scope,
        query.status ? { status: query.status } : {},
        query.search
          ? {
              OR: [
                { email: { contains: query.search, mode: 'insensitive' } },
                { fullName: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {},
      ],
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: USER_VIEW_SELECT,
      }),
    ]);
    return {
      items: rows.map(toView),
      meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  async getEmployeeAccount(ctx: AccessContext, employeeId: string): Promise<EmployeeAccountView> {
    const info = await this.employeeAccess.assert(ctx, employeeId, PERMISSIONS.USERS_READ);
    return { employeeId, account: await this.accountOf(info.userId) };
  }

  /**
   * Создать учётную запись сотрудника (генерируется одноразовый временный пароль) или привязать
   * существующую непривязанную. Роли НЕ выдаются: должность доступ не определяет, права —
   * только явными назначениями (access-assignments).
   */
  async createAccount(
    ctx: AccessContext,
    actor: RequestUser,
    employeeId: string,
    dto: CreateEmployeeAccountDto,
    client: ClientInfo,
  ): Promise<CreateEmployeeAccountResult> {
    if (!dto.email === !dto.existingUserId) {
      throw AppException.validation([
        { field: 'email', messages: ['Укажите либо email, либо existingUserId'] },
      ]);
    }
    const info = await this.employeeAccess.assert(ctx, employeeId, PERMISSIONS.USERS_MANAGE);
    if (info.userId) throw AppException.conflict('У сотрудника уже есть учётная запись');
    if (info.status === 'DISMISSED') {
      throw AppException.conflict('Сотрудник уволен: создание учётной записи невозможно');
    }
    if (dto.existingUserId) {
      if (dto.existingUserId === actor.id) {
        throw AppException.forbidden('Нельзя привязывать собственную учётную запись');
      }
      // Существующая непривязанная запись — объект уровня сети.
      if (!ctx.canAccess(PERMISSIONS.USERS_MANAGE, {})) {
        throw AppException.forbidden(
          'Привязка существующей записи доступна только в области «Сеть»',
        );
      }
    }

    const temporaryPassword = dto.email ? generateTemporaryPassword() : null;
    const passwordHash = temporaryPassword ? await this.passwords.hash(temporaryPassword) : null;

    try {
      const userId = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM employees WHERE id = ${employeeId}::uuid FOR UPDATE`;
        const employee = await tx.employee.findUniqueOrThrow({
          where: { id: employeeId },
          select: {
            userId: true,
            status: true,
            organizationId: true,
            lastName: true,
            firstName: true,
            middleName: true,
          },
        });
        if (employee.userId) throw AppException.conflict('У сотрудника уже есть учётная запись');
        if (employee.status === 'DISMISSED') {
          throw AppException.conflict('Сотрудник уволен: создание учётной записи невозможно');
        }

        let id: string;
        if (dto.existingUserId) {
          const existing = await tx.user.findUnique({
            where: { id: dto.existingUserId },
            select: { id: true, employeeProfile: { select: { id: true } } },
          });
          if (!existing) throw AppException.notFound('Пользователь не найден');
          if (existing.employeeProfile) {
            throw AppException.conflict('Учётная запись уже привязана к другому сотруднику');
          }
          id = existing.id;
        } else {
          const created = await tx.user.create({
            data: {
              email: normalizeEmail(dto.email as string),
              passwordHash: passwordHash as string,
              fullName: [employee.lastName, employee.firstName, employee.middleName]
                .filter(Boolean)
                .join(' '),
              mustChangePassword: true,
            },
            select: { id: true },
          });
          id = created.id;
        }
        await tx.employee.update({
          where: { id: employeeId },
          data: { userId: id, updatedById: actor.id },
        });
        await this.audit.record(
          {
            actorUserId: actor.id,
            action: dto.existingUserId ? 'user.account_linked' : 'user.account_created',
            entityType: 'User',
            entityId: id,
            organizationId: employee.organizationId,
            branchId: info.branchIds[0] ?? null,
            client,
            // Без email, пароля и хэша: только идентификаторы и факт выдачи временного пароля.
            data: { employeeId, temporaryPasswordIssued: temporaryPassword !== null },
          },
          tx,
        );
        return id;
      });
      return {
        employeeId,
        account: await this.accountOf(userId),
        temporaryPassword,
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        // Подробность об уже занятом email раскрывается только в области «Сеть» (иначе — перебор email).
        throw AppException.conflict(
          ctx.canAccess(PERMISSIONS.USERS_MANAGE, {})
            ? 'Учётная запись с таким email уже существует'
            : 'Не удалось создать учётную запись с этим email',
        );
      }
      throw error;
    }
  }

  async block(
    ctx: AccessContext,
    actor: RequestUser,
    userId: string,
    dto: BlockUserDto,
    client: ClientInfo,
  ): Promise<UserAccountView> {
    if (actor.id === userId) {
      throw AppException.forbidden('Нельзя блокировать собственную учётную запись');
    }
    await this.managed.resolve(ctx, userId, PERMISSIONS.USERS_MANAGE);
    await this.prisma.$transaction(async (tx) => {
      await this.adminGuard.lock(tx);
      const target = await this.managed.resolve(ctx, userId, PERMISSIONS.USERS_MANAGE, tx);
      await this.managed.assertAllAssignmentsWithinScope(ctx, userId, PERMISSIONS.USERS_MANAGE, tx);
      if (target.status === 'BLOCKED') return; // идемпотентно
      const now = new Date();
      const adminAssignment = await tx.accessAssignment.findFirst({
        where: {
          userId,
          ...activeAssignmentWhere(now),
          scopeType: 'NETWORK',
          role: { code: 'system_admin' },
        },
        select: { id: true },
      });
      if (adminAssignment) await this.adminGuard.assertAnotherRemains(tx, { userId }, now);

      await tx.user.update({ where: { id: userId }, data: { status: 'BLOCKED' } });
      const revoked = await tx.refreshSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'user_blocked' },
      });
      await this.audit.record(
        {
          actorUserId: actor.id,
          action: 'user.blocked',
          entityType: 'User',
          entityId: userId,
          organizationId: target.employee?.organizationId ?? null,
          branchId: target.employee?.branchIds[0] ?? null,
          client,
          data: {
            status: { from: 'ACTIVE', to: 'BLOCKED' },
            revokedSessions: revoked.count,
            reasonProvided: Boolean(dto.reason),
          },
        },
        tx,
      );
    });
    return this.requireAccount(userId);
  }

  async unblock(
    ctx: AccessContext,
    actor: RequestUser,
    userId: string,
    dto: BlockUserDto,
    client: ClientInfo,
  ): Promise<UserAccountView> {
    if (actor.id === userId) {
      throw AppException.forbidden('Нельзя изменять статус собственной учётной записи');
    }
    await this.managed.resolve(ctx, userId, PERMISSIONS.USERS_MANAGE);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const target = await this.managed.resolve(ctx, userId, PERMISSIONS.USERS_MANAGE, tx);
      await this.managed.assertAllAssignmentsWithinScope(ctx, userId, PERMISSIONS.USERS_MANAGE, tx);
      if (target.status === 'ACTIVE') return; // идемпотентно
      if (target.employee?.status === 'DISMISSED') {
        throw AppException.conflict('Сотрудник уволен: разблокировка невозможна');
      }
      await tx.user.update({ where: { id: userId }, data: { status: 'ACTIVE' } });
      await this.audit.record(
        {
          actorUserId: actor.id,
          action: 'user.unblocked',
          entityType: 'User',
          entityId: userId,
          organizationId: target.employee?.organizationId ?? null,
          branchId: target.employee?.branchIds[0] ?? null,
          client,
          data: { status: { from: 'BLOCKED', to: 'ACTIVE' }, reasonProvided: Boolean(dto.reason) },
        },
        tx,
      );
    });
    return this.requireAccount(userId);
  }

  /**
   * Сброс пароля администратором: новый одноразовый временный пароль, пользователь обязан сменить его
   * при входе; все сессии отзываются. Правила области — как у блокировки. Секрет в аудит не пишется.
   */
  async resetPassword(
    ctx: AccessContext,
    actor: RequestUser,
    userId: string,
    client: ClientInfo,
  ): Promise<ResetPasswordResult> {
    if (actor.id === userId) {
      throw AppException.forbidden(
        'Нельзя сбрасывать собственный пароль: используйте смену пароля',
      );
    }
    await this.managed.resolve(ctx, userId, PERMISSIONS.USERS_MANAGE);
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await this.passwords.hash(temporaryPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const target = await this.managed.resolve(ctx, userId, PERMISSIONS.USERS_MANAGE, tx);
      await this.managed.assertAllAssignmentsWithinScope(ctx, userId, PERMISSIONS.USERS_MANAGE, tx);
      const now = new Date();
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash, mustChangePassword: true },
      });
      const revoked = await tx.refreshSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'password_reset' },
      });
      await this.audit.record(
        {
          actorUserId: actor.id,
          action: 'user.password_reset',
          entityType: 'User',
          entityId: userId,
          organizationId: target.employee?.organizationId ?? null,
          branchId: target.employee?.branchIds[0] ?? null,
          client,
          data: { revokedSessions: revoked.count, temporaryPasswordIssued: true },
        },
        tx,
      );
    });
    return { account: await this.requireAccount(userId), temporaryPassword };
  }

  private async accountOf(userId: string | null): Promise<UserAccountView | null> {
    if (!userId) return null;
    const row = await this.prisma.user.findUnique({
      where: { id: userId },
      select: USER_VIEW_SELECT,
    });
    return row ? toView(row) : null;
  }

  private async requireAccount(userId: string): Promise<UserAccountView> {
    const view = await this.accountOf(userId);
    if (!view) throw AppException.notFound('Пользователь не найден');
    return view;
  }
}
