import { Injectable } from '@nestjs/common';
import {
  CHECKLIST_LIMITS,
  FINDING_SEVERITY_LABELS,
  PERMISSIONS,
  type Paginated,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { dateOnly, isoDate } from '../franchise/franchise-scope.js';
import { scopeWhere } from './checklist-scope.js';
import type {
  FindingCreateDto,
  FindingListQueryDto,
  FindingStatusDto,
  FindingUpdateDto,
} from './checklists.dto.js';
import { RunsService } from './runs.service.js';

const P = PERMISSIONS;

/** Замечания и нарушения аудитов (ТЗ 2.5.12): фиксируются аудитором до завершения; после — меняется только статус исправления. */
@Injectable()
export class FindingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly runs: RunsService,
  ) {}

  async create(
    ctx: AccessContext,
    user: RequestUser,
    runId: string,
    dto: FindingCreateDto,
    client: ClientInfo,
  ) {
    const run = await this.runs.loadForAct(ctx, user, runId, 'AUDIT');
    if (dto.itemId) {
      const item = await this.prisma.checklistItem.findFirst({
        where: { id: dto.itemId, versionId: run.versionId },
      });
      if (!item) throw AppException.notFound('Пункт не найден');
    }
    const created = await this.prisma.$transaction(async (tx) => {
      await this.runs.lock(tx, runId);
      if (
        (await tx.checklistFinding.count({ where: { runId } })) >= CHECKLIST_LIMITS.findingsPerRun
      )
        throw AppException.badRequest(
          `Не более ${CHECKLIST_LIMITS.findingsPerRun} замечаний в аудите`,
        );
      const f = await tx.checklistFinding.create({
        data: {
          runId,
          itemId: dto.itemId ?? null,
          organizationId: run.organizationId,
          branchId: run.branchId,
          severity: dto.severity,
          description: dto.description,
          createdById: user.id,
        },
      });
      await this.runs.event(tx, runId, user.id, 'FINDING_ADDED', {
        findingId: f.id,
        severity: f.severity,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'audits.finding_added',
          entityType: 'ChecklistRun',
          entityId: runId,
          organizationId: run.organizationId,
          branchId: run.branchId,
          data: { findingId: f.id, severity: f.severity },
          client,
        },
        tx,
      );
      return f;
    });
    return { id: created.id };
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    runId: string,
    findingId: string,
    dto: FindingUpdateDto,
    client: ClientInfo,
  ) {
    const run = await this.runs.loadForAct(ctx, user, runId, 'AUDIT');
    await this.prisma.$transaction(async (tx) => {
      await this.runs.lock(tx, runId);
      const f = await tx.checklistFinding.findFirst({ where: { id: findingId, runId } });
      if (!f) throw AppException.notFound('Замечание не найдено');
      await tx.checklistFinding.update({
        where: { id: findingId },
        data: {
          severity: dto.severity ?? f.severity,
          description: dto.description ?? f.description,
        },
      });
      await this.runs.event(tx, runId, user.id, 'FINDING_UPDATED', {
        findingId,
        severity: dto.severity ?? f.severity,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'audits.finding_updated',
          entityType: 'ChecklistRun',
          entityId: runId,
          organizationId: run.organizationId,
          branchId: run.branchId,
          data: { findingId },
          client,
        },
        tx,
      );
    });
  }

  async remove(
    ctx: AccessContext,
    user: RequestUser,
    runId: string,
    findingId: string,
    client: ClientInfo,
  ) {
    const run = await this.runs.loadForAct(ctx, user, runId, 'AUDIT');
    await this.prisma.$transaction(async (tx) => {
      await this.runs.lock(tx, runId);
      const f = await tx.checklistFinding.findFirst({ where: { id: findingId, runId } });
      if (!f) throw AppException.notFound('Замечание не найдено');
      if ((await tx.checklistFile.count({ where: { findingId } })) > 0)
        throw AppException.conflict('Сначала удалите файлы замечания');
      await tx.checklistFinding.delete({ where: { id: findingId } });
      await this.runs.event(tx, runId, user.id, 'FINDING_REMOVED', { findingId });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'audits.finding_removed',
          entityType: 'ChecklistRun',
          entityId: runId,
          organizationId: run.organizationId,
          branchId: run.branchId,
          data: { findingId },
          client,
        },
        tx,
      );
    });
  }

  /** Статус исправления: после завершения аудита; только `audits.manage` в области филиала. */
  async setStatus(
    ctx: AccessContext,
    user: RequestUser,
    findingId: string,
    dto: FindingStatusDto,
    client: ClientInfo,
  ) {
    const f = await this.prisma.checklistFinding.findUnique({
      where: { id: findingId },
      include: { run: true },
    });
    const scope = f && { organizationId: f.organizationId, branchId: f.branchId };
    if (
      !f ||
      !scope ||
      !(ctx.canAccess(P.AUDITS_READ, scope) || ctx.canAccess(P.AUDITS_MANAGE, scope))
    )
      throw AppException.notFound('Замечание не найдено');
    if (!ctx.canAccess(P.AUDITS_MANAGE, scope)) throw AppException.forbidden();
    if (f.run.status !== 'COMPLETED')
      throw AppException.conflict('Статус исправления меняется после завершения аудита');
    if (dto.status === f.status) return { id: f.id, status: f.status };
    await this.prisma.$transaction(async (tx) => {
      await tx.checklistFinding.update({
        where: { id: findingId },
        data:
          dto.status === 'OPEN'
            ? {
                status: 'OPEN',
                resolvedAt: null,
                resolvedById: null,
                resolutionComment: dto.comment ?? null,
              }
            : {
                status: dto.status,
                resolvedAt: new Date(),
                resolvedById: user.id,
                resolutionComment: dto.comment ?? null,
              },
      });
      await this.runs.event(tx, f.runId, user.id, 'FINDING_STATUS', {
        findingId,
        from: f.status,
        to: dto.status,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'audits.finding_status',
          entityType: 'ChecklistFinding',
          entityId: findingId,
          organizationId: f.organizationId,
          branchId: f.branchId,
          data: { from: f.status, to: dto.status },
          client,
        },
        tx,
      );
    });
    return { id: f.id, status: dto.status };
  }

  /** Реестр нарушений в области `audits.read`; для сети — по всем франчайзи (критические видны только с этим правом). */
  async list(ctx: AccessContext, q: FindingListQueryDto) {
    const scope = scopeWhere(ctx, P.AUDITS_READ);
    if (!ctx.has(P.AUDITS_READ)) throw AppException.forbidden();
    const empty = {
      items: [],
      meta: { page: q.page, pageSize: q.pageSize, total: 0, totalPages: 0 },
    };
    if (!scope) return empty;
    const and: Prisma.ChecklistFindingWhereInput[] = [
      { OR: scope },
      { run: { status: 'COMPLETED' } },
    ];
    if (q.organizationId) and.push({ organizationId: q.organizationId });
    if (q.branchId) and.push({ branchId: q.branchId });
    if (q.severity) and.push({ severity: q.severity });
    if (q.status) and.push({ status: q.status });
    if (q.dateFrom) and.push({ run: { performedOn: { gte: dateOnly(q.dateFrom) as Date } } });
    if (q.dateTo) and.push({ run: { performedOn: { lte: dateOnly(q.dateTo) as Date } } });
    const where: Prisma.ChecklistFindingWhereInput = { AND: and };
    const [total, rows] = await Promise.all([
      this.prisma.checklistFinding.count({ where }),
      this.prisma.checklistFinding.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          organization: { select: { name: true } },
          branch: { select: { name: true } },
          run: { select: { id: true, performedOn: true } },
          task: { select: { id: true, number: true, status: true } },
        },
      }),
    ]);
    const items = rows.map((f) => ({
      id: f.id,
      auditId: f.runId,
      organizationId: f.organizationId,
      organizationName: f.organization.name,
      branchId: f.branchId,
      branchName: f.branch.name,
      severity: f.severity,
      severityLabel: FINDING_SEVERITY_LABELS[f.severity],
      status: f.status,
      description: f.description,
      auditDate: isoDate(f.run.performedOn) as string,
      task: f.task ? { id: f.task.id, number: f.task.number, status: f.task.status } : null,
      createdAt: f.createdAt.toISOString(),
    }));
    return {
      items,
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    } satisfies Paginated<(typeof items)[number]>;
  }
}
