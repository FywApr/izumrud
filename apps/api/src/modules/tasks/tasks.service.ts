import { recalcScopeWhere } from '../finance/recalc-scope.js';
import { myChildWhere, myCoachIds, myServiceWhere } from './accounting-scope.js';
import { createHash, randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  ACCOUNTING_REQUEST_TYPE_LABELS,
  OPEN_TASK_STATUSES,
  PERMISSIONS,
  REQUEST_FIELD_ATTACHMENT,
  REQUEST_FIELD_LABELS,
  REQUEST_TYPE_FIELDS,
  SLA_RUNNING_STATUSES,
  TASK_KIND_LABELS,
  TASK_TRANSITIONS,
  TASK_ACTIONS,
  MEDICAL_DOCUMENT_TYPES,
  taskEventLabel,
  type AccountingSummary,
  type SuggestedAssignee,
  type TaskAttachmentKind,
  type TaskOperationHint,
  type AccountingRequestType,
  type Paginated,
  type RequestField,
  type TaskAction,
  type TaskDetail,
  type TaskListItem,
  type TaskStats,
  type TaskStatus,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { AuditService } from '../audit/audit.service.js';
import { syncFindingWithTask } from '../checklists/finding-task-sync.js';
import { ChildDocumentsService } from '../children-parents/documents/child-documents.service.js';
import { ChildrenAccessPolicy } from '../children-parents/shared/access.policy.js';
import {
  assertUpload,
  sanitizeFileName,
  type UploadedFileLike,
} from '../children-parents/shared/file-validation.js';
import { dateOnly, fullName, parseDateOnly } from '../children-parents/shared/normalize.js';
import { isRealDate } from '../children-parents/shared/validation.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ImageProcessingService } from '../storage/image-processing.service.js';
import { StorageService } from '../storage/storage.service.js';
import {
  DAY_MS,
  addBusinessDays,
  addBusinessMs,
  businessMsBetween,
  defaultWorkingDay,
} from './business-calendar.js';
import { FinancialOperationsPort } from './financial-operations.port.js';
import type {
  AccountingAssignmentDto,
  AttachDto,
  CalendarDayDto,
  CreateTaskDto,
  TaskSettingsDto,
  TasksQueryDto,
  UpdateDraftDto,
} from './tasks.dto.js';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;

/** Зона задачи: филиала → его зона; задача уровня организации (этап запуска, ТЗ 2.5.17) — зона по умолчанию. */
const ORGANIZATION_TASK_TIME_ZONE = 'Asia/Almaty';
function taskTimeZone(task: { branch: { timeZone: string } | null }): string {
  return task.branch?.timeZone ?? ORGANIZATION_TASK_TIME_ZONE;
}

const person = { select: { id: true, fullName: true } } as const;
const childRef = {
  select: { id: true, lastName: true, firstName: true, middleName: true },
} as const;

const LIST_INCLUDE = {
  child: childRef,
  branch: { select: { id: true, name: true, timeZone: true } },
  author: person,
  assignee: person,
} satisfies Prisma.TaskInclude;

const DETAIL_INCLUDE = {
  ...LIST_INCLUDE,
  service: { select: { id: true, tariff: { select: { name: true } }, startDate: true } },
  events: { orderBy: { createdAt: 'asc' }, include: { actor: person } },
  attachments: {
    orderBy: { createdAt: 'asc' },
    include: {
      addedBy: person,
      file: { select: { originalName: true, contentType: true } },
      childDocument: {
        select: { documentType: true, file: { select: { originalName: true, contentType: true } } },
      },
      generatedDocument: { select: { type: true, template: { select: { name: true } } } },
    },
  },
} satisfies Prisma.TaskInclude;

type ListRow = Prisma.TaskGetPayload<{ include: typeof LIST_INCLUDE }>;
type DetailRow = Prisma.TaskGetPayload<{ include: typeof DETAIL_INCLUDE }>;

const DEFAULT_SETTINGS = {
  dueBusinessDays: 2,
  needsInfoReminderBusinessDays: 2,
  headEscalationBusinessDays: 1,
  supervisorUserId: null as string | null,
  accountingHeadUserId: null as string | null,
  voucherAccountantUserId: null as string | null,
  trialOffsetWindowDays: 1,
  trialColdAfterDays: 10,
};

/** Системные задачи модуля «Группы и залы»: создаются и закрываются фоновыми проверками. */
const SYSTEM_TASK_KINDS: readonly string[] = [
  'ATTENDANCE_MISSING',
  'TRIAL_FEEDBACK',
  'PAYMENT_PROMISE',
];

/** Действия, требующие проведённой финансовой операции для запросов в отдел учёта. */
const FINAL_ACTIONS: readonly TaskAction[] = ['approve', 'complete'];

/**
 * Общий механизм задач (ТЗ 2.1.29). Запрос в отдел учёта — задача с фиксированным типом,
 * доп. полями и настраиваемой обязательностью; докладная (ТЗ 2.1.30) — задача адресату.
 * Сроки — в рабочих днях календаря организации, пауза при «Нужны данные», эскалация — фоновой
 * проверкой (идемпотентно). Выполнение финансового запроса — только со ссылкой на операцию
 * модуля «Финансы»; до его подключения выполнение недоступно.
 */
@Injectable()
export class TasksService {
  private readonly logger = new Logger(TasksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly access: AccessControlService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly documents: ChildDocumentsService,
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
    private readonly finance: FinancialOperationsPort,
  ) {}

  // ---------------------------------------------------------------------------
  // Настройки, календарь
  // ---------------------------------------------------------------------------
  async settings(organizationId: string, db: Db = this.prisma) {
    const row = await db.organizationTaskSettings.findUnique({ where: { organizationId } });
    return row
      ? {
          dueBusinessDays: row.dueBusinessDays,
          needsInfoReminderBusinessDays: row.needsInfoReminderBusinessDays,
          headEscalationBusinessDays: row.headEscalationBusinessDays,
          supervisorUserId: row.supervisorUserId,
          accountingHeadUserId: row.accountingHeadUserId,
          voucherAccountantUserId: row.voucherAccountantUserId,
          trialOffsetWindowDays: row.trialOffsetWindowDays,
          trialColdAfterDays: row.trialColdAfterDays,
        }
      : { ...DEFAULT_SETTINGS };
  }

  async calendar(organizationId: string, db: Db = this.prisma) {
    const rows = await db.workCalendarDay.findMany({ where: { organizationId } });
    return defaultWorkingDay(new Map(rows.map((r) => [dateOnly(r.date), r.isWorkingDay])));
  }

  async requiredFields(type: AccountingRequestType, db: Db = this.prisma): Promise<RequestField[]> {
    const row = await db.accountingRequestTypeConfig.findUnique({ where: { requestType: type } });
    const allowed = REQUEST_TYPE_FIELDS[type];
    return ((row?.requiredFields ?? []) as RequestField[]).filter((f) => allowed.includes(f));
  }

  async typeConfigs() {
    const rows = await this.prisma.accountingRequestTypeConfig.findMany();
    const map = new Map(rows.map((r) => [r.requestType, r.requiredFields as RequestField[]]));
    return (Object.keys(REQUEST_TYPE_FIELDS) as AccountingRequestType[]).map((type) => ({
      requestType: type,
      label: ACCOUNTING_REQUEST_TYPE_LABELS[type],
      fields: REQUEST_TYPE_FIELDS[type].map((f) => ({ field: f, label: REQUEST_FIELD_LABELS[f] })),
      requiredFields: map.get(type) ?? [],
    }));
  }

  /** Обязательность доп. полей типа — уровень сети (один справочник типов). */
  async updateTypeConfig(
    ctx: AccessContext,
    user: RequestUser,
    type: AccountingRequestType,
    requiredFields: RequestField[],
    client: ClientInfo,
  ) {
    if (!ctx.canAccess(PERMISSIONS.TASKS_CONFIGURE, {}))
      throw AppException.forbidden('Типы запросов настраиваются на уровне сети');
    const allowed = REQUEST_TYPE_FIELDS[type];
    const invalid = requiredFields.filter((f) => !allowed.includes(f));
    if (invalid.length)
      throw AppException.badRequest(`Поля не предусмотрены для типа: ${invalid.join(', ')}`);
    await this.prisma.$transaction(async (tx) => {
      await tx.accountingRequestTypeConfig.upsert({
        where: { requestType: type },
        create: { requestType: type, requiredFields, updatedById: user.id },
        update: { requiredFields, updatedById: user.id },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'task_type_config.updated',
          entityType: 'AccountingRequestType',
          entityId: null,
          data: { requestType: type, requiredFields },
          client,
        },
        tx,
      );
    });
    return this.typeConfigs();
  }

  async updateSettings(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    dto: TaskSettingsDto,
    client: ClientInfo,
  ) {
    if (!ctx.canAccess(PERMISSIONS.TASKS_CONFIGURE, { organizationId }))
      throw AppException.forbidden();
    for (const id of [dto.supervisorUserId, dto.accountingHeadUserId].filter(Boolean) as string[]) {
      const exists = await this.prisma.user.count({ where: { id, status: 'ACTIVE' } });
      if (!exists) throw AppException.badRequest('Сотрудник не найден или заблокирован');
    }
    if (dto.voucherAccountantUserId)
      await this.assertAccountant(dto.voucherAccountantUserId, organizationId);
    const data = {
      ...(dto.voucherAccountantUserId !== undefined
        ? { voucherAccountantUserId: dto.voucherAccountantUserId }
        : {}),
      // Замечания 30.11, 1.5 (Q-CF-07): окно зачёта пробного и автоперевод в «Холодную базу».
      ...(dto.trialOffsetWindowDays !== undefined
        ? { trialOffsetWindowDays: dto.trialOffsetWindowDays }
        : {}),
      ...(dto.trialColdAfterDays !== undefined
        ? { trialColdAfterDays: dto.trialColdAfterDays }
        : {}),
      dueBusinessDays: dto.dueBusinessDays,
      needsInfoReminderBusinessDays: dto.needsInfoReminderBusinessDays,
      headEscalationBusinessDays: dto.headEscalationBusinessDays,
      supervisorUserId: dto.supervisorUserId ?? null,
      accountingHeadUserId: dto.accountingHeadUserId ?? null,
    };
    await this.prisma.$transaction(async (tx) => {
      await tx.organizationTaskSettings.upsert({
        where: { organizationId },
        create: { organizationId, ...data },
        update: data,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'task_settings.updated',
          entityType: 'Organization',
          entityId: organizationId,
          organizationId,
          data,
          client,
        },
        tx,
      );
    });
    return this.settings(organizationId);
  }

  /** C4: календарь организации читает пользователь с tasks.read в области этой организации (или её филиала). */
  async readCalendarDays(ctx: AccessContext, organizationId: string) {
    const f = ctx.scopeFilter(PERMISSIONS.TASKS_READ);
    if (f.kind === 'none') throw AppException.forbidden();
    const branchIds = f.kind === 'scoped' ? f.branchIds : [];
    if (!ctx.canAccessAny(PERMISSIONS.TASKS_READ, organizationId, branchIds))
      throw AppException.notFound('Организация не найдена');
    return this.calendarDays(organizationId);
  }

  async calendarDays(organizationId: string) {
    const rows = await this.prisma.workCalendarDay.findMany({
      where: { organizationId },
      orderBy: { date: 'asc' },
    });
    return rows.map((r) => ({
      date: dateOnly(r.date),
      isWorkingDay: r.isWorkingDay,
      note: r.note,
    }));
  }

  async setCalendarDay(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    dto: CalendarDayDto,
    client: ClientInfo,
  ) {
    if (!ctx.canAccess(PERMISSIONS.TASKS_CONFIGURE, { organizationId }))
      throw AppException.forbidden();
    // ADR-063 / ТЗ 2.5.18: рабочий календарь франчайзи определяет сроки сдачи отчётов в головной офис —
    // менять его может только область «Сеть», а не сама организация-франчайзи.
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { type: true },
    });
    if (org?.type === 'FRANCHISE' && ctx.scopeFilter(PERMISSIONS.TASKS_CONFIGURE).kind !== 'all')
      throw AppException.forbidden();
    if (!isRealDate(dto.date)) throw AppException.badRequest('Некорректная дата');
    await this.prisma.$transaction(async (tx) => {
      await tx.workCalendarDay.upsert({
        where: { organizationId_date: { organizationId, date: parseDateOnly(dto.date) } },
        create: {
          organizationId,
          date: parseDateOnly(dto.date),
          isWorkingDay: dto.isWorkingDay,
          note: dto.note ?? null,
        },
        update: { isWorkingDay: dto.isWorkingDay, note: dto.note ?? null },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'work_calendar.updated',
          entityType: 'Organization',
          entityId: organizationId,
          organizationId,
          data: { ...dto },
          client,
        },
        tx,
      );
    });
    return this.calendarDays(organizationId);
  }

  // ---------------------------------------------------------------------------
  // Доступ
  // ---------------------------------------------------------------------------
  private scopeOf(t: { organizationId: string; branchId: string | null }) {
    return { organizationId: t.organizationId, branchId: t.branchId };
  }

  private visible(
    ctx: AccessContext,
    t: {
      organizationId: string;
      branchId: string | null;
      authorId: string | null;
      assigneeId: string | null;
    },
  ) {
    return (
      ctx.canAccess(PERMISSIONS.TASKS_READ, this.scopeOf(t)) ||
      t.authorId === ctx.userId ||
      t.assigneeId === ctx.userId
    );
  }

  /** Обработчик: ответственный по задаче либо сотрудник с tasks.process в филиале. */
  private isProcessor(
    ctx: AccessContext,
    t: { organizationId: string; branchId: string | null; assigneeId: string | null },
  ) {
    return t.assigneeId === ctx.userId || ctx.canAccess(PERMISSIONS.TASKS_PROCESS, this.scopeOf(t));
  }

  private isApprover(ctx: AccessContext, t: { organizationId: string; branchId: string | null }) {
    return ctx.canAccess(PERMISSIONS.TASKS_APPROVE, this.scopeOf(t));
  }

  private canAct(ctx: AccessContext, task: ListRow, action: TaskAction): boolean {
    const rule = TASK_TRANSITIONS[action];
    if (!rule.from.includes(task.status)) return false;
    const author = task.authorId === ctx.userId;
    switch (rule.actor) {
      case 'author':
        return author;
      case 'processor':
        return this.isProcessor(ctx, task);
      case 'approver':
        return this.isApprover(ctx, task);
      case 'processor_or_approver':
        return this.isProcessor(ctx, task) || this.isApprover(ctx, task);
    }
  }

  private async loadVisible(ctx: AccessContext, id: string) {
    const task = await this.prisma.task.findUnique({ where: { id }, include: LIST_INCLUDE });
    if (!task || !this.visible(ctx, task)) throw AppException.notFound('Задача не найдена');
    return task;
  }

  /** Кандидаты в ответственные: сотрудники с доступом к задачам филиала. */
  async assignees(
    ctx: AccessContext,
    branchId: string,
    kind: 'GENERAL' | 'ACCOUNTING_REQUEST' | 'MEMO',
  ) {
    const branch = await this.policy.resolveBranch(ctx, branchId, PERMISSIONS.TASKS_CREATE);
    const permission =
      kind === 'ACCOUNTING_REQUEST' ? PERMISSIONS.TASKS_PROCESS : PERMISSIONS.TASKS_READ;
    const now = new Date();
    return this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        assignments: {
          some: {
            validFrom: { lte: now },
            OR: [{ validTo: null }, { validTo: { gt: now } }],
            role: { permissions: { some: { permission: { code: permission } } } },
            AND: [
              {
                OR: [
                  { scopeType: 'NETWORK' },
                  { scopeType: 'ORGANIZATION', organizationId: branch.organizationId },
                  { scopeType: 'BRANCH', branchId: branch.id },
                ],
              },
            ],
          },
        },
      },
      orderBy: { fullName: 'asc' },
      select: { id: true, fullName: true },
    });
  }

  private async assertAssignee(
    userId: string,
    scope: { organizationId: string; branchId: string | null },
    kind: string,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { status: true },
    });
    if (!user || user.status !== 'ACTIVE')
      throw AppException.badRequest('Ответственный не найден или заблокирован');
    const ctx = await this.access.loadContext(userId);
    const permission =
      kind === 'ACCOUNTING_REQUEST' ? PERMISSIONS.TASKS_PROCESS : PERMISSIONS.TASKS_READ;
    if (!ctx.canAccess(permission, scope))
      throw AppException.badRequest(
        kind === 'ACCOUNTING_REQUEST'
          ? 'Ответственный должен обрабатывать запросы этого филиала'
          : 'Ответственный не работает с задачами этого филиала',
      );
  }

  // ---------------------------------------------------------------------------
  // Представления
  // ---------------------------------------------------------------------------
  private toListItem(row: ListRow, now = new Date()): TaskListItem {
    const running = SLA_RUNNING_STATUSES.includes(row.status);
    return {
      id: row.id,
      number: row.number,
      kind: row.kind,
      requestType: row.requestType,
      title: row.title,
      status: row.status,
      child: row.child ? { id: row.child.id, fullName: fullName(row.child) } : null,
      branch: row.branch ? { id: row.branch.id, name: row.branch.name } : null,
      author: row.author,
      assignee: row.assignee,
      dueAt: row.dueAt?.toISOString() ?? null,
      isOverdue: running && row.dueAt !== null && row.dueAt < now,
      isPaused: row.status === 'NEEDS_INFO',
      financialOperationRef: row.financialOperationRef,
      updatedAt: row.updatedAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    };
  }

  private async toDetail(ctx: AccessContext, row: DetailRow): Promise<TaskDetail> {
    const requiredFields = row.requestType ? await this.requiredFields(row.requestType) : [];
    const scope = row.childId
      ? {
          id: row.childId,
          organizationId: row.organizationId,
          branchIds: row.branchId ? [row.branchId] : [],
        }
      : null;
    const financial = row.kind === 'ACCOUNTING_REQUEST';
    const actions = TASK_ACTIONS.filter((a) => this.canAct(ctx, row, a)).filter(
      // Без проведённой операции модуль не предлагает «выполнить» финансовый запрос.
      (a) => !(financial && FINAL_ACTIONS.includes(a) && !this.finance.connected),
    );
    const participant =
      row.authorId === ctx.userId || this.isProcessor(ctx, row) || this.isApprover(ctx, row);
    return {
      ...this.toListItem(row),
      organizationId: row.organizationId,
      basis: row.basis,
      description: row.description,
      service: row.service
        ? {
            id: row.service.id,
            title: `${row.service.tariff.name} с ${dateOnly(row.service.startDate)}`,
          }
        : null,
      periodFrom: row.periodFrom ? dateOnly(row.periodFrom) : null,
      periodTo: row.periodTo ? dateOnly(row.periodTo) : null,
      amount: row.amount?.toFixed(2) ?? null,
      paymentRef: row.paymentRef,
      debtRef: row.debtRef,
      submittedAt: row.submittedAt?.toISOString() ?? null,
      pausedAt: row.pausedAt?.toISOString() ?? null,
      closedAt: row.closedAt?.toISOString() ?? null,
      requiredFields,
      attachments: row.attachments.map((a) => {
        const medical =
          a.childDocument &&
          ['MEDICAL_CERTIFICATE', 'SICK_NOTE', 'MEDICAL_OTHER'].includes(
            a.childDocument.documentType,
          );
        const restricted =
          Boolean(medical) &&
          !(scope && this.policy.canAccessChild(ctx, PERMISSIONS.DOCUMENTS_MEDICAL_READ, scope));
        const name =
          a.file?.originalName ??
          a.childDocument?.file.originalName ??
          a.generatedDocument?.template.name ??
          'Файл';
        return {
          id: a.id,
          kind: a.kind,
          source: a.fileId ? 'FILE' : a.childDocumentId ? 'CHILD_DOCUMENT' : 'GENERATED_DOCUMENT',
          childDocumentId: a.childDocumentId,
          generatedDocumentId: a.generatedDocumentId,
          fileName: restricted ? 'Медицинский документ (нет доступа)' : name,
          contentType:
            a.file?.contentType ?? a.childDocument?.file.contentType ?? 'application/pdf',
          restricted,
          addedBy: a.addedBy,
          createdAt: a.createdAt.toISOString(),
        };
      }),
      events: row.events.map((e) => ({
        id: e.id,
        action: e.action,
        label: taskEventLabel(e.action, e.toStatus),
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        comment: e.comment,
        actor: e.actor,
        createdAt: e.createdAt.toISOString(),
      })),
      actions,
      financeDependency: {
        required: financial,
        connected: this.finance.connected,
        message:
          financial && !this.finance.connected
            ? 'Выполнение запроса требует ссылки на проведённую операцию модуля «Финансы» (ещё не подключён)'
            : null,
      },
      canComment: participant && !['DONE', 'REJECTED', 'CANCELLED'].includes(row.status),
      canAttach: participant && !['DONE', 'REJECTED', 'CANCELLED'].includes(row.status),
      operationHint: this.operationHint(ctx, row),
    };
  }

  /**
   * «Выполнить из запроса»: какое действие модуля «Финансы» применимо и чем предзаполнить окно.
   * Деньги модуль задач не проводит — операцию проводит «Финансы» (с taskId) и закрывает задачу.
   */
  private operationHint(ctx: AccessContext, row: DetailRow): TaskOperationHint | null {
    if (row.kind !== 'ACCOUNTING_REQUEST' || !row.requestType || !row.childId) return null;
    const map: Record<
      AccountingRequestType,
      Pick<TaskOperationHint, 'operation' | 'label' | 'adjustmentKind'>
    > = {
      SICK_RECALC: {
        operation: 'RECALCULATION',
        label: 'Провести перерасчёт по болезни',
        adjustmentKind: 'RECALC_SICK',
      },
      VACATION_RECALC: {
        operation: 'RECALCULATION',
        label: 'Провести перерасчёт по отпуску',
        adjustmentKind: 'RECALC_VACATION',
      },
      INDIVIDUAL_RECALC: {
        operation: 'RECALCULATION',
        label: 'Провести индивидуальный перерасчёт',
        adjustmentKind: 'RECALC_INDIVIDUAL',
      },
      PAYMENT_CHECK: {
        operation: 'PAYMENT',
        label: 'Провести или распределить оплату',
        adjustmentKind: null,
      },
      REFUND: { operation: 'REFUND', label: 'Оформить возврат', adjustmentKind: null },
      DEBT_WRITE_OFF: {
        operation: 'DEBT_WRITE_OFF',
        label: 'Списать долг',
        adjustmentKind: 'WRITE_OFF',
      },
      CHARGE_CORRECTION: {
        operation: 'CHARGE_CORRECTION',
        label: 'Исправить начисление',
        adjustmentKind: 'CORRECTION',
      },
    };
    return {
      ...map[row.requestType],
      taskId: row.id,
      childId: row.childId,
      serviceId: row.serviceId,
      periodFrom: row.periodFrom ? dateOnly(row.periodFrom) : null,
      periodTo: row.periodTo ? dateOnly(row.periodTo) : null,
      amount: row.amount?.toFixed(2) ?? null,
      paymentRef: row.paymentRef,
      debtRef: row.debtRef,
      available:
        ['IN_PROGRESS', 'ON_APPROVAL'].includes(row.status) &&
        this.finance.connected &&
        (this.isProcessor(ctx, row) || this.isApprover(ctx, row)),
    };
  }

  async get(ctx: AccessContext, id: string): Promise<TaskDetail> {
    await this.loadVisible(ctx, id);
    const row = await this.prisma.task.findUniqueOrThrow({
      where: { id },
      include: DETAIL_INCLUDE,
    });
    return this.toDetail(ctx, row);
  }

  private scopeWhere(ctx: AccessContext): Prisma.TaskWhereInput {
    const scope = ctx.scopeFilter(PERMISSIONS.TASKS_READ);
    const own: Prisma.TaskWhereInput[] = [{ authorId: ctx.userId }, { assigneeId: ctx.userId }];
    if (scope.kind === 'all') return {};
    if (scope.kind === 'none') return { OR: own };
    return {
      OR: [
        ...own,
        { organizationId: { in: scope.organizationIds } },
        { branchId: { in: scope.branchIds } },
      ],
    };
  }

  async list(ctx: AccessContext, query: TasksQueryDto): Promise<Paginated<TaskListItem>> {
    if (query.childId) await this.policy.assertChild(ctx, query.childId);
    const now = new Date();
    const where: Prisma.TaskWhereInput = {
      AND: [
        this.scopeWhere(ctx),
        query.childId ? { childId: query.childId } : {},
        query.branchId ? { branchId: query.branchId } : {},
        query.kind ? { kind: query.kind } : {},
        query.requestType ? { requestType: query.requestType } : {},
        query.status ? { status: query.status } : {},
        query.assigneeId ? { assigneeId: query.assigneeId } : {},
        query.mine ? { OR: [{ authorId: ctx.userId }, { assigneeId: ctx.userId }] } : {},
        query.myGroups ? { child: myChildWhere(await myCoachIds(this.prisma, ctx.userId)) } : {},
        query.overdue ? { status: { in: [...SLA_RUNNING_STATUSES] }, dueAt: { lt: now } } : {},
        // Черновики видит только автор.
        { OR: [{ status: { not: 'DRAFT' } }, { authorId: ctx.userId }] },
      ],
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.task.count({ where }),
      this.prisma.task.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: LIST_INCLUDE,
      }),
    ]);
    return {
      items: rows.map((r) => this.toListItem(r, now)),
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
    };
  }

  /** Агрегаты для будущего дашборда руководителя (ТЗ 2.1.29). */
  async stats(ctx: AccessContext, branchId?: string): Promise<TaskStats> {
    const base: Prisma.TaskWhereInput = {
      AND: [this.scopeWhere(ctx), branchId ? { branchId } : {}, { status: { not: 'DRAFT' } }],
    };
    const now = new Date();
    const [total, active, overdue, onApproval, done] = await this.prisma.$transaction([
      this.prisma.task.count({ where: base }),
      this.prisma.task.count({
        where: { AND: [base, { status: { in: [...OPEN_TASK_STATUSES] } }] },
      }),
      this.prisma.task.count({
        where: { AND: [base, { status: { in: [...SLA_RUNNING_STATUSES] }, dueAt: { lt: now } }] },
      }),
      this.prisma.task.count({ where: { AND: [base, { status: 'ON_APPROVAL' }] } }),
      this.prisma.task.count({ where: { AND: [base, { status: 'DONE' }] } }),
    ]);
    return { total, active, overdue, onApproval, done };
  }

  /**
   * Счётчики сотрудника учёта (У1): мои задачи, перерасчёты «на согласовании», переводы за 30 дней,
   * ваучерные дети. «Мои» — по закреплениям тренеров (ADR-089); область прав применяется всегда.
   */
  async accountingSummary(ctx: AccessContext): Promise<AccountingSummary> {
    const now = new Date();
    const coachIds = await myCoachIds(this.prisma, ctx.userId, now);
    const assignedCoaches = coachIds.length
      ? await this.prisma.coach.findMany({
          where: { id: { in: coachIds } },
          select: { id: true, fullName: true },
          orderBy: { fullName: 'asc' },
        })
      : [];
    const mineTasks: Prisma.TaskWhereInput = {
      AND: [this.scopeWhere(ctx), { assigneeId: ctx.userId }, { status: { not: 'DRAFT' } }],
    };
    const [open, overdue] = await this.prisma.$transaction([
      this.prisma.task.count({
        where: { AND: [mineTasks, { status: { in: [...OPEN_TASK_STATUSES] } }] },
      }),
      this.prisma.task.count({
        where: {
          AND: [mineTasks, { status: { in: [...SLA_RUNNING_STATUSES] }, dueAt: { lt: now } }],
        },
      }),
    ]);
    const mine = myServiceWhere(coachIds);

    let recalculations: AccountingSummary['recalculations'] = null;
    const recalcScope = recalcScopeWhere(ctx);
    if (recalcScope) {
      recalculations = {
        pending: await this.prisma.recalculationRequest.count({
          where: { status: 'PENDING', service: mine, ...recalcScope },
        }),
      };
    }

    let transfers: AccountingSummary['transfers'] = null;
    let voucherChildren: number | null = null;
    const servicesScope = ctx.scopeFilter(PERMISSIONS.SERVICES_READ);
    const childScope = this.policy.childScopeWhere(ctx, PERMISSIONS.CHILDREN_READ);
    if (servicesScope.kind !== 'none' && childScope) {
      const serviceScope: Prisma.ChildServiceWhereInput[] = [{ child: childScope }];
      if (servicesScope.kind === 'scoped')
        serviceScope.push({
          OR: [
            ...(servicesScope.organizationIds.length
              ? [{ organizationId: { in: servicesScope.organizationIds } }]
              : []),
            ...(servicesScope.branchIds.length
              ? [{ branchId: { in: servicesScope.branchIds } }]
              : []),
          ],
        });
      const since = new Date(now.getTime() - 30 * 86_400_000);
      transfers = {
        last30Days: await this.prisma.serviceTransfer.count({
          where: {
            // Оформлены (createdAt) за последние 30 дней — в т.ч. переводы с датой в будущем.
            createdAt: { gte: since },
            OR: [
              { fromCoachId: { in: coachIds } },
              { toCoachId: { in: coachIds } },
              { service: mine },
            ],
            service: { AND: serviceScope },
          },
        }),
      };
      // Ответственный по ваучерам организации видит всех ваучерных детей своей области.
      const voucherOrgs = (
        await this.prisma.organizationTaskSettings.findMany({
          where: { voucherAccountantUserId: ctx.userId },
          select: { organizationId: true },
        })
      ).map((r) => r.organizationId);
      const voucherRows = await this.prisma.childService.findMany({
        where: {
          AND: [
            ...serviceScope,
            { status: 'ACTIVE', paymentType: { not: 'REGULAR' } },
            {
              OR: [mine, ...(voucherOrgs.length ? [{ organizationId: { in: voucherOrgs } }] : [])],
            },
          ],
        },
        select: { childId: true },
        distinct: ['childId'],
      });
      voucherChildren = voucherRows.length;
    }
    return {
      assignedCoaches,
      hasAssignments: assignedCoaches.length > 0,
      tasks: { open, overdue },
      recalculations,
      transfers,
      voucherChildren,
    };
  }

  // ---------------------------------------------------------------------------
  // Создание и черновик
  // ---------------------------------------------------------------------------
  private validateFields(
    dto: CreateTaskDto | UpdateDraftDto,
    kind: string,
    type: AccountingRequestType | null,
  ) {
    const provided: RequestField[] = [];
    if (dto.serviceId) provided.push('service');
    if (dto.periodFrom || dto.periodTo) provided.push('period');
    if (dto.amount) provided.push('amount');
    if (dto.paymentRef) provided.push('paymentRef');
    if (dto.debtRef) provided.push('debtRef');
    const allowed: readonly RequestField[] =
      kind === 'ACCOUNTING_REQUEST' && type ? REQUEST_TYPE_FIELDS[type] : [];
    const extra = provided.filter((f) => !allowed.includes(f));
    if (extra.length)
      throw AppException.badRequest(
        `Поля не предусмотрены для этого типа: ${extra.map((f) => REQUEST_FIELD_LABELS[f]).join(', ')}`,
      );
    if (
      (dto.periodFrom && !isRealDate(dto.periodFrom)) ||
      (dto.periodTo && !isRealDate(dto.periodTo))
    )
      throw AppException.badRequest('Некорректная дата периода');
    if (dto.periodFrom && dto.periodTo && dto.periodTo < dto.periodFrom)
      throw AppException.badRequest('Окончание периода раньше начала');
    if ((dto.periodFrom && !dto.periodTo) || (!dto.periodFrom && dto.periodTo))
      throw AppException.badRequest('Укажите начало и окончание периода');
  }

  /** Файлы формы создания: ключ — вид вложения (поле multipart). */
  static readonly FILE_FIELDS: Record<string, TaskAttachmentKind> = {
    supportingDocument: 'SUPPORTING_DOCUMENT',
    receipt: 'RECEIPT',
    application: 'APPLICATION',
    decision: 'DECISION',
    other: 'OTHER',
  };

  /**
   * Создание задачи/запроса. Вложения (файлы, существующая справка ребёнка, новая справка с
   * сохранением в медицинские документы) создаются в той же транзакции; при `submit` обязательные
   * для типа документы проверяются до фиксации — без них запрос не создаётся вовсе.
   */
  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: CreateTaskDto,
    client: ClientInfo,
    files: Partial<Record<TaskAttachmentKind, UploadedFileLike[]>> = {},
  ): Promise<TaskDetail> {
    const branch = await this.policy.resolveBranch(ctx, dto.branchId, PERMISSIONS.TASKS_CREATE);
    if (dto.kind === 'ACCOUNTING_REQUEST' && !dto.requestType)
      throw AppException.badRequest('Укажите тип запроса');
    if (dto.kind !== 'ACCOUNTING_REQUEST' && dto.requestType)
      throw AppException.badRequest('Тип запроса указывается только для запроса в отдел учёта');
    if (dto.kind === 'ACCOUNTING_REQUEST' && !dto.childId)
      throw AppException.badRequest('Запрос в отдел учёта связан с ребёнком');
    const hasFiles = Object.values(files).some((list) => list?.length);
    if ((hasFiles || dto.supportingChildDocumentId) && dto.kind !== 'ACCOUNTING_REQUEST')
      throw AppException.badRequest('Вложения при создании доступны для запроса в отдел учёта');
    let childName: string | null = null;
    let childScope: Awaited<ReturnType<ChildrenAccessPolicy['assertChild']>> | null = null;
    if (dto.childId) {
      childScope = await this.policy.assertChild(ctx, dto.childId);
      if (!childScope.branchIds.includes(branch.id))
        throw AppException.badRequest('Ребёнок не прикреплён к выбранному филиалу');
      const child = await this.prisma.child.findUniqueOrThrow({
        where: { id: dto.childId },
        select: childRef.select,
      });
      childName = fullName(child);
    }
    if (dto.serviceId) {
      const service = await this.prisma.childService.findFirst({
        where: { id: dto.serviceId, childId: dto.childId ?? '' },
      });
      if (!service) throw AppException.badRequest('Услуга не относится к ребёнку');
    }
    this.validateFields(dto, dto.kind, dto.requestType ?? null);
    const scope = { organizationId: branch.organizationId, branchId: branch.id };

    // Ответственный: указанный вручную либо подставленный по закреплению (Q-CF-13).
    let assigneeId = dto.assigneeId;
    if (!assigneeId) {
      if (dto.kind === 'ACCOUNTING_REQUEST' && dto.childId) {
        const suggestion = await this.resolveAssignee(dto.childId, branch, dto.serviceId);
        assigneeId = suggestion.user?.id;
      }
      if (!assigneeId)
        throw AppException.validation([
          { field: 'assigneeId', messages: ['Выберите ответственного'] },
        ]);
    }
    await this.assertAssignee(assigneeId, scope, dto.kind);

    // Существующая справка: проверка принадлежности и права на вид документа.
    if (dto.supportingChildDocumentId && dto.childId && childScope) {
      const doc = await this.documents.findDocument(
        ctx,
        dto.childId,
        dto.supportingChildDocumentId,
        childScope,
      );
      if (dto.requestType === 'SICK_RECALC' && !MEDICAL_DOCUMENT_TYPES.includes(doc.documentType))
        throw AppException.badRequest('Выберите справку из медицинских документов ребёнка');
    }
    if (dto.saveToMedicalDocuments && !files.SUPPORTING_DOCUMENT?.length)
      throw AppException.badRequest(
        'Для сохранения в медицинские документы приложите файл справки',
      );

    const title =
      dto.title?.trim() ||
      [
        dto.requestType
          ? ACCOUNTING_REQUEST_TYPE_LABELS[dto.requestType]
          : TASK_KIND_LABELS[dto.kind],
        childName,
      ]
        .filter(Boolean)
        .join(' · ');

    // Файлы обрабатываются и пишутся в хранилище до транзакции; при ошибке объекты удаляются.
    const keys: string[] = [];
    type Prepared =
      | {
          kind: TaskAttachmentKind;
          type: 'file';
          key: string;
          buffer: Buffer;
          mime: string;
          name: string;
        }
      | {
          kind: TaskAttachmentKind;
          type: 'medical';
          prepared: Awaited<ReturnType<ChildDocumentsService['prepareUpload']>>;
        };
    const prepared: Prepared[] = [];
    try {
      for (const [kind, list] of Object.entries(files) as [
        TaskAttachmentKind,
        UploadedFileLike[],
      ][]) {
        for (const [index, file] of list.entries()) {
          if (kind === 'SUPPORTING_DOCUMENT' && dto.saveToMedicalDocuments && index === 0) {
            const p = await this.documents.prepareUpload(
              ctx,
              dto.childId as string,
              {
                documentType: dto.medicalDocumentType ?? 'SICK_NOTE',
                issuedAt: dto.issuedAt,
                exemptionFrom: dto.exemptionFrom,
                exemptionTo: dto.exemptionTo,
              },
              file,
            );
            keys.push(p.key);
            prepared.push({ kind, type: 'medical', prepared: p });
            continue;
          }
          const detected = assertUpload(file);
          const processed = await this.images.process(file.buffer, detected, 'document');
          const key = this.storage.buildObjectKey({
            organizationId: branch.organizationId,
            branchId: branch.id,
            category: 'task-attachments',
          });
          await this.storage.putObject(key, processed.buffer, processed.mime);
          keys.push(key);
          prepared.push({
            kind,
            type: 'file',
            key,
            buffer: processed.buffer,
            mime: processed.mime,
            name: sanitizeFileName(file.originalname, `attachment-${randomUUID()}`),
          });
        }
      }

      const id = await this.prisma.$transaction(async (tx) => {
        const task = await tx.task.create({
          data: {
            organizationId: branch.organizationId,
            branchId: branch.id,
            kind: dto.kind,
            requestType: dto.requestType ?? null,
            childId: dto.childId ?? null,
            serviceId: dto.serviceId ?? null,
            title,
            basis: dto.basis.trim(),
            description: dto.description?.trim() || null,
            authorId: user.id,
            assigneeId,
            periodFrom: dto.periodFrom ? parseDateOnly(dto.periodFrom) : null,
            periodTo: dto.periodTo ? parseDateOnly(dto.periodTo) : null,
            amount: dto.amount ? new Prisma.Decimal(dto.amount) : null,
            paymentRef: dto.paymentRef ?? null,
            debtRef: dto.debtRef ?? null,
            events: { create: { action: 'created', toStatus: 'DRAFT', actorId: user.id } },
          },
        });
        await this.auditTask(
          tx,
          user,
          task,
          'task.created',
          {
            kind: dto.kind,
            requestType: dto.requestType ?? null,
            assigneeId,
            autoAssigned: !dto.assigneeId,
          },
          client,
        );
        const addAttachment = async (
          kind: TaskAttachmentKind,
          source: 'file' | 'child_document',
          data: { fileId?: string; childDocumentId?: string },
        ) => {
          const attachment = await tx.taskAttachment.create({
            data: {
              taskId: task.id,
              kind,
              fileId: data.fileId ?? null,
              childDocumentId: data.childDocumentId ?? null,
              addedById: user.id,
            },
          });
          await tx.taskEvent.create({
            data: { taskId: task.id, action: 'attachment', comment: null, actorId: user.id },
          });
          await this.auditTask(
            tx,
            user,
            task,
            'task.attachment_added',
            { attachmentId: attachment.id, kind, source },
            client,
          );
        };
        for (const item of prepared) {
          if (item.type === 'medical') {
            const documentId = await this.documents.persistUpload(tx, item.prepared, user, client, {
              viaTaskId: task.id,
            });
            await addAttachment(item.kind, 'child_document', { childDocumentId: documentId });
            continue;
          }
          const row = await tx.storedFile.create({
            data: {
              organizationId: branch.organizationId,
              storageKey: item.key,
              originalName: item.name,
              contentType: item.mime,
              sizeBytes: item.buffer.length,
              checksumSha256: createHash('sha256').update(item.buffer).digest('hex'),
              category: 'task-attachment',
              uploadedById: user.id,
            },
          });
          await addAttachment(item.kind, 'file', { fileId: row.id });
        }
        if (dto.supportingChildDocumentId)
          await addAttachment('SUPPORTING_DOCUMENT', 'child_document', {
            childDocumentId: dto.supportingChildDocumentId,
          });
        if (dto.submit) {
          const missing = await this.missingRequired(task, tx);
          if (missing.length)
            throw AppException.validation(
              missing.map((f) => ({
                field: f,
                messages: [`Обязательное поле: ${REQUEST_FIELD_LABELS[f]}`],
              })),
            );
          // Отправка — в той же транзакции: при любой ошибке не остаётся ни черновика, ни файлов.
          const now = new Date();
          const settings = await this.settings(task.organizationId, tx);
          const calendar = await this.calendar(task.organizationId, tx);
          const { timeZone } = await tx.branch.findUniqueOrThrow({
            where: { id: branch.id },
            select: { timeZone: true },
          });
          await tx.task.update({
            where: { id: task.id },
            data: {
              status: 'SUBMITTED',
              submittedAt: now,
              dueAt: addBusinessDays(now, settings.dueBusinessDays, timeZone, calendar),
            },
          });
          await tx.taskEvent.create({
            data: {
              taskId: task.id,
              action: 'submit',
              fromStatus: 'DRAFT',
              toStatus: 'SUBMITTED',
              actorId: user.id,
            },
          });
          await this.auditTask(
            tx,
            user,
            task,
            'task.submit',
            { from: 'DRAFT', to: 'SUBMITTED', comment: null, financialOperationRef: null },
            client,
          );
          await this.notifyOnTransition(tx, task as unknown as ListRow, 'submit', user.id);
        }
        return task.id;
      });
      return this.get(ctx, id);
    } catch (error) {
      await Promise.all(keys.map((key) => this.storage.deleteObject(key).catch(() => undefined)));
      throw error;
    }
  }

  // ---------------------------------------------------------------------------
  // Автоответственный и закрепления «учёт ↔ тренеры» (Замечания 30.11, 1.9; Q-CF-13)
  // ---------------------------------------------------------------------------
  private async isEligible(
    userId: string,
    scope: { organizationId: string; branchId: string },
    kind: string,
  ) {
    try {
      await this.assertAssignee(userId, scope, kind);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Правило подстановки: у ребёнка есть действующая услуга с типом оплаты, отличным от обычного, —
   * ответственный по ваучерам; иначе тренеры действующих услуг → их закрепления; ровно один
   * сотрудник — подставляется; иначе null с причиной.
   */
  async resolveAssignee(
    childId: string,
    branch: { id: string; organizationId: string },
    serviceId?: string,
  ): Promise<SuggestedAssignee> {
    const none = (
      reason: NonNullable<SuggestedAssignee['reason']>,
      message: string,
    ): SuggestedAssignee => ({ user: null, source: null, reason, message });
    const services = await this.prisma.childService.findMany({
      where: {
        childId,
        branchId: branch.id,
        status: 'ACTIVE',
        ...(serviceId ? { id: serviceId } : {}),
      },
      select: { paymentType: true, coachId: true, group: { select: { coachId: true } } },
    });
    const scope = { organizationId: branch.organizationId, branchId: branch.id };
    const toUser = async (userId: string, source: 'VOUCHER_ACCOUNTANT' | 'COACH_ASSIGNMENT') => {
      if (!(await this.isEligible(userId, scope, 'ACCOUNTING_REQUEST')))
        return none('NOT_ELIGIBLE', 'Закреплённый сотрудник не обрабатывает запросы этого филиала');
      const user = await this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { id: true, fullName: true },
      });
      return { user, source, reason: null, message: null } satisfies SuggestedAssignee;
    };
    if (services.some((svc) => svc.paymentType !== 'REGULAR')) {
      const settings = await this.settings(branch.organizationId);
      if (!settings.voucherAccountantUserId)
        return none('NO_VOUCHER_ACCOUNTANT', 'Ответственный по ваучерам не задан в настройках');
      return toUser(settings.voucherAccountantUserId, 'VOUCHER_ACCOUNTANT');
    }
    const coachIds = [
      ...new Set(
        services.map((svc) => svc.coachId ?? svc.group?.coachId).filter((v): v is string => !!v),
      ),
    ];
    if (!coachIds.length) return none('NO_COACH', 'У ребёнка нет действующей услуги с тренером');
    const rows = await this.prisma.accountingCoachAssignment.findMany({
      where: { organizationId: branch.organizationId, coachId: { in: coachIds }, validTo: null },
      select: { userId: true },
    });
    const userIds = [...new Set(rows.map((r) => r.userId))];
    if (!userIds.length)
      return none('NO_ASSIGNMENT', 'Для тренеров ребёнка не закреплён сотрудник отдела учёта');
    if (userIds.length > 1)
      return none(
        'AMBIGUOUS',
        'У тренеров ребёнка разные закреплённые сотрудники — выберите вручную',
      );
    return toUser(userIds[0] as string, 'COACH_ASSIGNMENT');
  }

  async suggestAssignee(
    ctx: AccessContext,
    query: { childId: string; branchId: string; serviceId?: string },
  ): Promise<SuggestedAssignee> {
    const branch = await this.policy.resolveBranch(ctx, query.branchId, PERMISSIONS.TASKS_CREATE);
    const scope = await this.policy.assertChild(ctx, query.childId);
    if (!scope.branchIds.includes(branch.id))
      throw AppException.badRequest('Ребёнок не прикреплён к выбранному филиалу');
    return this.resolveAssignee(query.childId, branch, query.serviceId);
  }

  /** Сотрудник учёта: активен и обрабатывает запросы (tasks.process) в организации. */
  private async assertAccountant(userId: string, organizationId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { status: true },
    });
    if (!user || user.status !== 'ACTIVE')
      throw AppException.badRequest('Сотрудник не найден или заблокирован');
    const branches = await this.prisma.branch.findMany({
      where: { organizationId },
      select: { id: true },
    });
    const ctx = await this.access.loadContext(userId);
    if (
      !ctx.canAccessAny(
        PERMISSIONS.TASKS_PROCESS,
        organizationId,
        branches.map((b) => b.id),
      )
    )
      throw AppException.badRequest('Сотрудник не обрабатывает запросы этой организации');
  }

  private assertOrgConfigure(ctx: AccessContext, organizationId: string) {
    if (!ctx.canAccess(PERMISSIONS.TASKS_CONFIGURE, { organizationId }))
      throw AppException.notFound('Организация не найдена');
  }

  async accountingAssignments(ctx: AccessContext, organizationId: string, history = false) {
    this.assertOrgConfigure(ctx, organizationId);
    const rows = await this.prisma.accountingCoachAssignment.findMany({
      where: { organizationId, ...(history ? {} : { validTo: null }) },
      orderBy: [{ validFrom: 'desc' }],
      include: {
        coach: { select: { id: true, fullName: true } },
        user: person,
      },
    });
    return rows.map((r) => ({
      id: r.id,
      coach: r.coach,
      user: r.user,
      validFrom: r.validFrom.toISOString(),
      validTo: r.validTo?.toISOString() ?? null,
    }));
  }

  /** Смена закрепления = закрытие действующей строки и новая строка (в одной транзакции). */
  async setAccountingAssignment(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    dto: AccountingAssignmentDto,
    client: ClientInfo,
  ) {
    this.assertOrgConfigure(ctx, organizationId);
    const coach = await this.prisma.coach.findFirst({
      where: { id: dto.coachId, organizationId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!coach) throw AppException.badRequest('Тренер не найден в организации');
    await this.assertAccountant(dto.userId, organizationId);
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const current = await tx.accountingCoachAssignment.findFirst({
        where: { coachId: dto.coachId, validTo: null },
      });
      if (current?.userId === dto.userId)
        throw AppException.conflict('Этот сотрудник уже закреплён за тренером');
      if (current)
        await tx.accountingCoachAssignment.update({
          where: { id: current.id },
          data: { validTo: now, closedById: user.id },
        });
      const row = await tx.accountingCoachAssignment.create({
        data: {
          organizationId,
          coachId: dto.coachId,
          userId: dto.userId,
          validFrom: now,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'accounting_assignment.set',
          entityType: 'Organization',
          entityId: organizationId,
          organizationId,
          data: {
            assignmentId: row.id,
            coachId: dto.coachId,
            userId: dto.userId,
            previousUserId: current?.userId ?? null,
          },
          client,
        },
        tx,
      );
    });
    return this.accountingAssignments(ctx, organizationId);
  }

  async closeAccountingAssignment(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    id: string,
    client: ClientInfo,
  ) {
    this.assertOrgConfigure(ctx, organizationId);
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.accountingCoachAssignment.findFirst({
        where: { id, organizationId, validTo: null },
      });
      if (!current) throw AppException.notFound('Закрепление не найдено');
      await tx.accountingCoachAssignment.update({
        where: { id },
        data: { validTo: new Date(), closedById: user.id },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'accounting_assignment.closed',
          entityType: 'Organization',
          entityId: organizationId,
          organizationId,
          data: { assignmentId: id, coachId: current.coachId, userId: current.userId },
          client,
        },
        tx,
      );
    });
    return this.accountingAssignments(ctx, organizationId);
  }

  async updateDraft(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateDraftDto,
    client: ClientInfo,
  ) {
    const task = await this.loadVisible(ctx, id);
    if (task.status !== 'DRAFT' || task.authorId !== user.id)
      throw AppException.conflict('Изменять можно только свой черновик');
    const merged = {
      serviceId: dto.serviceId ?? task.serviceId ?? undefined,
      periodFrom: dto.periodFrom ?? (task.periodFrom ? dateOnly(task.periodFrom) : undefined),
      periodTo: dto.periodTo ?? (task.periodTo ? dateOnly(task.periodTo) : undefined),
      amount: dto.amount ?? task.amount?.toFixed(2),
      paymentRef: dto.paymentRef ?? task.paymentRef ?? undefined,
      debtRef: dto.debtRef ?? task.debtRef ?? undefined,
    };
    this.validateFields(merged, task.kind, task.requestType);
    if (dto.assigneeId) await this.assertAssignee(dto.assigneeId, this.scopeOf(task), task.kind);
    await this.prisma.$transaction(async (tx) => {
      await tx.task.update({
        where: { id },
        data: {
          ...(dto.title ? { title: dto.title } : {}),
          ...(dto.basis ? { basis: dto.basis } : {}),
          ...(dto.description !== undefined ? { description: dto.description || null } : {}),
          ...(dto.assigneeId ? { assigneeId: dto.assigneeId } : {}),
          serviceId: merged.serviceId ?? null,
          periodFrom: merged.periodFrom ? parseDateOnly(merged.periodFrom) : null,
          periodTo: merged.periodTo ? parseDateOnly(merged.periodTo) : null,
          amount: merged.amount ? new Prisma.Decimal(merged.amount) : null,
          paymentRef: merged.paymentRef ?? null,
          debtRef: merged.debtRef ?? null,
        },
      });
      await this.auditTask(tx, user, task, 'task.draft_updated', { ...dto }, client);
    });
    return this.get(ctx, id);
  }

  private async missingRequired(
    task: {
      id: string;
      requestType: AccountingRequestType | null;
      serviceId: string | null;
      periodFrom: Date | null;
      amount: Prisma.Decimal | null;
      paymentRef: string | null;
      debtRef: string | null;
    },
    db: Db,
  ) {
    if (!task.requestType) return [];
    const required = await this.requiredFields(task.requestType, db);
    const attachments = await db.taskAttachment.findMany({
      where: { taskId: task.id },
      select: { kind: true },
    });
    const kinds = new Set(attachments.map((a) => a.kind));
    return required.filter((field) => {
      const attachmentKind = REQUEST_FIELD_ATTACHMENT[field];
      if (attachmentKind) return !kinds.has(attachmentKind);
      switch (field) {
        case 'service':
          return !task.serviceId;
        case 'period':
          return !task.periodFrom;
        case 'amount':
          return !task.amount;
        case 'paymentRef':
          return !task.paymentRef;
        case 'debtRef':
          return !task.debtRef;
        default:
          return false;
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Переходы статусов
  // ---------------------------------------------------------------------------
  async transition(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    action: TaskAction,
    comment: string | undefined,
    financialOperationId: string | undefined,
    client: ClientInfo,
  ): Promise<TaskDetail> {
    const task = await this.loadVisible(ctx, id);
    const rule = TASK_TRANSITIONS[action];
    if (!rule.from.includes(task.status))
      throw AppException.conflict('Действие недоступно в текущем статусе задачи');
    if (!this.canAct(ctx, task, action)) throw AppException.forbidden('Нет прав на это действие');
    // Системные задачи (ТЗ 2.1.21, 2.1.26) закрываются автоматически после заполнения посещаемости
    // или обратной связи — вручную их нельзя выполнить без обязательных данных.
    if (SYSTEM_TASK_KINDS.includes(task.kind) && rule.to === 'DONE')
      throw AppException.conflict(
        'Системная задача закроется автоматически: после заполнения посещаемости, обратной связи или погашения долга',
      );
    if (
      rule.commentRequired &&
      !(action === 'cancel' && task.status === 'DRAFT') &&
      !comment?.trim()
    )
      throw new AppException(
        'VALIDATION_ERROR',
        action === 'reject' ? 'Укажите причину отклонения' : 'Укажите комментарий или основание',
        HttpStatus.BAD_REQUEST,
        [
          {
            field: 'comment',
            messages: [
              action === 'reject'
                ? 'Укажите причину отклонения'
                : 'Укажите комментарий или основание',
            ],
          },
        ],
      );

    let operationRef: string | null = null;
    if (task.kind === 'ACCOUNTING_REQUEST' && FINAL_ACTIONS.includes(action)) {
      // ТЗ 2.1.29: выполнение финансового запроса — только со ссылкой на проведённую операцию.
      if (!this.finance.connected)
        throw AppException.conflict(
          'Выполнение запроса требует проведённой операции в модуле «Финансы», который ещё не подключён',
        );
      if (!financialOperationId)
        throw AppException.badRequest('Укажите проведённую финансовую операцию');
      const operation = await this.finance.findOperation(financialOperationId);
      if (!operation) throw AppException.badRequest('Финансовая операция не найдена');
      operationRef = operation.operationId;
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const data: Prisma.TaskUpdateManyMutationInput = { status: rule.to };
      if (action === 'submit') {
        const missing = await this.missingRequired(task, tx);
        if (missing.length)
          throw AppException.validation(
            missing.map((f) => ({
              field: f,
              messages: [`Обязательное поле: ${REQUEST_FIELD_LABELS[f]}`],
            })),
          );
        const settings = await this.settings(task.organizationId, tx);
        const calendar = await this.calendar(task.organizationId, tx);
        data.submittedAt = now;
        data.dueAt = addBusinessDays(now, settings.dueBusinessDays, taskTimeZone(task), calendar);
      }
      if (action === 'request_info') data.pausedAt = now;
      if (action === 'answer' && task.pausedAt && task.dueAt) {
        // Срок приостанавливался на время ожидания данных — продлеваем на рабочее время паузы.
        const calendar = await this.calendar(task.organizationId, tx);
        const paused = businessMsBetween(task.pausedAt, now, taskTimeZone(task), calendar);
        data.dueAt = addBusinessMs(task.dueAt, paused, taskTimeZone(task), calendar);
        data.pausedAt = null;
      }
      if (['DONE', 'REJECTED', 'CANCELLED'].includes(rule.to)) data.closedAt = now;
      if (operationRef) data.financialOperationRef = operationRef;
      // Оптимистическая блокировка: статус не изменился параллельно (повторное сохранение
      // не проведёт операцию дважды — ссылка на операцию уникальна).
      const updated = await tx.task.updateMany({ where: { id, status: task.status }, data });
      if (updated.count !== 1) throw AppException.conflict('Задача изменилась. Обновите страницу.');
      await tx.taskEvent.create({
        data: {
          taskId: id,
          action,
          fromStatus: task.status,
          toStatus: rule.to,
          comment: comment?.trim() || null,
          actorId: user.id,
        },
      });
      await this.auditTask(
        tx,
        user,
        task,
        `task.${action}`,
        {
          from: task.status,
          to: rule.to,
          comment: comment ? 'указан' : null,
          financialOperationRef: operationRef,
        },
        client,
      );
      // Задача на исправление нарушения аудита меняет статус замечания (ТЗ 2.5.12; Q-FR-30).
      await syncFindingWithTask(
        tx,
        this.audit,
        { id, sourceKey: task.sourceKey },
        rule.to,
        user.id,
      );
      await this.notifyOnTransition(tx, task, action, user.id);
    });
    return this.get(ctx, id);
  }

  private async notifyOnTransition(tx: Tx, task: ListRow, action: TaskAction, actorId: string) {
    const target =
      action === 'submit'
        ? task.assigneeId
        : ['request_info', 'reject', 'approve', 'complete', 'return'].includes(action)
          ? action === 'return'
            ? task.assigneeId
            : task.authorId
          : action === 'answer'
            ? task.assigneeId
            : null;
    if (!target || target === actorId) return;
    const texts: Partial<Record<TaskAction, string>> = {
      submit: 'Новая задача',
      request_info: 'По задаче нужны данные',
      answer: 'Получен ответ по задаче',
      reject: 'Задача отклонена',
      approve: 'Задача выполнена',
      complete: 'Задача выполнена',
      return: 'Задача возвращена в работу',
    };
    await this.notifications.notifyUsers(
      [target],
      {
        organizationId: task.organizationId,
        kind: `task.${action}`,
        title: `${texts[action] ?? 'Задача'}: ${task.number}`,
        body: task.title,
        entityType: 'Task',
        entityId: task.id,
        childId: task.childId,
        link: `/tasks/${task.id}`,
        dedupeKey: `task:${task.id}:${action}:${randomUUID()}`,
      },
      tx,
    );
  }

  private async auditTask(
    tx: Tx,
    user: RequestUser,
    task: {
      id: string;
      number?: string;
      organizationId: string;
      branchId: string | null;
      childId: string | null;
    },
    action: string,
    data: Record<string, unknown>,
    client: ClientInfo,
  ) {
    // События задачи по ребёнку попадают в единый журнал карточки ребёнка (ТЗ 2.1.5).
    await this.audit.record(
      {
        actorUserId: user.id,
        action,
        entityType: task.childId ? 'Child' : 'Task',
        entityId: task.childId ?? task.id,
        organizationId: task.organizationId,
        branchId: task.branchId,
        data: { taskId: task.id, ...(task.number ? { taskNumber: task.number } : {}), ...data },
        client,
      },
      tx,
    );
  }

  // ---------------------------------------------------------------------------
  // Комментарии и вложения
  // ---------------------------------------------------------------------------
  private assertParticipant(ctx: AccessContext, task: ListRow) {
    if (['DONE', 'REJECTED', 'CANCELLED'].includes(task.status))
      throw AppException.conflict('Задача закрыта');
    if (!(
      task.authorId === ctx.userId ||
      this.isProcessor(ctx, task) ||
      this.isApprover(ctx, task)
    ))
      throw AppException.forbidden('Комментировать могут участники задачи');
  }

  async comment(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    text: string,
    client: ClientInfo,
  ) {
    const task = await this.loadVisible(ctx, id);
    this.assertParticipant(ctx, task);
    await this.prisma.$transaction(async (tx) => {
      await tx.taskEvent.create({
        data: { taskId: id, action: 'comment', comment: text.trim(), actorId: user.id },
      });
      await this.auditTask(tx, user, task, 'task.commented', {}, client);
    });
    return this.get(ctx, id);
  }

  /** Вложение: новый файл, существующий документ ребёнка или сформированный документ. */
  async attach(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: AttachDto,
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ) {
    const task = await this.loadVisible(ctx, id);
    this.assertParticipant(ctx, task);
    const sources = [
      Boolean(file),
      Boolean(dto.childDocumentId),
      Boolean(dto.generatedDocumentId),
    ].filter(Boolean).length;
    if (sources !== 1) throw AppException.badRequest('Передайте файл или ссылку на один документ');

    if (dto.childDocumentId) {
      if (!task.childId) throw AppException.badRequest('Задача не связана с ребёнком');
      const scope = await this.policy.assertChild(ctx, task.childId);
      // Проверка права на вид документа (медицинский — documents.medical.read).
      await this.documents.findDocument(ctx, task.childId, dto.childDocumentId, scope);
    }
    if (dto.generatedDocumentId) {
      const doc = await this.prisma.generatedDocument.findFirst({
        where: { id: dto.generatedDocumentId, childId: task.childId ?? '' },
      });
      if (!doc) throw AppException.badRequest('Документ не относится к ребёнку задачи');
    }
    let key: string | null = null;
    let stored: { buffer: Buffer; mime: string; name: string } | null = null;
    if (file) {
      const detected = assertUpload(file);
      const processed = await this.images.process(file.buffer, detected, 'document');
      key = this.storage.buildObjectKey({
        organizationId: task.organizationId,
        branchId: task.branchId,
        category: 'task-attachments',
      });
      await this.storage.putObject(key, processed.buffer, processed.mime);
      stored = {
        buffer: processed.buffer,
        mime: processed.mime,
        name: sanitizeFileName(file.originalname, `attachment-${randomUUID()}`),
      };
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        let fileId: string | null = null;
        if (key && stored) {
          const row = await tx.storedFile.create({
            data: {
              organizationId: task.organizationId,
              storageKey: key,
              originalName: stored.name,
              contentType: stored.mime,
              sizeBytes: stored.buffer.length,
              checksumSha256: createHash('sha256').update(stored.buffer).digest('hex'),
              category: 'task-attachment',
              uploadedById: user.id,
            },
          });
          fileId = row.id;
        }
        const attachment = await tx.taskAttachment.create({
          data: {
            taskId: id,
            kind: dto.kind,
            fileId,
            childDocumentId: dto.childDocumentId ?? null,
            generatedDocumentId: dto.generatedDocumentId ?? null,
            addedById: user.id,
          },
        });
        await tx.taskEvent.create({
          data: { taskId: id, action: 'attachment', comment: null, actorId: user.id },
        });
        await this.auditTask(
          tx,
          user,
          task,
          'task.attachment_added',
          {
            attachmentId: attachment.id,
            kind: dto.kind,
            source: fileId ? 'file' : dto.childDocumentId ? 'child_document' : 'generated_document',
          },
          client,
        );
      });
    } catch (error) {
      if (key) await this.storage.deleteObject(key).catch(() => undefined);
      throw error;
    }
    return this.get(ctx, id);
  }

  async downloadAttachment(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    attachmentId: string,
    client: ClientInfo,
  ) {
    const task = await this.loadVisible(ctx, id);
    const a = await this.prisma.taskAttachment.findFirst({
      where: { id: attachmentId, taskId: id },
      include: {
        file: true,
        childDocument: { select: { id: true } },
        generatedDocument: { include: { file: true } },
      },
    });
    if (!a) throw AppException.notFound('Вложение не найдено');
    if (a.childDocument && task.childId)
      return this.documents.download(ctx, user, task.childId, a.childDocument.id, client);
    const file = a.file ?? a.generatedDocument?.file;
    if (!file) throw AppException.notFound('Файл не найден');
    const object = await this.storage.getObjectStream(file.storageKey);
    await this.audit.record({
      actorUserId: user.id,
      action: 'task.attachment_downloaded',
      entityType: task.childId ? 'Child' : 'Task',
      entityId: task.childId ?? task.id,
      organizationId: task.organizationId,
      branchId: task.branchId,
      data: { taskId: id, attachmentId },
      client,
    });
    return { ...object, contentType: file.contentType, fileName: file.originalName };
  }

  // ---------------------------------------------------------------------------
  // Сроки и эскалация (фоновая проверка, ТЗ 2.1.29)
  // ---------------------------------------------------------------------------
  /**
   * Идемпотентная проверка сроков:
   *  - «Нужны данные» дольше N рабочих дней → напоминание автору (один раз за паузу);
   *  - просрочка → ответственный и его руководитель (один раз за срок);
   *  - просрочка ещё на 1 рабочий день → руководитель отдела учёта (для запросов в учёт).
   */
  async runDeadlines(now = new Date()) {
    let created = 0;
    const tasks = await this.prisma.task.findMany({
      where: {
        OR: [
          { status: { in: [...SLA_RUNNING_STATUSES] }, dueAt: { lt: now } },
          { status: 'NEEDS_INFO', pausedAt: { not: null } },
        ],
        // Эскалации системных задач посещаемости и пробных — в модуле расписания (свои сроки).
        kind: { notIn: ['ATTENDANCE_MISSING', 'TRIAL_FEEDBACK'] },
      },
      include: { branch: { select: { timeZone: true } } },
    });
    const cache = new Map<
      string,
      {
        settings: Awaited<ReturnType<TasksService['settings']>>;
        calendar: Awaited<ReturnType<TasksService['calendar']>>;
      }
    >();
    for (const task of tasks) {
      let org = cache.get(task.organizationId);
      if (!org) {
        org = {
          settings: await this.settings(task.organizationId),
          calendar: await this.calendar(task.organizationId),
        };
        cache.set(task.organizationId, org);
      }
      const { settings, calendar } = org;
      const tz = taskTimeZone(task);
      const base = {
        organizationId: task.organizationId,
        entityType: 'Task',
        entityId: task.id,
        childId: task.childId,
        link: `/tasks/${task.id}`,
      };
      if (task.status === 'NEEDS_INFO' && task.pausedAt && task.authorId) {
        const waited = businessMsBetween(task.pausedAt, now, tz, calendar);
        if (waited >= settings.needsInfoReminderBusinessDays * DAY_MS)
          created += await this.notifications.notifyUsers([task.authorId], {
            ...base,
            kind: 'task.needs_info_reminder',
            title: `Ожидаются данные по задаче ${task.number}`,
            body: task.title,
            dedupeKey: `task:${task.id}:needs-info:${task.pausedAt.toISOString()}`,
          });
        continue;
      }
      if (!task.dueAt) continue;
      const overdueRecipients = [task.assigneeId, settings.supervisorUserId].filter(
        Boolean,
      ) as string[];
      created += await this.notifications.notifyUsers(overdueRecipients, {
        ...base,
        kind: 'task.overdue',
        title: `Просрочена задача ${task.number}`,
        body: task.title,
        dedupeKey: `task:${task.id}:overdue:${task.dueAt.toISOString()}`,
      });
      if (task.kind === 'ACCOUNTING_REQUEST' && settings.accountingHeadUserId) {
        const overdueBy = businessMsBetween(task.dueAt, now, tz, calendar);
        if (overdueBy >= settings.headEscalationBusinessDays * DAY_MS)
          created += await this.notifications.notifyUsers([settings.accountingHeadUserId], {
            ...base,
            kind: 'task.overdue_escalation',
            title: `Эскалация: просрочен запрос ${task.number}`,
            body: task.title,
            dedupeKey: `task:${task.id}:overdue-head:${task.dueAt.toISOString()}`,
          });
      }
    }
    if (created) this.logger.log(`Сроки задач: создано уведомлений ${created}`);
    return { checked: tasks.length, created };
  }

  /** Статусы, которые считаются «открытыми» задачами ребёнка (для риска и карточки). */
  static readonly openStatuses: readonly TaskStatus[] = OPEN_TASK_STATUSES;
}
