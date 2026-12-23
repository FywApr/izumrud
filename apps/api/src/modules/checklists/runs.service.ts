import { Injectable } from '@nestjs/common';
import {
  CHECKLIST_SIGNATURE_NOTICE,
  FINDING_SEVERITY_LABELS,
  PERMISSIONS,
  type AuditFactsView,
  type ChecklistPurpose,
  type FindingSeverity,
  type Paginated,
  type PermissionCode,
  type ValidationIssue,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { AccessContext } from '../access-control/access-context.js';
import {
  AccessControlService,
  activeAssignmentWhere,
} from '../access-control/access-control.service.js';
import { AuditService } from '../audit/audit.service.js';
import { dateOnly, isoDate } from '../franchise/franchise-scope.js';
import { dueAtOfDate } from '../franchise/reporting/report-deadlines.js';
import { SystemTasksService } from '../tasks/system-tasks.service.js';
import { isAnswered, validateAnswer, type StoredAnswerFacts } from './checklist-domain.js';
import { loadBranch, scopeWhere, todayIso } from './checklist-scope.js';
import { AuditMethodologyService } from './audit-methodology.service.js';
import type { ApprovedMethodology } from './audit-rating.js';
import type {
  AnswerDto,
  AuditCorrectionDto,
  RunCreateDto,
  RunListQueryDto,
} from './checklists.dto.js';
import { itemOptions } from './templates.service.js';

const P = PERMISSIONS;

export interface PurposeConfig {
  read: PermissionCode;
  act: PermissionCode;
  /** Право, позволяющее назначить другого исполнителя и отменять чужие прохождения. */
  manage: PermissionCode;
}
export const PURPOSE_CONFIG: Record<ChecklistPurpose, PurposeConfig> = {
  GENERAL: {
    read: P.CHECKLISTS_READ,
    act: P.CHECKLISTS_EXECUTE,
    manage: P.CHECKLISTS_TEMPLATES_MANAGE,
  },
  AUDIT: { read: P.AUDITS_READ, act: P.AUDITS_CONDUCT, manage: P.AUDITS_MANAGE },
};

const RUN_DETAIL_INCLUDE = {
  branch: { select: { id: true, name: true } },
  executor: { select: { id: true, fullName: true } },
  template: { select: { id: true, standard: { select: { id: true, code: true, title: true } } } },
  standardVersion: { select: { version: true } },
  version: {
    include: {
      sections: {
        orderBy: { position: 'asc' as const },
        include: { items: { orderBy: { position: 'asc' as const } } },
      },
    },
  },
  answers: {
    include: {
      answeredBy: { select: { id: true, fullName: true } },
      signedBy: { select: { id: true, fullName: true } },
    },
  },
  files: {
    include: { file: { select: { originalName: true, contentType: true, sizeBytes: true } } },
    orderBy: { createdAt: 'asc' as const },
  },
  findings: {
    orderBy: { createdAt: 'asc' as const },
    include: { task: { select: { id: true, number: true, status: true } } },
  },
  events: {
    orderBy: { createdAt: 'asc' as const },
    include: { actor: { select: { id: true, fullName: true } } },
  },
} satisfies Prisma.ChecklistRunInclude;

type RunDetail = Prisma.ChecklistRunGetPayload<{ include: typeof RUN_DETAIL_INCLUDE }>;

@Injectable()
export class RunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly access: AccessControlService,
    private readonly tasks: SystemTasksService,
    private readonly methodology: AuditMethodologyService,
  ) {}

  // ------------------------------------------------------------------ доступ

  /** Видимость: чтение в области либо собственное прохождение при праве исполнения. */
  canView(
    ctx: AccessContext,
    user: RequestUser,
    purpose: ChecklistPurpose,
    run: ScopeRun,
  ): boolean {
    const cfg = PURPOSE_CONFIG[purpose];
    const scope = { organizationId: run.organizationId, branchId: run.branchId };
    return (
      ctx.canAccess(cfg.read, scope) ||
      (run.executorId === user.id && ctx.canAccess(cfg.act, scope))
    );
  }

  async loadHead(ctx: AccessContext, user: RequestUser, id: string, purpose: ChecklistPurpose) {
    const run = await this.prisma.checklistRun.findUnique({ where: { id } });
    // Чужая организация и несовпадающее назначение (аудит через /checklists и наоборот) — одинаковый 404.
    if (!run || run.purpose !== purpose || !this.canView(ctx, user, purpose, run))
      throw AppException.notFound('Не найдено');
    return run;
  }

  /** Менять ответы, файлы и завершать может только исполнитель (аудитор) с правом исполнения в области филиала. */
  async loadForAct(ctx: AccessContext, user: RequestUser, id: string, purpose: ChecklistPurpose) {
    const run = await this.loadHead(ctx, user, id, purpose);
    const cfg = PURPOSE_CONFIG[purpose];
    if (
      run.executorId !== user.id ||
      !ctx.canAccess(cfg.act, { organizationId: run.organizationId, branchId: run.branchId })
    )
      throw AppException.forbidden();
    if (run.status !== 'IN_PROGRESS')
      throw AppException.conflict('Прохождение уже завершено или отменено');
    return run;
  }

  async lock(tx: Prisma.TransactionClient, id: string): Promise<void> {
    const rows = await tx.$queryRaw<{ status: string }[]>`
      SELECT status FROM checklist_runs WHERE id = ${id}::uuid FOR UPDATE`;
    if (rows.length === 0) throw AppException.notFound('Не найдено');
    if (rows[0]!.status !== 'IN_PROGRESS')
      throw AppException.conflict('Прохождение уже завершено или отменено');
  }

  async event(
    tx: Prisma.TransactionClient,
    runId: string,
    actorUserId: string,
    kind: string,
    data?: Record<string, unknown>,
  ) {
    await tx.checklistRunEvent.create({
      data: { runId, actorUserId, kind, data: (data ?? Prisma.DbNull) as Prisma.InputJsonValue },
    });
  }

  // ------------------------------------------------------------------ старт

  private async isAssigned(
    templateId: string,
    userId: string,
    organizationId: string,
    branchId: string,
  ) {
    const rows = await this.prisma.checklistAssignment.findMany({
      where: { templateId, organizationId, revokedAt: null },
    });
    if (rows.length === 0) return false;
    const now = new Date();
    for (const a of rows) {
      if (a.targetType === 'ORGANIZATION') return true;
      if (a.targetType === 'BRANCH' && a.branchId === branchId) return true;
      if (a.targetType === 'EMPLOYEE' && a.userId === userId) return true;
      if (a.targetType === 'ROLE' && (a.branchId === null || a.branchId === branchId)) {
        const has = await this.prisma.accessAssignment.findFirst({
          where: {
            userId,
            roleId: a.roleId as string,
            validFrom: { lte: now },
            OR: [{ validTo: null }, { validTo: { gt: now } }],
            AND: [
              {
                OR: [
                  { scopeType: 'NETWORK' },
                  { scopeType: 'ORGANIZATION', organizationId },
                  { scopeType: 'BRANCH', branchId },
                ],
              },
            ],
          },
          select: { id: true },
        });
        if (has) return true;
      }
    }
    return false;
  }

  async start(
    ctx: AccessContext,
    user: RequestUser,
    purpose: ChecklistPurpose,
    dto: RunCreateDto,
    client: ClientInfo,
  ) {
    const cfg = PURPOSE_CONFIG[purpose];
    const branch = await loadBranch(this.prisma, dto.branchId);
    const scope = { organizationId: branch.organizationId, branchId: branch.id };
    // Чужой филиал: тот же ответ, что и для несуществующего.
    if (!ctx.canAccess(cfg.act, scope)) {
      if (!ctx.has(cfg.act)) throw AppException.forbidden();
      throw AppException.notFound('Филиал не найден');
    }
    const template = await this.prisma.checklistTemplate.findUnique({
      where: { id: dto.templateId },
      include: { standard: { select: { id: true } } },
    });
    if (
      !template ||
      template.purpose !== purpose ||
      (template.organizationId && template.organizationId !== branch.organizationId)
    )
      throw AppException.notFound('Шаблон не найден');
    if (template.archivedAt) throw AppException.conflict('Шаблон в архиве');
    const version = await this.prisma.checklistTemplateVersion.findFirst({
      where: { templateId: template.id, status: 'PUBLISHED' },
      orderBy: { version: 'desc' },
    });
    if (!version) throw AppException.conflict('У шаблона нет опубликованной версии');

    let executorId = user.id;
    if (dto.executorId && dto.executorId !== user.id) {
      if (!ctx.canAccess(cfg.manage, scope)) throw AppException.forbidden();
      const executorCtx = await this.access.loadContext(dto.executorId);
      if (!executorCtx.canAccess(cfg.act, scope))
        throw AppException.badRequest('У исполнителя нет права проходить чек-лист в этом филиале');
      executorId = dto.executorId;
    }
    if (
      purpose === 'GENERAL' &&
      !(await this.isAssigned(template.id, executorId, branch.organizationId, branch.id))
    )
      throw AppException.forbiddenCode(
        'FORBIDDEN',
        'Шаблон не назначен исполнителю в этом филиале',
      );

    const standardVersion = template.standardId
      ? await this.prisma.standardVersion.findFirst({
          where: { standardId: template.standardId },
          orderBy: { version: 'desc' },
          select: { id: true },
        })
      : null;

    const id = await this.prisma.$transaction(async (tx) => {
      const run = await tx.checklistRun.create({
        data: {
          templateId: template.id,
          versionId: version.id,
          purpose,
          standardVersionId: standardVersion?.id ?? null,
          organizationId: branch.organizationId,
          branchId: branch.id,
          executorId,
          performedOn: dateOnly(dto.performedOn ?? todayIso()) as Date,
          createdById: user.id,
        },
      });
      await this.event(tx, run.id, user.id, 'STARTED', { version: version.version });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: purpose === 'AUDIT' ? 'audits.started' : 'checklists.run_started',
          entityType: 'ChecklistRun',
          entityId: run.id,
          organizationId: branch.organizationId,
          branchId: branch.id,
          data: { templateId: template.id, version: version.version, executorId },
          client,
        },
        tx,
      );
      return run.id;
    });
    return this.get(ctx, user, id, purpose);
  }

  // ------------------------------------------------------------------ чтение

  async list(ctx: AccessContext, user: RequestUser, purpose: ChecklistPurpose, q: RunListQueryDto) {
    const cfg = PURPOSE_CONFIG[purpose];
    const readScope = scopeWhere(ctx, cfg.read);
    // Исполнитель видит и свои прохождения при праве исполнения, даже без права чтения.
    const ors: Prisma.ChecklistRunWhereInput[] = [...(readScope ?? [])];
    const actScope = scopeWhere(ctx, cfg.act);
    if (actScope) ors.push(...actScope.map((s) => ({ ...s, executorId: user.id })));
    const empty = {
      items: [],
      meta: { page: q.page, pageSize: q.pageSize, total: 0, totalPages: 0 },
    };
    if (ors.length === 0) {
      if (!ctx.has(cfg.read) && !ctx.has(cfg.act)) throw AppException.forbidden();
      return empty;
    }
    const and: Prisma.ChecklistRunWhereInput[] = [{ purpose }, { OR: ors }];
    if (q.organizationId) and.push({ organizationId: q.organizationId });
    if (q.branchId) and.push({ branchId: q.branchId });
    if (q.templateId) and.push({ templateId: q.templateId });
    if (q.executorId) and.push({ executorId: q.executorId });
    if (q.status) and.push({ status: q.status });
    if (q.dateFrom) and.push({ performedOn: { gte: dateOnly(q.dateFrom) as Date } });
    if (q.dateTo) and.push({ performedOn: { lte: dateOnly(q.dateTo) as Date } });
    if (q.hasOpenCritical)
      and.push({ findings: { some: { severity: 'CRITICAL', status: 'OPEN' } } });
    const where: Prisma.ChecklistRunWhereInput = { AND: and };
    const [total, rows] = await Promise.all([
      this.prisma.checklistRun.count({ where }),
      this.prisma.checklistRun.findMany({
        where,
        orderBy: [{ performedOn: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          branch: { select: { id: true, name: true } },
          executor: { select: { id: true, fullName: true } },
          version: { select: { title: true, version: true } },
          findings: { select: { severity: true, status: true } },
        },
      }),
    ]);
    const items = rows.map((r) => ({
      id: r.id,
      purpose: r.purpose,
      status: r.status,
      organizationId: r.organizationId,
      branch: r.branch,
      executor: r.executor,
      templateId: r.templateId,
      title: r.version.title,
      version: r.version.version,
      performedOn: isoDate(r.performedOn) as string,
      startedAt: r.startedAt.toISOString(),
      completedAt: r.completedAt?.toISOString() ?? null,
      findingsTotal: r.findings.length,
      openCriticalFindings: r.findings.filter(
        (f) => f.severity === 'CRITICAL' && f.status === 'OPEN',
      ).length,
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

  async get(ctx: AccessContext, user: RequestUser, id: string, purpose: ChecklistPurpose) {
    const head = await this.loadHead(ctx, user, id, purpose);
    const run = await this.prisma.checklistRun.findUniqueOrThrow({
      where: { id: head.id },
      include: RUN_DETAIL_INCLUDE,
    });
    return this.detailView(ctx, user, run);
  }

  facts(run: RunDetail, methodology: ApprovedMethodology | null): AuditFactsView {
    const answers = new Map(run.answers.map((a) => [a.itemId, a]));
    const filesByAnswer = new Map<string, { photos: number; signature: number }>();
    for (const f of run.files) {
      if (!f.answerId) continue;
      const c = filesByAnswer.get(f.answerId) ?? { photos: 0, signature: 0 };
      if (f.kind === 'PHOTO') c.photos++;
      if (f.kind === 'SIGNATURE') c.signature++;
      filesByAnswer.set(f.answerId, c);
    }
    let itemsTotal = 0;
    let requiredTotal = 0;
    let answered = 0;
    let requiredAnswered = 0;
    for (const s of run.version.sections)
      for (const i of s.items) {
        itemsTotal++;
        const a = answers.get(i.id);
        const done = isAnswered(
          i.answerType,
          a ? this.storedFacts(a, filesByAnswer.get(a.id)) : undefined,
          run.purpose,
        );
        if (i.required) requiredTotal++;
        if (done) {
          answered++;
          if (i.required) requiredAnswered++;
        }
      }
    const bySeverity: Record<FindingSeverity, number> = { MINOR: 0, MAJOR: 0, CRITICAL: 0 };
    for (const f of run.findings) bySeverity[f.severity]++;
    const verdicts = run.answers.map((a) => a.verdict);
    return {
      itemsTotal,
      requiredTotal,
      answered,
      requiredAnswered,
      passed: verdicts.filter((v) => v === 'PASS').length,
      failed: verdicts.filter((v) => v === 'FAIL').length,
      notApplicable: verdicts.filter((v) => v === 'NOT_APPLICABLE').length,
      findingsTotal: run.findings.length,
      findingsBySeverity: bySeverity,
      openFindings: run.findings.filter((f) => f.status === 'OPEN').length,
      openCriticalFindings: run.findings.filter(
        (f) => f.severity === 'CRITICAL' && f.status === 'OPEN',
      ).length,
      rating: this.methodology.rate(
        {
          items: run.version.sections.flatMap((sec) =>
            sec.items.map((it) => ({ id: it.id, weight: it.weight })),
          ),
          verdicts: new Map(run.answers.map((a) => [a.itemId, a.verdict])),
          criticalFindings: bySeverity.CRITICAL,
        },
        methodology,
      ),
    };
  }

  private storedFacts(
    a: RunDetail['answers'][number],
    files: { photos: number; signature: number } | undefined,
  ): StoredAnswerFacts {
    return {
      valueBool: a.valueBool,
      valueText: a.valueText,
      valueDate: a.valueDate,
      valueOption: a.valueOption,
      comment: a.comment,
      verdict: a.verdict,
      signatureKind: a.signatureKind,
      photos: files?.photos ?? 0,
      signatureFiles: files?.signature ?? 0,
    };
  }

  private async detailView(ctx: AccessContext, user: RequestUser, run: RunDetail) {
    const methodology = (await this.methodology.forRuns([run]))(run);
    const answers = new Map(run.answers.map((a) => [a.itemId, a]));
    const cfg = PURPOSE_CONFIG[run.purpose];
    const canAct =
      run.status === 'IN_PROGRESS' &&
      run.executorId === user.id &&
      ctx.canAccess(cfg.act, { organizationId: run.organizationId, branchId: run.branchId });
    return {
      id: run.id,
      purpose: run.purpose,
      status: run.status,
      organizationId: run.organizationId,
      branch: run.branch,
      executor: run.executor,
      performedOn: isoDate(run.performedOn) as string,
      startedAt: run.startedAt.toISOString(),
      completedAt: run.completedAt?.toISOString() ?? null,
      cancelledAt: run.cancelledAt?.toISOString() ?? null,
      cancelReason: run.cancelReason,
      template: {
        id: run.templateId,
        title: run.version.title,
        version: run.version.version,
        standard: run.template.standard,
        standardVersion: run.standardVersion?.version ?? null,
      },
      canEdit: canAct,
      canCancel:
        run.status === 'IN_PROGRESS' &&
        (run.executorId === user.id ||
          ctx.canAccess(cfg.manage, {
            organizationId: run.organizationId,
            branchId: run.branchId,
          })),
      signatureNotice: CHECKLIST_SIGNATURE_NOTICE,
      sections: run.version.sections.map((s) => ({
        id: s.id,
        title: s.title,
        items: s.items.map((i) => {
          const a = answers.get(i.id);
          return {
            id: i.id,
            title: i.title,
            description: i.description,
            answerType: i.answerType,
            required: i.required,
            options: itemOptions(i.options),
            answer: a
              ? {
                  valueBool: a.valueBool,
                  valueText: a.valueText,
                  valueDate: isoDate(a.valueDate),
                  valueOption: a.valueOption,
                  comment: a.comment,
                  verdict: a.verdict,
                  answeredBy: a.answeredBy,
                  answeredAt: a.answeredAt.toISOString(),
                  signature: a.signatureKind
                    ? {
                        kind: a.signatureKind,
                        signedBy: a.signedBy,
                        signedAt: a.signedAt?.toISOString() ?? null,
                        // Подпись чек-листа не является ЭЦП и не имеет юридической значимости (ТЗ 2.5.8, ADR-070).
                        isLegallySignificantESignature: false,
                        notice: CHECKLIST_SIGNATURE_NOTICE,
                      }
                    : null,
                }
              : null,
          };
        }),
      })),
      files: run.files.map((f) => ({
        id: f.fileId,
        kind: f.kind,
        itemId: f.answerId ? (run.answers.find((a) => a.id === f.answerId)?.itemId ?? null) : null,
        findingId: f.findingId,
        originalName: f.file.originalName,
        contentType: f.file.contentType,
        sizeBytes: f.file.sizeBytes,
        createdAt: f.createdAt.toISOString(),
      })),
      findings: run.findings.map((f) => ({
        id: f.id,
        itemId: f.itemId,
        severity: f.severity,
        severityLabel: FINDING_SEVERITY_LABELS[f.severity],
        description: f.description,
        status: f.status,
        resolvedAt: f.resolvedAt?.toISOString() ?? null,
        resolutionComment: f.resolutionComment,
        task: f.task ? { id: f.task.id, number: f.task.number, status: f.task.status } : null,
        createdAt: f.createdAt.toISOString(),
      })),
      events: run.events.map((e) => ({
        id: e.id,
        kind: e.kind,
        actor: e.actor,
        data: e.data,
        createdAt: e.createdAt.toISOString(),
      })),
      facts: this.facts(run, methodology),
    };
  }

  // ------------------------------------------------------------------ ответы

  async setAnswer(
    ctx: AccessContext,
    user: RequestUser,
    purpose: ChecklistPurpose,
    runId: string,
    itemId: string,
    dto: AnswerDto,
    client: ClientInfo,
  ) {
    const run = await this.loadForAct(ctx, user, runId, purpose);
    const item = await this.prisma.checklistItem.findFirst({
      where: { id: itemId, versionId: run.versionId },
    });
    if (!item) throw AppException.notFound('Пункт не найден');
    const options = itemOptions(item.options);
    const issues = validateAnswer({ answerType: item.answerType, options }, dto, purpose);
    if (issues.length) throw AppException.validation(issues);
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, runId);
      const existing = await tx.checklistAnswer.findUnique({
        where: { runId_itemId: { runId, itemId } },
      });
      const now = new Date();
      const common = {
        valueBool: dto.valueBool ?? null,
        valueText: dto.valueText?.trim() || null,
        valueDate: dateOnly(dto.valueDate ?? null),
        valueOption: dto.valueOption ?? null,
        comment: dto.comment?.trim() || null,
        verdict: dto.verdict ?? null,
        answeredById: user.id,
        answeredAt: now,
      };
      let signature: {
        signatureKind?: 'ACKNOWLEDGEMENT' | null;
        signedById?: string | null;
        signedAt?: Date | null;
      } = {};
      if (item.answerType === 'SIGNATURE') {
        if (dto.signature === 'ACKNOWLEDGEMENT') {
          signature = { signatureKind: 'ACKNOWLEDGEMENT', signedById: user.id, signedAt: now };
        } else if (existing?.signatureKind === 'ACKNOWLEDGEMENT') {
          signature = { signatureKind: null, signedById: null, signedAt: null };
        }
      }
      if (existing) {
        await tx.checklistAnswer.update({
          where: { id: existing.id },
          data: { ...common, ...signature },
        });
      } else {
        await tx.checklistAnswer.create({
          data: { runId, itemId, ...common, ...signature },
        });
      }
      await this.event(tx, runId, user.id, 'ANSWER_SET', { itemId, answerType: item.answerType });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: purpose === 'AUDIT' ? 'audits.answer_set' : 'checklists.answer_set',
          entityType: 'ChecklistRun',
          entityId: runId,
          organizationId: run.organizationId,
          branchId: run.branchId,
          // Значения ответов в журнал не пишутся (могут содержать произвольный текст).
          data: { itemId },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, user, runId, purpose);
  }

  // ------------------------------------------------------------------ завершение и отмена

  async complete(
    ctx: AccessContext,
    user: RequestUser,
    purpose: ChecklistPurpose,
    runId: string,
    client: ClientInfo,
    corrections: AuditCorrectionDto[] = [],
  ) {
    const head = await this.loadForAct(ctx, user, runId, purpose);
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, runId);
      const run = await tx.checklistRun.findUniqueOrThrow({
        where: { id: runId },
        include: RUN_DETAIL_INCLUDE,
      });
      const plan = await this.planCorrections(tx, run, corrections);
      const answers = new Map(run.answers.map((a) => [a.itemId, a]));
      const fileCounts = new Map<string, { photos: number; signature: number }>();
      for (const f of run.files) {
        if (!f.answerId) continue;
        const c = fileCounts.get(f.answerId) ?? { photos: 0, signature: 0 };
        if (f.kind === 'PHOTO') c.photos++;
        if (f.kind === 'SIGNATURE') c.signature++;
        fileCounts.set(f.answerId, c);
      }
      const issues: ValidationIssue[] = [];
      const findingItems = new Set(
        run.findings.map((f) => f.itemId).filter((x): x is string => !!x),
      );
      for (const s of run.version.sections)
        for (const i of s.items) {
          const a = answers.get(i.id);
          if (
            i.required &&
            !isAnswered(
              i.answerType,
              a ? this.storedFacts(a, fileCounts.get(a.id)) : undefined,
              run.purpose,
            )
          )
            issues.push({
              field: `items.${i.id}`,
              messages: [`Обязательный пункт не заполнен: ${i.title}`],
            });
          if (run.purpose === 'AUDIT' && a?.verdict === 'FAIL' && !findingItems.has(i.id))
            issues.push({
              field: `items.${i.id}`,
              messages: [`Для пункта с результатом «не соответствует» нужно замечание: ${i.title}`],
            });
        }
      if (issues.length) throw AppException.validation(issues);

      const now = new Date();
      await tx.checklistRun.update({
        where: { id: runId },
        data: {
          status: 'COMPLETED',
          completedAt: now,
          // Методика фиксируется при завершении аудита: утверждение новой версии не меняет рейтинг завершённых.
          ...(run.purpose === 'AUDIT'
            ? { methodologyId: (await this.methodology.active(tx))?.id ?? null }
            : {}),
        },
      });
      if (run.purpose === 'AUDIT') {
        // Задачи на исправление — общий механизм «Задачи» (ТЗ 2.5.12), идемпотентно по source_key.
        for (const f of run.findings) {
          if (f.taskId) continue;
          const task = await this.tasks.ensure(
            {
              sourceKey: `checklist-finding:${f.id}`,
              organizationId: run.organizationId,
              branchId: run.branchId,
              kind: 'GENERAL',
              title: `Исправить нарушение аудита (${FINDING_SEVERITY_LABELS[f.severity].toLowerCase()}): ${f.description}`,
              basis: `Аудит «${run.version.title}» от ${isoDate(run.performedOn)}, филиал «${run.branch.name}»`,
              description: f.description,
              assigneeId: plan.get(f.id)?.assigneeId ?? null,
              authorId: user.id,
              dueAt: plan.get(f.id)?.dueAt ?? null,
            },
            tx,
          );
          await tx.checklistFinding.update({ where: { id: f.id }, data: { taskId: task.id } });
        }
      }
      await this.event(tx, runId, user.id, 'COMPLETED', {
        findings: run.findings.length,
        corrections: plan.size,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: run.purpose === 'AUDIT' ? 'audits.completed' : 'checklists.run_completed',
          entityType: 'ChecklistRun',
          entityId: runId,
          organizationId: head.organizationId,
          branchId: head.branchId,
          data: {
            findings: run.findings.length,
            corrections: [...plan].map(([findingId, c]) => ({
              findingId,
              assigneeId: c.assigneeId,
              dueOn: c.dueOn,
            })),
          },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, user, runId, purpose);
  }

  /**
   * Исполнитель и срок задач на исправление, указанные при завершении (ТЗ 2.5.12). Замечание должно принадлежать
   * аудиту; исполнитель — активный пользователь с действующим доступом в организации аудита (или «Сеть»);
   * срок не в прошлом (Asia/Almaty). Ничего не указано — задача создаётся без исполнителя и срока, как раньше.
   */
  private async planCorrections(
    tx: Prisma.TransactionClient,
    run: RunDetail,
    corrections: AuditCorrectionDto[],
  ): Promise<Map<string, { assigneeId: string | null; dueOn: string | null; dueAt: Date | null }>> {
    const plan = new Map<
      string,
      { assigneeId: string | null; dueOn: string | null; dueAt: Date | null }
    >();
    if (corrections.length === 0) return plan;
    if (run.purpose !== 'AUDIT')
      throw AppException.badRequest('Исправления указываются только при завершении аудита');
    const findingIds = new Set(run.findings.map((f) => f.id));
    const today = todayIso();
    const issues: ValidationIssue[] = [];
    for (const c of corrections) {
      if (!findingIds.has(c.findingId)) {
        issues.push({ field: 'corrections', messages: ['Замечание не принадлежит этому аудиту'] });
        continue;
      }
      if (plan.has(c.findingId)) {
        issues.push({ field: 'corrections', messages: ['Замечание указано дважды'] });
        continue;
      }
      if (c.dueOn && c.dueOn < today)
        issues.push({ field: `corrections.${c.findingId}.dueOn`, messages: ['Срок уже прошёл'] });
      if (c.assigneeId) {
        const ok = await tx.accessAssignment.findFirst({
          where: {
            userId: c.assigneeId,
            user: { status: 'ACTIVE' },
            AND: [
              { OR: [{ organizationId: run.organizationId }, { scopeType: 'NETWORK' }] },
              activeAssignmentWhere(new Date()),
            ],
          },
          select: { id: true },
        });
        if (!ok)
          issues.push({
            field: `corrections.${c.findingId}.assigneeId`,
            messages: ['У исполнителя нет действующего доступа к организации аудита'],
          });
      }
      plan.set(c.findingId, {
        assigneeId: c.assigneeId ?? null,
        dueOn: c.dueOn ?? null,
        dueAt: c.dueOn ? dueAtOfDate(c.dueOn) : null,
      });
    }
    if (issues.length) throw AppException.validation(issues);
    return plan;
  }

  async cancel(
    ctx: AccessContext,
    user: RequestUser,
    purpose: ChecklistPurpose,
    runId: string,
    reason: string,
    client: ClientInfo,
  ) {
    const run = await this.loadHead(ctx, user, runId, purpose);
    const cfg = PURPOSE_CONFIG[purpose];
    const scope = { organizationId: run.organizationId, branchId: run.branchId };
    const own = run.executorId === user.id && ctx.canAccess(cfg.act, scope);
    if (!own && !ctx.canAccess(cfg.manage, scope)) throw AppException.forbidden();
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, runId);
      await tx.checklistRun.update({
        where: { id: runId },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason },
      });
      await this.event(tx, runId, user.id, 'CANCELLED', { reason });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: purpose === 'AUDIT' ? 'audits.cancelled' : 'checklists.run_cancelled',
          entityType: 'ChecklistRun',
          entityId: runId,
          organizationId: run.organizationId,
          branchId: run.branchId,
          client,
        },
        tx,
      );
    });
    return this.get(ctx, user, runId, purpose);
  }
}

interface ScopeRun {
  organizationId: string;
  branchId: string;
  executorId: string;
}
