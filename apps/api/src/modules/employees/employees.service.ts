import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  DEFAULT_DOCUMENT_EXPIRING_DAYS,
  PERMISSIONS,
  type EmployeeDetailView,
  type EmployeeSummaryView,
  type Paginated,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { activeAssignmentWhere } from '../access-control/access-control.service.js';
import { SystemAdminGuardService } from '../access-control/system-admin-guard.service.js';
import { AuditService } from '../audit/audit.service.js';
import {
  assertUpload,
  sanitizeFileName,
  type UploadedFileLike,
} from '../children-parents/shared/file-validation.js';
import {
  buildSearchName,
  dateOnly,
  normalizePhone,
  normalizeSearch,
  parseDateOnly,
  todayIso,
} from '../children-parents/shared/normalize.js';
import { isRealDate } from '../children-parents/shared/validation.js';
import { ImageProcessingService } from '../storage/image-processing.service.js';
import { StorageService } from '../storage/storage.service.js';
import { AssignmentsService, toAssignmentView } from './assignments.service.js';
import { DirectoriesService } from './directories.service.js';
import { EmployeeAccess, toScopeInfo, type EmployeeScopeInfo } from './employee-access.js';
import {
  activeAccessAssignment,
  documentStatusFor,
  summarySelect,
  toSummaryView,
  type SummaryRow,
  type ViewContext,
} from './employee-views.js';
import type {
  CreateEmployeeDto,
  DismissEmployeeDto,
  EmployeeListQueryDto,
  UpdateEmployeeDto,
} from './employees.dto.js';

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

const PHOTO_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;

function normalizeEmail(value: string | null | undefined): string | null | undefined {
  return value === undefined || value === null ? value : value.trim().toLowerCase();
}

/**
 * Единая база сотрудников (ТЗ 2.3.1–2.3.2): список с фильтрами, карточка, создание, правка, увольнение.
 * Роль доступа берётся из назначений доступа и не зависит от должности (кадрового названия).
 * Контакты — отдельное право; в журнал аудита контакты, дата рождения и содержимое документов не пишутся.
 */
@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: EmployeeAccess,
    private readonly assignments: AssignmentsService,
    private readonly directories: DirectoriesService,
    private readonly audit: AuditService,
    private readonly adminGuard: SystemAdminGuardService,
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
  ) {}

  private async viewContext(
    ctx: AccessContext,
    organizationIds: readonly string[],
  ): Promise<ViewContext> {
    return {
      ctx,
      access: this.access,
      today: todayIso(),
      expiringDaysByOrg: await this.directories.expiringDaysMap(organizationIds),
      defaultExpiringDays: DEFAULT_DOCUMENT_EXPIRING_DAYS,
    };
  }

  // ------------------------------------------------------------------------ list

  private buildWhere(
    ctx: AccessContext,
    query: EmployeeListQueryDto,
    now: Date,
  ): Prisma.EmployeeWhereInput | null {
    const scope = this.access.where(ctx, PERMISSIONS.EMPLOYEES_READ);
    if (!scope) return null;
    const today = parseDateOnly(todayIso());
    const and: Prisma.EmployeeWhereInput[] = [scope];
    if (query.search) {
      const normalized = normalizeSearch(query.search);
      and.push({
        OR: [
          { searchName: { contains: normalized } },
          { personnelNumber: { contains: query.search.trim(), mode: 'insensitive' } },
        ],
      });
    }
    if (query.branchId) {
      and.push({
        OR: [
          { assignments: { some: { branchId: query.branchId, validTo: null } } },
          { status: 'DISMISSED', assignments: { some: { branchId: query.branchId } } },
        ],
      });
    }
    if (query.departmentId) {
      and.push({ assignments: { some: { departmentId: query.departmentId, validTo: null } } });
    }
    if (query.positionId) {
      and.push({ assignments: { some: { positionId: query.positionId, validTo: null } } });
    }
    if (query.managerId) {
      and.push({ assignments: { some: { managerEmployeeId: query.managerId, validTo: null } } });
    }
    if (query.roleCode) {
      if (!ctx.has(PERMISSIONS.USERS_READ) && !ctx.has(PERMISSIONS.ACCESS_MANAGE)) {
        throw AppException.forbidden('Фильтр по роли доступа недоступен');
      }
      and.push({
        user: {
          assignments: { some: { role: { code: query.roleCode }, ...activeAccessAssignment(now) } },
        },
      });
    }
    if (query.status) and.push({ status: query.status });
    if (query.workFormat) and.push({ workFormat: query.workFormat });
    if (query.hasSchedule !== undefined) {
      const active: Prisma.EmployeeWorkScheduleWhereInput = {
        validFrom: { lte: today },
        OR: [{ validTo: null }, { validTo: { gt: today } }],
      };
      and.push(
        query.hasSchedule
          ? { workSchedules: { some: active } }
          : { workSchedules: { none: active } },
      );
    }
    if (query.hasAccess !== undefined) {
      and.push(
        query.hasAccess
          ? { user: { is: { status: 'ACTIVE' } } }
          : { OR: [{ userId: null }, { user: { is: { status: { not: 'ACTIVE' } } } }] },
      );
    }
    return { AND: and };
  }

  private orderBy(query: EmployeeListQueryDto): Prisma.EmployeeOrderByWithRelationInput[] {
    const dir = query.order ?? 'asc';
    switch (query.sort) {
      case 'hiredOn':
        return [{ hiredOn: dir }, { id: 'asc' }];
      case 'personnelNumber':
        return [{ personnelNumber: dir }, { id: 'asc' }];
      default:
        return [{ lastName: dir }, { firstName: dir }, { middleName: dir }, { id: 'asc' }];
    }
  }

  async list(
    ctx: AccessContext,
    query: EmployeeListQueryDto,
  ): Promise<Paginated<EmployeeSummaryView>> {
    const now = new Date();
    const empty: Paginated<EmployeeSummaryView> = {
      items: [],
      meta: { page: query.page, pageSize: query.pageSize, total: 0, totalPages: 0 },
    };
    if (
      query.documentStatus &&
      !(
        ctx.has(PERMISSIONS.EMPLOYEES_DOCUMENTS_READ) ||
        ctx.has(PERMISSIONS.EMPLOYEES_DOCUMENTS_MEDICAL_READ)
      )
    ) {
      throw AppException.forbidden('Нет права на просмотр документов сотрудников');
    }
    const where = this.buildWhere(ctx, query, now);
    if (!where) return empty;
    const select = summarySelect(now);

    let rows: SummaryRow[];
    let total: number;
    if (query.documentStatus) {
      // Статус документов вычисляется (срок + порог организации + права зрителя) — фильтруем в памяти
      // по уже отобранному и ограниченному областью набору, затем пагинируем.
      const all = await this.prisma.employee.findMany({
        where,
        orderBy: this.orderBy(query),
        select,
      });
      const view = await this.viewContext(ctx, [...new Set(all.map((row) => row.organizationId))]);
      const matched = all.filter((row) => {
        const info = toScopeInfo(row);
        return documentStatusFor(view, row, info) === query.documentStatus;
      });
      total = matched.length;
      rows = matched.slice((query.page - 1) * query.pageSize, query.page * query.pageSize);
    } else {
      [total, rows] = await this.prisma.$transaction([
        this.prisma.employee.count({ where }),
        this.prisma.employee.findMany({
          where,
          orderBy: this.orderBy(query),
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select,
        }),
      ]);
    }
    const view = await this.viewContext(ctx, [...new Set(rows.map((row) => row.organizationId))]);
    return {
      items: rows.map((row) => toSummaryView(view, row, toScopeInfo(row))),
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
    };
  }

  // ------------------------------------------------------------------------- get

  async get(ctx: AccessContext, employeeId: string): Promise<EmployeeDetailView> {
    const info = await this.access.assert(ctx, employeeId);
    const now = new Date();
    const row = await this.prisma.employee.findUniqueOrThrow({
      where: { id: employeeId },
      select: {
        ...summarySelect(now),
        birthDate: true,
        dismissalReason: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    const history = await this.prisma.employeeAssignment.findMany({
      where: { employeeId },
      orderBy: [{ validFrom: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        isPrimary: true,
        validFrom: true,
        validTo: true,
        reason: true,
        createdAt: true,
        branchId: true,
        departmentId: true,
        positionId: true,
        managerEmployeeId: true,
        branch: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        position: { select: { id: true, name: true } },
        manager: { select: { id: true, lastName: true, firstName: true, middleName: true } },
      },
    });
    const view = await this.viewContext(ctx, [row.organizationId]);
    const can = (permission: Parameters<EmployeeAccess['can']>[1]) =>
      this.access.can(ctx, permission, info);
    return {
      ...toSummaryView(view, row, info),
      birthDate:
        can(PERMISSIONS.EMPLOYEES_CONTACTS_READ) && row.birthDate ? dateOnly(row.birthDate) : null,
      dismissalReason: can(PERMISSIONS.EMPLOYEES_MANAGE) ? row.dismissalReason : null,
      dismissalReasonHidden: !can(PERMISSIONS.EMPLOYEES_MANAGE),
      assignments: history.map(toAssignmentView),
      coach: row.coach
        ? { id: row.coach.id, categoryName: row.coach.category?.name ?? null }
        : null,
      abilities: {
        manage: can(PERMISSIONS.EMPLOYEES_MANAGE),
        readContacts: can(PERMISSIONS.EMPLOYEES_CONTACTS_READ),
        readDocuments: can(PERMISSIONS.EMPLOYEES_DOCUMENTS_READ),
        readMedicalDocuments: can(PERMISSIONS.EMPLOYEES_DOCUMENTS_MEDICAL_READ),
        manageDocuments: can(PERMISSIONS.EMPLOYEES_DOCUMENTS_MANAGE),
        readAbsences: can(PERMISSIONS.EMPLOYEES_ABSENCES_READ),
        manageAbsences: can(PERMISSIONS.EMPLOYEES_ABSENCES_MANAGE),
      },
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  // ---------------------------------------------------------------------- create

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: CreateEmployeeDto,
    client: ClientInfo,
  ): Promise<EmployeeDetailView> {
    const branch = await this.access.resolveBranch(ctx, dto.branchId, PERMISSIONS.EMPLOYEES_MANAGE);
    const organizationId = branch.organizationId;
    const issues: { field: string; messages: string[] }[] = [];
    if (!isRealDate(dto.hiredOn))
      issues.push({ field: 'hiredOn', messages: ['Некорректная дата'] });
    if (dto.birthDate && (!isRealDate(dto.birthDate) || dto.birthDate > todayIso())) {
      issues.push({ field: 'birthDate', messages: ['Некорректная дата рождения'] });
    }
    let phone: string | null = null;
    if (dto.phone) {
      phone = normalizePhone(dto.phone);
      if (!phone) issues.push({ field: 'phone', messages: ['Некорректный телефон'] });
    }
    if (issues.length) throw AppException.validation(issues);

    const refs = {
      branchId: dto.branchId,
      departmentId: dto.departmentId ?? null,
      positionId: dto.positionId,
      managerEmployeeId: dto.managerEmployeeId ?? null,
    };
    await this.assignments.validateRefs(organizationId, refs);

    try {
      const id = await this.prisma.$transaction(async (tx) => {
        const created = await tx.employee.create({
          data: {
            organizationId,
            ...(dto.personnelNumber ? { personnelNumber: dto.personnelNumber } : {}),
            lastName: dto.lastName,
            firstName: dto.firstName,
            middleName: dto.middleName ?? null,
            searchName: buildSearchName(dto.lastName, dto.firstName, dto.middleName),
            phone,
            email: normalizeEmail(dto.email) ?? null,
            birthDate: dto.birthDate ? parseDateOnly(dto.birthDate) : null,
            workFormat: dto.workFormat ?? null,
            hiredOn: parseDateOnly(dto.hiredOn),
            createdById: user.id,
            updatedById: user.id,
          },
          select: { id: true, personnelNumber: true },
        });
        const assignmentId = await this.assignments.createInitial(tx, {
          organizationId,
          employeeId: created.id,
          refs,
          validFrom: parseDateOnly(dto.hiredOn),
          actorUserId: user.id,
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'employee.created',
            entityType: 'Employee',
            entityId: created.id,
            organizationId,
            branchId: dto.branchId,
            // Контакты и дата рождения в журнал не попадают — только факт их заполнения.
            after: {
              personnelNumber: created.personnelNumber,
              lastName: dto.lastName,
              firstName: dto.firstName,
              middleName: dto.middleName ?? null,
              status: 'ACTIVE',
              workFormat: dto.workFormat ?? null,
              hiredOn: dto.hiredOn,
              assignmentId,
              ...refs,
              contactsProvided: Boolean(phone || dto.email),
            },
            client,
          },
          tx,
        );
        return created.id;
      });
      return await this.get(ctx, id);
    } catch (error) {
      if (isUniqueViolation(error)) throw AppException.conflict('Табельный номер уже используется');
      throw error;
    }
  }

  // ---------------------------------------------------------------------- update

  async update(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    dto: UpdateEmployeeDto,
    client: ClientInfo,
  ): Promise<EmployeeDetailView> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_MANAGE);
    const current = await this.prisma.employee.findUniqueOrThrow({ where: { id: employeeId } });
    const issues: { field: string; messages: string[] }[] = [];
    if (current.status === 'DISMISSED' && dto.status) {
      throw AppException.conflict('Статус уволенного сотрудника не меняется');
    }
    let phone: string | null | undefined;
    if (dto.phone !== undefined) {
      phone = dto.phone === null ? null : normalizePhone(dto.phone);
      if (dto.phone !== null && !phone)
        issues.push({ field: 'phone', messages: ['Некорректный телефон'] });
    }
    if (dto.birthDate && (!isRealDate(dto.birthDate) || dto.birthDate > todayIso())) {
      issues.push({ field: 'birthDate', messages: ['Некорректная дата рождения'] });
    }
    if (dto.hiredOn) {
      if (!isRealDate(dto.hiredOn))
        issues.push({ field: 'hiredOn', messages: ['Некорректная дата'] });
      else if (current.dismissedOn && parseDateOnly(dto.hiredOn) > current.dismissedOn) {
        issues.push({ field: 'hiredOn', messages: ['Дата приёма позже даты увольнения'] });
      }
    }
    if (issues.length) throw AppException.validation(issues);

    const lastName = dto.lastName ?? current.lastName;
    const firstName = dto.firstName ?? current.firstName;
    const middleName = dto.middleName === undefined ? current.middleName : dto.middleName;
    const data: Prisma.EmployeeUncheckedUpdateInput = { updatedById: user.id };
    if (dto.lastName !== undefined) data.lastName = lastName;
    if (dto.firstName !== undefined) data.firstName = firstName;
    if (dto.middleName !== undefined) data.middleName = middleName;
    if (dto.lastName !== undefined || dto.firstName !== undefined || dto.middleName !== undefined) {
      data.searchName = buildSearchName(lastName, firstName, middleName);
    }
    if (dto.personnelNumber !== undefined) data.personnelNumber = dto.personnelNumber;
    if (phone !== undefined) data.phone = phone;
    if (dto.email !== undefined) data.email = normalizeEmail(dto.email);
    if (dto.birthDate !== undefined)
      data.birthDate = dto.birthDate ? parseDateOnly(dto.birthDate) : null;
    if (dto.workFormat !== undefined) data.workFormat = dto.workFormat;
    if (dto.status !== undefined) data.status = dto.status;
    if (dto.hiredOn !== undefined) data.hiredOn = parseDateOnly(dto.hiredOn);

    const personalChanged = [
      phone !== undefined && phone !== current.phone ? 'phone' : null,
      dto.email !== undefined && normalizeEmail(dto.email) !== current.email ? 'email' : null,
      dto.birthDate !== undefined &&
      (dto.birthDate ?? null) !== (current.birthDate ? dateOnly(current.birthDate) : null)
        ? 'birthDate'
        : null,
    ].filter((field): field is string => field !== null);

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.employee.update({ where: { id: employeeId }, data });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'employee.updated',
            entityType: 'Employee',
            entityId: employeeId,
            organizationId: info.organizationId,
            branchId: info.branchIds[0] ?? null,
            before: {
              personnelNumber: current.personnelNumber,
              lastName: current.lastName,
              firstName: current.firstName,
              middleName: current.middleName,
              status: current.status,
              workFormat: current.workFormat,
              hiredOn: dateOnly(current.hiredOn),
              changedPersonalFields: [],
            },
            after: {
              personnelNumber: dto.personnelNumber ?? current.personnelNumber,
              lastName,
              firstName,
              middleName,
              status: dto.status ?? current.status,
              workFormat: dto.workFormat === undefined ? current.workFormat : dto.workFormat,
              hiredOn: dto.hiredOn ?? dateOnly(current.hiredOn),
              // Значения контактов и даты рождения в аудит не пишутся — только названия полей.
              changedPersonalFields: personalChanged,
            },
            client,
          },
          tx,
        );
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw AppException.conflict('Табельный номер уже используется');
      throw error;
    }
    return this.get(ctx, employeeId);
  }

  // --------------------------------------------------------------------- dismiss

  async dismiss(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    dto: DismissEmployeeDto,
    client: ClientInfo,
  ): Promise<EmployeeDetailView> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_MANAGE);
    if (!isRealDate(dto.dismissedOn)) {
      throw AppException.validation([{ field: 'dismissedOn', messages: ['Некорректная дата'] }]);
    }
    const dismissedOn = parseDateOnly(dto.dismissedOn);
    await this.prisma.$transaction(async (tx) => {
      await this.assignments.lockEmployee(tx, employeeId);
      const current = await tx.employee.findUniqueOrThrow({
        where: { id: employeeId },
        select: { status: true, hiredOn: true, userId: true },
      });
      if (current.status === 'DISMISSED') throw AppException.conflict('Сотрудник уже уволен');
      if (dismissedOn < current.hiredOn) {
        throw AppException.validation([
          { field: 'dismissedOn', messages: ['Дата увольнения раньше даты приёма'] },
        ]);
      }
      const open = await tx.employeeAssignment.findMany({
        where: { employeeId, validTo: null },
        select: { id: true, validFrom: true },
      });
      if (open.some((a) => a.validFrom > dismissedOn)) {
        throw AppException.validation([
          {
            field: 'dismissedOn',
            messages: ['Дата увольнения раньше начала действующего назначения'],
          },
        ]);
      }
      const schedules = await tx.employeeWorkSchedule.findMany({
        where: { employeeId, validTo: null },
        select: { id: true, validFrom: true },
      });
      if (schedules.some((s) => s.validFrom > dismissedOn)) {
        throw AppException.validation([
          {
            field: 'dismissedOn',
            messages: ['Дата увольнения раньше начала действующего графика'],
          },
        ]);
      }
      // Назначения и график закрываются датой увольнения (история сохраняется).
      await tx.employeeAssignment.updateMany({
        where: { employeeId, validTo: null },
        data: { validTo: dismissedOn },
      });
      await tx.employeeWorkSchedule.updateMany({
        where: { employeeId, validTo: null },
        data: { validTo: dismissedOn },
      });
      // Учётная запись уволенного: блокировка, отзыв сессий и закрытие доступов — в этой же транзакции.
      const account = current.userId
        ? await this.closeAccountOnDismissal(tx, current.userId)
        : null;
      await tx.employee.update({
        where: { id: employeeId },
        data: {
          status: 'DISMISSED',
          dismissedOn,
          dismissalReason: dto.reason?.trim() || null,
          updatedById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'employee.dismissed',
          entityType: 'Employee',
          entityId: employeeId,
          organizationId: info.organizationId,
          branchId: info.branchIds[0] ?? null,
          data: {
            status: { from: current.status, to: 'DISMISSED' },
            dismissedOn: dto.dismissedOn,
            reasonProvided: Boolean(dto.reason?.trim()),
            closedAssignments: open.length,
            ...(account
              ? {
                  userBlocked: account.wasActive,
                  revokedSessions: account.revokedSessions,
                  closedAccessAssignments: account.closedAssignments,
                }
              : {}),
          },
          client,
        },
        tx,
      );
      if (account && current.userId) {
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'user.blocked',
            entityType: 'User',
            entityId: current.userId,
            organizationId: info.organizationId,
            branchId: info.branchIds[0] ?? null,
            data: {
              status: { from: account.wasActive ? 'ACTIVE' : 'BLOCKED', to: 'BLOCKED' },
              cause: 'employee_dismissed',
              revokedSessions: account.revokedSessions,
              closedAccessAssignments: account.closedAssignments,
            },
            client,
          },
          tx,
        );
      }
    });
    return this.get(ctx, employeeId);
  }

  /**
   * Последний действующий system_admin не увольняется (409). Затем: статус BLOCKED, отзыв всех
   * refresh-сессий, закрытие действующих и будущих назначений доступа (`valid_to` = сейчас).
   */
  private async closeAccountOnDismissal(tx: Prisma.TransactionClient, userId: string) {
    await this.adminGuard.lock(tx);
    const now = new Date();
    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { status: true },
    });
    const adminAssignment = await tx.accessAssignment.findFirst({
      where: {
        userId,
        ...activeAssignmentWhere(now),
        scopeType: 'NETWORK',
        role: { code: 'system_admin' },
      },
      select: { id: true },
    });
    if (adminAssignment && user.status === 'ACTIVE') {
      await this.adminGuard.assertAnotherRemains(tx, { userId }, now);
    }
    await tx.user.update({ where: { id: userId }, data: { status: 'BLOCKED' } });
    const revoked = await tx.refreshSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now, revokedReason: 'employee_dismissed' },
    });
    const closed = await tx.accessAssignment.updateMany({
      where: { userId, OR: [{ validTo: null }, { validTo: { gt: now } }] },
      data: { validTo: now },
    });
    return {
      wasActive: user.status === 'ACTIVE',
      revokedSessions: revoked.count,
      closedAssignments: closed.count,
    };
  }

  // ----------------------------------------------------------------------- photo

  async setPhoto(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ): Promise<EmployeeDetailView> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_MANAGE);
    const detected = assertUpload(file, PHOTO_MIMES);
    const original = file as UploadedFileLike;
    const processed = await this.images.process(original.buffer, detected, 'photo');
    const key = this.storage.buildObjectKey({
      organizationId: info.organizationId,
      category: 'employee-photos',
    });
    await this.storage.putObject(key, processed.buffer, processed.mime);
    let oldKey: string | null = null;
    try {
      await this.prisma.$transaction(async (tx) => {
        const current = await tx.employee.findUniqueOrThrow({
          where: { id: employeeId },
          select: { photo: { select: { id: true, storageKey: true } } },
        });
        const stored = await tx.storedFile.create({
          data: {
            organizationId: info.organizationId,
            storageKey: key,
            originalName: sanitizeFileName(original.originalname, `photo-${randomUUID()}`),
            contentType: processed.mime,
            sizeBytes: processed.buffer.length,
            checksumSha256: createHash('sha256').update(processed.buffer).digest('hex'),
            category: 'employee-photo',
            uploadedById: user.id,
          },
        });
        await tx.employee.update({
          where: { id: employeeId },
          data: { photoFileId: stored.id, updatedById: user.id },
        });
        if (current.photo) {
          await tx.storedFile.delete({ where: { id: current.photo.id } });
          oldKey = current.photo.storageKey;
        }
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'employee.photo_updated',
            entityType: 'Employee',
            entityId: employeeId,
            organizationId: info.organizationId,
            branchId: info.branchIds[0] ?? null,
            data: { sizeBytes: processed.buffer.length },
            client,
          },
          tx,
        );
      });
    } catch (error) {
      await this.storage.deleteObject(key).catch(() => undefined);
      throw error;
    }
    if (oldKey) await this.storage.deleteObject(oldKey).catch(() => undefined);
    return this.get(ctx, employeeId);
  }

  async getPhoto(ctx: AccessContext, employeeId: string) {
    await this.access.assert(ctx, employeeId);
    const employee = await this.prisma.employee.findUniqueOrThrow({
      where: { id: employeeId },
      select: { photo: { select: { storageKey: true, contentType: true } } },
    });
    if (!employee.photo) throw AppException.notFound('Фото не загружено');
    const object = await this.storage.getObjectStream(employee.photo.storageKey);
    return { ...object, contentType: employee.photo.contentType };
  }
}

export type { EmployeeScopeInfo };
