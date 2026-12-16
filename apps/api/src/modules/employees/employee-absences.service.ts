import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type EmployeeAbsenceView } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import {
  assertUpload,
  sanitizeFileName,
  type UploadedFileLike,
} from '../children-parents/shared/file-validation.js';
import { dateOnly, parseDateOnly } from '../children-parents/shared/normalize.js';
import { isRealDate } from '../children-parents/shared/validation.js';
import { ImageProcessingService } from '../storage/image-processing.service.js';
import { StorageService } from '../storage/storage.service.js';
import { AssignmentsService } from './assignments.service.js';
import { EmployeeAccess, type EmployeeScopeInfo } from './employee-access.js';
import type { AbsenceDecisionDto, CancelAbsenceDto, CreateAbsenceDto } from './employees.dto.js';

const ABSENCE_SELECT = {
  id: true,
  kind: true,
  dateFrom: true,
  dateTo: true,
  basis: true,
  comment: true,
  status: true,
  documentFileId: true,
  createdAt: true,
  document: { select: { originalName: true, storageKey: true, contentType: true } },
  createdBy: { select: { id: true, fullName: true } },
  decisions: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      fromStatus: true,
      toStatus: true,
      comment: true,
      createdAt: true,
      decidedBy: { select: { id: true, fullName: true } },
    },
  },
} as const satisfies Prisma.EmployeeAbsenceSelect;

type AbsenceRow = Prisma.EmployeeAbsenceGetPayload<{ select: typeof ABSENCE_SELECT }>;

/**
 * Отпуска и отсутствия (ТЗ 2.3.2): период, вид, основание, статус, документ, история решений.
 * Решения хранятся append-only; активные отсутствия сотрудника не пересекаются (ограничение БД).
 * Больничные — чувствительные: основание, комментарий и документ видны только с
 * employees.documents.medical.read; в аудит их содержимое и даты не пишутся.
 * Порядок согласования (кто решает) в ТЗ не задан — Q-HR-01; сейчас решает employees.absences.manage,
 * но не по собственной карточке.
 */
@Injectable()
export class EmployeeAbsencesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: EmployeeAccess,
    private readonly assignments: AssignmentsService,
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
    private readonly audit: AuditService,
  ) {}

  private canMedical(ctx: AccessContext, info: EmployeeScopeInfo) {
    return this.access.can(ctx, PERMISSIONS.EMPLOYEES_DOCUMENTS_MEDICAL_READ, info);
  }

  private toView(row: AbsenceRow, canMedical: boolean): EmployeeAbsenceView {
    const hidden = row.kind === 'SICK_LEAVE' && !canMedical;
    if (hidden) {
      // Больничный — медицинский факт: без права видны только факт отсутствия и статус
      // (вид обобщён до «OTHER», без дат, основания, документа и решений).
      return {
        id: row.id,
        kind: 'OTHER',
        dateFrom: null,
        dateTo: null,
        basis: null,
        comment: null,
        status: row.status,
        hasDocument: false,
        documentFileName: null,
        sensitiveHidden: true,
        decisions: [],
        createdBy: null,
        createdAt: row.createdAt.toISOString(),
      };
    }
    return {
      id: row.id,
      kind: row.kind,
      dateFrom: dateOnly(row.dateFrom),
      dateTo: dateOnly(row.dateTo),
      basis: row.basis,
      comment: row.comment,
      status: row.status,
      hasDocument: row.documentFileId !== null,
      documentFileName: row.document?.originalName ?? null,
      sensitiveHidden: false,
      decisions: row.decisions.map((decision) => ({
        id: decision.id,
        fromStatus: decision.fromStatus,
        toStatus: decision.toStatus,
        comment: decision.comment,
        decidedBy: decision.decidedBy
          ? { id: decision.decidedBy.id, name: decision.decidedBy.fullName }
          : null,
        createdAt: decision.createdAt.toISOString(),
      })),
      createdBy: row.createdBy ? { id: row.createdBy.id, name: row.createdBy.fullName } : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async list(ctx: AccessContext, employeeId: string): Promise<EmployeeAbsenceView[]> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_ABSENCES_READ);
    const rows = await this.prisma.employeeAbsence.findMany({
      where: { employeeId },
      orderBy: [{ dateFrom: 'desc' }, { id: 'desc' }],
      select: ABSENCE_SELECT,
    });
    const canMedical = this.canMedical(ctx, info);
    return rows.map((row) => this.toView(row, canMedical));
  }

  /** Решения и отмена больничного — только с правом на медицинские документы. */
  private async assertMedicalForSickLeave(
    ctx: AccessContext,
    info: EmployeeScopeInfo,
    employeeId: string,
    absenceId: string,
  ): Promise<void> {
    const absence = await this.loadOne(employeeId, absenceId);
    if (absence.kind === 'SICK_LEAVE' && !this.canMedical(ctx, info)) {
      throw AppException.forbidden('Решения по больничному требуют права на медицинские документы');
    }
  }

  private async loadOne(employeeId: string, absenceId: string) {
    const row = await this.prisma.employeeAbsence.findFirst({
      where: { id: absenceId, employeeId },
      select: ABSENCE_SELECT,
    });
    if (!row) throw AppException.notFound('Отсутствие не найдено');
    return row;
  }

  private auditData(row: { id: string; kind: string; dateFrom: Date; dateTo: Date }) {
    // Даты больничного — медицинский факт: в аудит не пишутся.
    return row.kind === 'SICK_LEAVE'
      ? { absenceId: row.id, kind: row.kind }
      : {
          absenceId: row.id,
          kind: row.kind,
          dateFrom: dateOnly(row.dateFrom),
          dateTo: dateOnly(row.dateTo),
        };
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    dto: CreateAbsenceDto,
    client: ClientInfo,
  ): Promise<EmployeeAbsenceView> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_ABSENCES_MANAGE);
    if (info.status === 'DISMISSED') throw AppException.conflict('Сотрудник уволен');
    const issues: { field: string; messages: string[] }[] = [];
    if (!isRealDate(dto.dateFrom))
      issues.push({ field: 'dateFrom', messages: ['Некорректная дата'] });
    if (!isRealDate(dto.dateTo)) issues.push({ field: 'dateTo', messages: ['Некорректная дата'] });
    if (!issues.length && dto.dateTo < dto.dateFrom) {
      issues.push({ field: 'dateTo', messages: ['Окончание раньше начала'] });
    }
    if (issues.length) throw AppException.validation(issues);
    const canMedical = this.canMedical(ctx, info);
    if (dto.kind === 'SICK_LEAVE' && (dto.basis || dto.comment) && !canMedical) {
      throw AppException.forbidden(
        'Основание и комментарий больничного требуют права на медицинские документы',
      );
    }
    const from = parseDateOnly(dto.dateFrom);
    const to = parseDateOnly(dto.dateTo);

    const id = await this.prisma.$transaction(async (tx) => {
      await this.assignments.lockEmployee(tx, employeeId);
      const overlap = await tx.employeeAbsence.findFirst({
        where: {
          employeeId,
          status: { in: ['PENDING', 'APPROVED'] },
          dateFrom: { lte: to },
          dateTo: { gte: from },
        },
        select: { id: true },
      });
      if (overlap)
        throw AppException.conflict('Период пересекается с другим отсутствием сотрудника');
      const created = await tx.employeeAbsence.create({
        data: {
          organizationId: info.organizationId,
          employeeId,
          kind: dto.kind,
          dateFrom: from,
          dateTo: to,
          basis: dto.basis?.trim() || null,
          comment: dto.comment?.trim() || null,
          createdById: user.id,
        },
        select: { id: true, kind: true, dateFrom: true, dateTo: true },
      });
      await tx.employeeAbsenceDecision.create({
        data: {
          absenceId: created.id,
          fromStatus: null,
          toStatus: 'PENDING',
          decidedById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'employee.absence_created',
          entityType: 'Employee',
          entityId: employeeId,
          organizationId: info.organizationId,
          branchId: info.branchIds[0] ?? null,
          data: this.auditData(created),
          client,
        },
        tx,
      );
      return created.id;
    });
    return this.toView(await this.loadOne(employeeId, id), canMedical);
  }

  /** Решение по отсутствию: PENDING → APPROVED | REJECTED. Отклонение требует причины. */
  async decide(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    absenceId: string,
    dto: AbsenceDecisionDto,
    client: ClientInfo,
  ): Promise<EmployeeAbsenceView> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_ABSENCES_MANAGE);
    if (info.userId !== null && info.userId === user.id) {
      throw AppException.forbidden('Нельзя принимать решение по собственному отсутствию');
    }
    await this.assertMedicalForSickLeave(ctx, info, employeeId, absenceId);
    const comment = dto.comment?.trim() || null;
    if (dto.decision === 'REJECTED' && !comment) {
      throw AppException.validation([
        { field: 'comment', messages: ['Укажите причину отклонения'] },
      ]);
    }
    await this.transition(
      info,
      user,
      employeeId,
      absenceId,
      ['PENDING'],
      dto.decision,
      comment,
      client,
    );
    return this.toView(await this.loadOne(employeeId, absenceId), this.canMedical(ctx, info));
  }

  async cancel(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    absenceId: string,
    dto: CancelAbsenceDto,
    client: ClientInfo,
  ): Promise<EmployeeAbsenceView> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_ABSENCES_MANAGE);
    await this.assertMedicalForSickLeave(ctx, info, employeeId, absenceId);
    await this.transition(
      info,
      user,
      employeeId,
      absenceId,
      ['PENDING', 'APPROVED'],
      'CANCELLED',
      dto.comment?.trim() || null,
      client,
    );
    return this.toView(await this.loadOne(employeeId, absenceId), this.canMedical(ctx, info));
  }

  private async transition(
    info: EmployeeScopeInfo,
    user: RequestUser,
    employeeId: string,
    absenceId: string,
    allowedFrom: readonly ('PENDING' | 'APPROVED')[],
    to: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    comment: string | null,
    client: ClientInfo,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await this.assignments.lockEmployee(tx, employeeId);
      const current = await tx.employeeAbsence.findFirst({
        where: { id: absenceId, employeeId },
        select: { id: true, kind: true, dateFrom: true, dateTo: true, status: true },
      });
      if (!current) throw AppException.notFound('Отсутствие не найдено');
      if (!(allowedFrom as readonly string[]).includes(current.status)) {
        throw AppException.conflict('Из текущего статуса это действие недоступно');
      }
      await tx.employeeAbsence.update({ where: { id: absenceId }, data: { status: to } });
      await tx.employeeAbsenceDecision.create({
        data: {
          absenceId,
          fromStatus: current.status,
          toStatus: to,
          comment,
          decidedById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: `employee.absence_${to.toLowerCase()}`,
          entityType: 'Employee',
          entityId: employeeId,
          organizationId: info.organizationId,
          branchId: info.branchIds[0] ?? null,
          // Комментарий решения в аудит не пишется (для больничного может содержать медданные).
          data: { ...this.auditData(current), status: { from: current.status, to } },
          client,
        },
        tx,
      );
    });
  }

  async attachDocument(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    absenceId: string,
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ): Promise<EmployeeAbsenceView> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_ABSENCES_MANAGE);
    const absence = await this.loadOne(employeeId, absenceId);
    if (absence.kind === 'SICK_LEAVE' && !this.canMedical(ctx, info)) {
      throw AppException.forbidden('Документы больничного требуют права на медицинские документы');
    }
    if (absence.status === 'CANCELLED' || absence.status === 'REJECTED') {
      throw AppException.conflict('Отсутствие отменено или отклонено');
    }
    if (absence.documentFileId) throw AppException.conflict('Документ уже прикреплён');
    const detected = assertUpload(file);
    const original = file as UploadedFileLike;
    const processed = await this.images.process(original.buffer, detected, 'document');
    const key = this.storage.buildObjectKey({
      organizationId: info.organizationId,
      category: 'employee-documents',
    });
    await this.storage.putObject(key, processed.buffer, processed.mime);
    try {
      await this.prisma.$transaction(async (tx) => {
        const stored = await tx.storedFile.create({
          data: {
            organizationId: info.organizationId,
            storageKey: key,
            originalName: sanitizeFileName(original.originalname, `absence-${randomUUID()}`),
            contentType: processed.mime,
            sizeBytes: processed.buffer.length,
            checksumSha256: createHash('sha256').update(processed.buffer).digest('hex'),
            category: 'employee-absence-document',
            uploadedById: user.id,
          },
        });
        const updated = await tx.employeeAbsence.updateMany({
          where: { id: absenceId, documentFileId: null },
          data: { documentFileId: stored.id },
        });
        if (updated.count !== 1) throw AppException.conflict('Документ уже прикреплён');
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'employee.absence_document_attached',
            entityType: 'Employee',
            entityId: employeeId,
            organizationId: info.organizationId,
            branchId: info.branchIds[0] ?? null,
            data: { absenceId, kind: absence.kind, sizeBytes: processed.buffer.length },
            client,
          },
          tx,
        );
      });
    } catch (error) {
      await this.storage.deleteObject(key).catch(() => undefined);
      throw error;
    }
    return this.toView(await this.loadOne(employeeId, absenceId), this.canMedical(ctx, info));
  }

  async downloadDocument(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    absenceId: string,
    client: ClientInfo,
  ) {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_ABSENCES_READ);
    const absence = await this.loadOne(employeeId, absenceId);
    if (absence.kind === 'SICK_LEAVE' && !this.canMedical(ctx, info)) {
      throw AppException.forbidden('Документы больничного требуют права на медицинские документы');
    }
    if (!absence.document) throw AppException.notFound('Документ не прикреплён');
    await this.audit.record({
      actorUserId: user.id,
      action: 'employee.absence_document_downloaded',
      entityType: 'Employee',
      entityId: employeeId,
      organizationId: info.organizationId,
      branchId: info.branchIds[0] ?? null,
      data: { absenceId, kind: absence.kind },
      client,
    });
    const object = await this.storage.getObjectStream(absence.document.storageKey);
    return {
      ...object,
      contentType: absence.document.contentType,
      fileName: absence.document.originalName,
    };
  }
}
