import { Injectable } from '@nestjs/common';
import type {
  FranchiseReportAction,
  FranchiseReportDetailView,
  FranchiseReportEventKind,
  FranchiseReportsSummaryView,
  FranchiseReportView,
  Paginated,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { TasksService } from '../../tasks/tasks.service.js';
import { dateOnly, isoDate } from '../franchise-scope.js';
import { RestrictedModeService } from '../restrictions/restricted-mode.service.js';
import {
  dueAtOfDate,
  hqDeadlines,
  isPeriodStart,
  periodEnd,
  periodicDueDate,
  revisionDueAt,
  type PeriodicKind,
} from './report-deadlines.js';
import type {
  CommentDto,
  ReportCreateDto,
  ReportListQueryDto,
  ReportUpdateDto,
} from './reporting.dto.js';
import {
  assertResponsibleUser,
  franchiseRecipients,
  headOrganizationId,
  hqRecipients,
  loadSettings,
  OPEN_STATUSES,
  P,
  type Db,
} from './reporting-support.js';
import { defaultWorkingDay } from '../../tasks/business-calendar.js';

type Tx = Prisma.TransactionClient;

const REPORT_INCLUDE = {
  organization: { select: { name: true } },
  type: { select: { name: true, periodicity: true } },
  responsibleUser: { select: { fullName: true } },
  _count: { select: { files: true } },
} satisfies Prisma.FranchiseReportInclude;
type ReportRow = Prisma.FranchiseReportGetPayload<{ include: typeof REPORT_INCLUDE }>;

export function isOverdue(r: { status: string; dueAt: Date }, now: Date): boolean {
  return (r.status === 'DRAFT' || r.status === 'NEEDS_REVISION') && r.dueAt <= now;
}

export function isHqOverdue(r: { status: string; reviewDueAt: Date | null }, now: Date): boolean {
  return (
    (r.status === 'SUBMITTED' || r.status === 'IN_REVIEW') &&
    r.reviewDueAt !== null &&
    r.reviewDueAt <= now
  );
}

export function reportView(r: ReportRow, now = new Date()): FranchiseReportView {
  return {
    id: r.id,
    organizationId: r.organizationId,
    organizationName: r.organization.name,
    typeId: r.typeId,
    typeName: r.type.name,
    periodicity: r.type.periodicity,
    mandatory: r.mandatory,
    minFiles: r.minFiles,
    periodStart: isoDate(r.periodStart) as string,
    periodEnd: isoDate(r.periodEnd) as string,
    status: r.status,
    responsibleUserId: r.responsibleUserId,
    responsibleName: r.responsibleUser?.fullName ?? null,
    dueAt: r.dueAt.toISOString(),
    overdue: isOverdue(r, now),
    submittedAt: r.submittedAt?.toISOString() ?? null,
    reviewDueAt: r.reviewDueAt?.toISOString() ?? null,
    hqOverdue: isHqOverdue(r, now),
    returnedAt: r.returnedAt?.toISOString() ?? null,
    acceptedAt: r.acceptedAt?.toISOString() ?? null,
    filesCount: r._count.files,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/**
 * Отчётность франчайзи (ТЗ 2.5.12, 2.5.18; ADR-068). Статусы: DRAFT → SUBMITTED → IN_REVIEW → ACCEPTED | NEEDS_REVISION
 * (→ повторная отправка). Принять/вернуть может только пользователь ГО с правом проверки в области «Сеть»;
 * франчайзи свой отчёт принять не может. Молчание ГО не меняет статус. Просрочка — вычисляемый признак.
 */
@Injectable()
export class ReportingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly tasks: TasksService,
    private readonly restricted: RestrictedModeService,
  ) {}

  // ---- доступ -----------------------------------------------------------------------------------

  private isReviewer(ctx: AccessContext): boolean {
    return ctx.scopeFilter(P.FRANCHISE_REPORTS_REVIEW).kind === 'all';
  }

  /** Отчёт в области чтения; чужой и несуществующий — одинаковый 404 (без раскрытия). */
  async loadForRead(ctx: AccessContext, id: string): Promise<ReportRow> {
    const row = await this.prisma.franchiseReport.findUnique({
      where: { id },
      include: REPORT_INCLUDE,
    });
    if (!row || !ctx.canAccess(P.FRANCHISE_REPORTS_READ, { organizationId: row.organizationId }))
      throw AppException.notFound('Отчёт не найден');
    return row;
  }

  /** Отчёт в области сдачи (запись франчайзи-стороны). Видимый, но недоступный для записи — 403. */
  async loadForSubmit(ctx: AccessContext, id: string): Promise<ReportRow> {
    const row = await this.loadForRead(ctx, id);
    if (!ctx.canAccess(P.FRANCHISE_REPORTS_SUBMIT, { organizationId: row.organizationId }))
      throw AppException.forbidden();
    return row;
  }

  private async loadForReview(ctx: AccessContext, id: string): Promise<ReportRow> {
    const row = await this.loadForRead(ctx, id);
    if (!this.isReviewer(ctx))
      throw AppException.forbidden('Проверять отчёты может только головной офис');
    return row;
  }

  private actionsOf(ctx: AccessContext, r: ReportRow): FranchiseReportAction[] {
    const actions: FranchiseReportAction[] = [];
    const canSubmit = ctx.canAccess(P.FRANCHISE_REPORTS_SUBMIT, {
      organizationId: r.organizationId,
    });
    const reviewer = this.isReviewer(ctx);
    if (canSubmit && (OPEN_STATUSES as readonly string[]).includes(r.status))
      actions.push('edit', 'submit');
    if (reviewer && r.status === 'SUBMITTED') actions.push('start_review');
    if (reviewer && (r.status === 'SUBMITTED' || r.status === 'IN_REVIEW')) actions.push('return');
    if (reviewer && r.status === 'IN_REVIEW') actions.push('accept');
    if (canSubmit || reviewer) actions.push('comment');
    return actions;
  }

  // ---- чтение -----------------------------------------------------------------------------------

  async list(ctx: AccessContext, q: ReportListQueryDto): Promise<Paginated<FranchiseReportView>> {
    const scope = ctx.scopeFilter(P.FRANCHISE_REPORTS_READ);
    const empty = {
      items: [],
      meta: { page: q.page, pageSize: q.pageSize, total: 0, totalPages: 0 },
    };
    if (scope.kind === 'none') return empty;
    const now = new Date();
    const and: Prisma.FranchiseReportWhereInput[] = [];
    if (scope.kind === 'scoped') {
      if (scope.organizationIds.length === 0) return empty;
      and.push({ organizationId: { in: scope.organizationIds } });
    }
    if (q.organizationId) and.push({ organizationId: q.organizationId });
    if (q.typeId) and.push({ typeId: q.typeId });
    if (q.status) and.push({ status: q.status });
    if (q.overdue === true) and.push({ status: { in: [...OPEN_STATUSES] }, dueAt: { lte: now } });
    if (q.hqOverdue === true)
      and.push({ status: { in: ['SUBMITTED', 'IN_REVIEW'] }, reviewDueAt: { lte: now } });
    if (q.periodFrom) and.push({ periodStart: { gte: dateOnly(q.periodFrom) as Date } });
    if (q.periodTo) and.push({ periodStart: { lte: dateOnly(q.periodTo) as Date } });
    const where: Prisma.FranchiseReportWhereInput = { AND: and };
    const [total, rows] = await Promise.all([
      this.prisma.franchiseReport.count({ where }),
      this.prisma.franchiseReport.findMany({
        where,
        orderBy: [{ dueAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: REPORT_INCLUDE,
      }),
    ]);
    return {
      items: rows.map((r) => reportView(r, now)),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  async get(ctx: AccessContext, id: string): Promise<FranchiseReportDetailView> {
    const row = await this.loadForRead(ctx, id);
    const [files, events] = await Promise.all([
      this.prisma.franchiseReportFile.findMany({
        where: { reportId: id },
        orderBy: { createdAt: 'asc' },
        include: { file: true },
      }),
      this.prisma.franchiseReportEvent.findMany({
        where: { reportId: id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: { actor: { select: { fullName: true } } },
      }),
    ]);
    return {
      ...reportView(row),
      files: files.map((f) => ({
        id: f.fileId,
        originalName: f.file.originalName,
        contentType: f.file.contentType,
        sizeBytes: f.file.sizeBytes,
        createdAt: f.createdAt.toISOString(),
      })),
      history: events.map((e) => ({
        id: e.id,
        kind: e.kind as FranchiseReportEventKind,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        comment: e.comment,
        dueAt: e.dueAt?.toISOString() ?? null,
        actorUserId: e.actorUserId,
        actorName: e.actor?.fullName ?? null,
        createdAt: e.createdAt.toISOString(),
      })),
      actions: this.actionsOf(ctx, row),
    };
  }

  /** Строки базового отчёта «Отчётность франчайзи»: отчёты организации с началом периода в [from, to]. */
  async rowsForReport(
    ctx: AccessContext,
    organizationId: string,
    from: string,
    to: string,
  ): Promise<FranchiseReportView[]> {
    if (!ctx.canAccess(P.FRANCHISE_REPORTS_READ, { organizationId }))
      throw AppException.notFound('Организация не найдена');
    const now = new Date();
    const rows = await this.prisma.franchiseReport.findMany({
      where: {
        organizationId,
        periodStart: { gte: dateOnly(from) as Date, lte: dateOnly(to) as Date },
      },
      orderBy: [{ periodStart: 'asc' }, { id: 'asc' }],
      take: 600,
      include: REPORT_INCLUDE,
    });
    return rows.map((r) => reportView(r, now));
  }

  /** Блок «Отчётность в головной офис» кабинета: ближайшие сроки, последние отчёты, состояние режима. */
  async summary(ctx: AccessContext, organizationId?: string): Promise<FranchiseReportsSummaryView> {
    const scope = ctx.scopeFilter(P.FRANCHISE_REPORTS_READ);
    if (scope.kind === 'none') throw AppException.forbidden();
    let orgId = organizationId;
    if (!orgId) {
      if (scope.kind === 'scoped' && scope.organizationIds.length === 1)
        orgId = scope.organizationIds[0];
      else throw AppException.badRequest('Укажите организацию');
    }
    if (!orgId || !ctx.canAccess(P.FRANCHISE_REPORTS_READ, { organizationId: orgId }))
      throw AppException.notFound('Франчайзи не найден');
    const now = new Date();
    const [upcoming, recent, state] = await Promise.all([
      this.prisma.franchiseReport.findMany({
        where: { organizationId: orgId, status: { in: [...OPEN_STATUSES] } },
        orderBy: { dueAt: 'asc' },
        take: 5,
        include: REPORT_INCLUDE,
      }),
      this.prisma.franchiseReport.findMany({
        where: { organizationId: orgId },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: 5,
        include: REPORT_INCLUDE,
      }),
      this.restricted.state(orgId, now),
    ]);
    return {
      organizationId: orgId,
      upcoming: upcoming.map((r) => reportView(r, now)),
      recent: recent.map((r) => reportView(r, now)),
      restricted: state.restricted,
    };
  }

  // ---- создание ---------------------------------------------------------------------------------

  /** Календарь организации — существующий `work_calendar_days` (TasksService.calendar). */
  async orgCalendar(organizationId: string, db: Db = this.prisma) {
    return this.tasks.calendar(organizationId, db);
  }

  async hqCalendar(db: Db = this.prisma) {
    const hq = await headOrganizationId(db);
    return hq ? this.tasks.calendar(hq, db) : defaultWorkingDay(new Map());
  }

  /**
   * Создаёт экземпляр отчёта (идемпотентно по UNIQUE организация+тип+период): возвращает null, если он уже есть.
   * Используется заданием генерации и ручным созданием.
   */
  async createInstance(args: {
    organizationId: string;
    type: { id: string; mandatory: boolean; minFiles: number };
    periodStart: string;
    periodEnd: string;
    dueAt: Date;
    responsibleUserId: string | null;
    actorUserId: string | null;
    now: Date;
    client?: ClientInfo;
  }): Promise<string | null> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await tx.franchiseReport.create({
          data: {
            organizationId: args.organizationId,
            typeId: args.type.id,
            periodStart: dateOnly(args.periodStart) as Date,
            periodEnd: dateOnly(args.periodEnd) as Date,
            responsibleUserId: args.responsibleUserId,
            mandatory: args.type.mandatory,
            minFiles: args.type.minFiles,
            dueAt: args.dueAt,
            deadlineSetAt: args.now,
            createdById: args.actorUserId,
          },
        });
        await tx.franchiseReportEvent.create({
          data: {
            reportId: row.id,
            kind: 'CREATED',
            toStatus: 'DRAFT',
            dueAt: args.dueAt,
            actorUserId: args.actorUserId,
          },
        });
        await this.audit.record(
          {
            actorUserId: args.actorUserId,
            action: 'franchise.report.created',
            entityType: 'FranchiseReport',
            entityId: row.id,
            organizationId: args.organizationId,
            data: {
              typeId: args.type.id,
              periodStart: args.periodStart,
              dueAt: args.dueAt.toISOString(),
            },
            ...(args.client ? { client: args.client } : {}),
          },
          tx,
        );
        // Новый обязательный отчёт с уже истёкшим сроком (ручное создание задним числом) включает режим сразу.
        await this.restricted.syncJournal(tx, args.organizationId, args.now, {
          reportId: row.id,
          actorUserId: args.actorUserId,
        });
        return row.id;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return null;
      throw e;
    }
  }

  /** Ручное создание отчёта головным офисом (разовый отчёт, догоняющий период). */
  async createManual(
    ctx: AccessContext,
    user: RequestUser,
    dto: ReportCreateDto,
    client: ClientInfo,
  ): Promise<FranchiseReportDetailView> {
    if (ctx.scopeFilter(P.FRANCHISE_REPORT_TYPES_MANAGE).kind !== 'all')
      throw AppException.forbidden();
    const [profile, type] = await Promise.all([
      this.prisma.franchiseProfile.findUnique({
        where: { organizationId: dto.organizationId },
        select: { responsibleAdminUserId: true },
      }),
      this.prisma.franchiseReportType.findUnique({ where: { id: dto.typeId } }),
    ]);
    if (!profile) throw AppException.notFound('Франчайзи не найден');
    if (!type) throw AppException.notFound('Тип отчёта не найден');
    if (!type.active) throw AppException.conflict('Тип отчёта в архиве');
    const now = new Date();
    let start = dto.periodStart;
    let end: string;
    let dueAt: Date;
    if (type.periodicity === 'ONE_TIME') {
      if (!dto.dueDate)
        throw AppException.validation([
          { field: 'dueDate', messages: ['Укажите срок разового отчёта'] },
        ]);
      end = start;
      dueAt = dueAtOfDate(dto.dueDate);
      if (dueAt <= now)
        throw AppException.validation([
          { field: 'dueDate', messages: ['Срок должен быть в будущем'] },
        ]);
    } else {
      const kind = type.periodicity as PeriodicKind;
      if (!isPeriodStart(kind, start))
        throw AppException.validation([
          {
            field: 'periodStart',
            messages: [kind === 'MONTHLY' ? 'Первый день месяца' : 'Первый день квартала'],
          },
        ]);
      end = periodEnd(kind, start);
      const date =
        dto.dueDate ??
        periodicDueDate(kind, start, type.dueDay ?? 5, await this.orgCalendar(dto.organizationId));
      dueAt = dueAtOfDate(date);
    }
    start = dto.periodStart;
    if (dto.responsibleUserId)
      await assertResponsibleUser(this.prisma, dto.organizationId, dto.responsibleUserId);
    const id = await this.createInstance({
      organizationId: dto.organizationId,
      type,
      periodStart: start,
      periodEnd: end,
      dueAt,
      responsibleUserId: dto.responsibleUserId ?? profile.responsibleAdminUserId,
      actorUserId: user.id,
      now,
      client,
    });
    if (!id) throw AppException.conflict('Отчёт этого типа за период уже создан');
    return this.get(ctx, id);
  }

  async setResponsible(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: ReportUpdateDto,
    client: ClientInfo,
  ) {
    const row = await this.loadForSubmit(ctx, id);
    if (row.status === 'ACCEPTED') throw AppException.conflict('Принятый отчёт изменять нельзя');
    if (dto.responsibleUserId === undefined) return this.get(ctx, id);
    if (dto.responsibleUserId)
      await assertResponsibleUser(this.prisma, row.organizationId, dto.responsibleUserId);
    await this.prisma.$transaction(async (tx) => {
      await tx.franchiseReport.update({
        where: { id },
        data: { responsibleUserId: dto.responsibleUserId ?? null, version: { increment: 1 } },
      });
      await this.event(tx, id, 'RESPONSIBLE_CHANGED', user.id, {
        data: { from: row.responsibleUserId, to: dto.responsibleUserId ?? null },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.report.responsible_changed',
          entityType: 'FranchiseReport',
          entityId: id,
          organizationId: row.organizationId,
          data: { from: row.responsibleUserId, to: dto.responsibleUserId ?? null },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  // ---- действия ---------------------------------------------------------------------------------

  private async event(
    tx: Tx,
    reportId: string,
    kind: FranchiseReportEventKind,
    actorUserId: string | null,
    extra: {
      from?: ReportRow['status'];
      to?: ReportRow['status'];
      comment?: string;
      dueAt?: Date;
      data?: Prisma.InputJsonValue;
    } = {},
  ) {
    await tx.franchiseReportEvent.create({
      data: {
        reportId,
        kind,
        actorUserId,
        fromStatus: extra.from ?? null,
        toStatus: extra.to ?? null,
        comment: extra.comment ?? null,
        dueAt: extra.dueAt ?? null,
        ...(extra.data !== undefined ? { data: extra.data } : {}),
      },
    });
  }

  /** Блокировка строки отчёта на время транзакции: сериализует отправку, правку файлов и проверку. */
  async lock(tx: Tx, id: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM franchise_reports WHERE id = ${id}::uuid FOR UPDATE`;
  }

  /** Переход статуса с проверкой исходного состояния: параллельный запрос получает 409, а не двойную обработку. */
  private async move(
    tx: Tx,
    id: string,
    from: ReportRow['status'][],
    data: Prisma.FranchiseReportUncheckedUpdateManyInput,
  ) {
    const res = await tx.franchiseReport.updateMany({
      where: { id, status: { in: from } },
      data: { ...data, version: { increment: 1 } },
    });
    if (res.count === 0)
      throw AppException.conflict(
        'Статус отчёта уже изменён. Обновите страницу и повторите действие',
      );
  }

  /** Отправка и повторная отправка после доработки: проверяет комплектность и снимает ограниченный режим вычислением. */
  async submit(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    const row = await this.loadForSubmit(ctx, id);
    const [settings, hqCal] = await Promise.all([loadSettings(this.prisma), this.hqCalendar()]);
    const now = new Date();
    const { reviewDueAt, escalationDueAt } = hqDeadlines(
      now,
      settings.hqAnswerWorkingDays,
      settings.hqEscalationWorkingDays,
      hqCal,
    );
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      const fresh = await tx.franchiseReport.findUniqueOrThrow({ where: { id } });
      if (!(OPEN_STATUSES as readonly string[]).includes(fresh.status))
        throw AppException.conflict('Отчёт уже отправлен');
      const files = await tx.franchiseReportFile.count({ where: { reportId: id } });
      if (files < fresh.minFiles)
        throw AppException.validation([
          {
            field: 'files',
            messages: [
              `Для отправки приложите не менее ${fresh.minFiles} файл(ов); сейчас ${files}`,
            ],
          },
        ]);
      const resubmit = fresh.status === 'NEEDS_REVISION';
      await this.move(tx, id, [...OPEN_STATUSES], {
        status: 'SUBMITTED',
        submittedAt: now,
        reviewDueAt,
        hqEscalationDueAt: escalationDueAt,
        reviewStartedAt: null,
        reviewerUserId: null,
      });
      await this.event(tx, id, resubmit ? 'RESUBMITTED' : 'SUBMITTED', user.id, {
        from: fresh.status,
        to: 'SUBMITTED',
        data: { reviewDueAt: reviewDueAt.toISOString() },
      });
      await this.restricted.syncJournal(tx, row.organizationId, now, {
        reportId: id,
        actorUserId: user.id,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: resubmit ? 'franchise.report.resubmitted' : 'franchise.report.submitted',
          entityType: 'FranchiseReport',
          entityId: id,
          organizationId: row.organizationId,
          data: { filesCount: files, reviewDueAt: reviewDueAt.toISOString() },
          client,
        },
        tx,
      );
      const recipients = await hqRecipients(tx, { reviewerUserId: null }, settings);
      await this.notifications.notifyUsers(
        recipients,
        {
          organizationId: row.organizationId,
          kind: 'franchise_report_submitted',
          title: 'Отчёт франчайзи отправлен',
          body: `«${row.type.name}» за период ${isoDate(row.periodStart)} — ${row.organization.name}. Ответить до ${reviewDueAt.toISOString().slice(0, 10)}.`,
          entityType: 'FranchiseReport',
          entityId: id,
          link: '/franchise/reports',
          dedupeKey: `fr-submitted:${id}:${now.getTime()}`,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  async startReview(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    const row = await this.loadForReview(ctx, id);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      await this.move(tx, id, ['SUBMITTED'], {
        status: 'IN_REVIEW',
        reviewStartedAt: now,
        reviewerUserId: user.id,
      });
      await this.event(tx, id, 'REVIEW_STARTED', user.id, { from: 'SUBMITTED', to: 'IN_REVIEW' });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.report.review_started',
          entityType: 'FranchiseReport',
          entityId: id,
          organizationId: row.organizationId,
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  /** Возврат на доработку: комментарий обязателен; новый срок — N рабочих дней по календарю организации франчайзи. */
  async returnForRevision(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: CommentDto,
    client: ClientInfo,
  ) {
    const row = await this.loadForReview(ctx, id);
    const settings = await loadSettings(this.prisma);
    const now = new Date();
    const dueAt = revisionDueAt(
      now,
      settings.revisionWorkingDays,
      await this.orgCalendar(row.organizationId),
    );
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      const fresh = await tx.franchiseReport.findUniqueOrThrow({ where: { id } });
      await this.move(tx, id, ['SUBMITTED', 'IN_REVIEW'], {
        status: 'NEEDS_REVISION',
        returnedAt: now,
        dueAt,
        deadlineSetAt: now,
      });
      await this.event(tx, id, 'RETURNED', user.id, {
        from: fresh.status,
        to: 'NEEDS_REVISION',
        comment: dto.comment,
        dueAt,
      });
      await this.restricted.syncJournal(tx, row.organizationId, now, {
        reportId: id,
        actorUserId: user.id,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.report.returned',
          entityType: 'FranchiseReport',
          entityId: id,
          organizationId: row.organizationId,
          data: { dueAt: dueAt.toISOString() },
          client,
        },
        tx,
      );
      const recipients = await franchiseRecipients(tx, row);
      await this.notifications.notifyUsers(
        recipients,
        {
          organizationId: row.organizationId,
          kind: 'franchise_report_returned',
          title: 'Отчёт возвращён на доработку',
          body: `«${row.type.name}» за период ${isoDate(row.periodStart)}: ${dto.comment}. Новый срок — ${dueAt.toISOString().slice(0, 10)}.`,
          entityType: 'FranchiseReport',
          entityId: id,
          link: '/franchise/reports',
          dedupeKey: `fr-returned:${id}:${now.getTime()}`,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  /** Принятие — только ГО; только после начала проверки. Автопринятия нет ни при каких сроках. */
  async accept(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    comment: string | undefined,
    client: ClientInfo,
  ) {
    const row = await this.loadForReview(ctx, id);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      await this.move(tx, id, ['IN_REVIEW'], {
        status: 'ACCEPTED',
        acceptedAt: now,
      });
      await this.event(tx, id, 'ACCEPTED', user.id, {
        from: 'IN_REVIEW',
        to: 'ACCEPTED',
        ...(comment ? { comment } : {}),
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.report.accepted',
          entityType: 'FranchiseReport',
          entityId: id,
          organizationId: row.organizationId,
          client,
        },
        tx,
      );
      const recipients = await franchiseRecipients(tx, row);
      await this.notifications.notifyUsers(
        recipients,
        {
          organizationId: row.organizationId,
          kind: 'franchise_report_accepted',
          title: 'Отчёт принят',
          body: `«${row.type.name}» за период ${isoDate(row.periodStart)} принят головным офисом.`,
          entityType: 'FranchiseReport',
          entityId: id,
          link: '/franchise/reports',
          dedupeKey: `fr-accepted:${id}`,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  /** Комментарий: франчайзи-сторона (право сдачи в организации) или ГО (проверка в «Сети»). */
  async comment(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: CommentDto,
    client: ClientInfo,
  ) {
    const row = await this.loadForRead(ctx, id);
    const canSubmit = ctx.canAccess(P.FRANCHISE_REPORTS_SUBMIT, {
      organizationId: row.organizationId,
    });
    if (!canSubmit && !this.isReviewer(ctx)) throw AppException.forbidden();
    await this.prisma.$transaction(async (tx) => {
      await this.event(tx, id, 'COMMENT', user.id, { comment: dto.comment });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.report.commented',
          entityType: 'FranchiseReport',
          entityId: id,
          organizationId: row.organizationId,
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }
}
