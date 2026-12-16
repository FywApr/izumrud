import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  CLIENT_WORK_EVENT_TYPE_LABELS,
  CLIENT_WORK_RECOMMENDED_ACTIONS,
  CRM_EVENT_STATUS_LABELS,
  PERMISSIONS,
  POSITIVE_SOURCE_NOTES,
  type ClientWorkEventActionResult,
  type ClientWorkEventCategory,
  type ClientWorkEventStatus,
  type ClientWorkEventType,
  type ClientWorkGenerationResult,
  type MyBaseEventView,
  type NpsResponseView,
  type TaskStatus,
} from '@izumrud/shared';
import { AppException } from '../../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../../common/http/request-context.js';
import { PrismaService } from '../../../../database/prisma.service.js';
import { Prisma, type IntegrationOutboxEvent } from '../../../../generated/prisma/client.js';
import type { AccessContext } from '../../../access-control/access-context.js';
import { RiskEvaluatorService } from '../../../analytics/risk-evaluator.service.js';
import { mainCategoriesSql, serviceActiveOn, uuidList } from '../../../analytics/sql-fragments.js';
import { AuditService } from '../../../audit/audit.service.js';
import { endOfDayInstant, today as todayAlmaty } from '../../../finance/finance-core.js';
import { CrmActionsService } from '../../../integrations/crm/crm-actions.service.js';
import { CrmOutboxService } from '../../../integrations/crm/crm-outbox.service.js';
import { SystemTasksService } from '../../../tasks/system-tasks.service.js';
import { ChildrenAccessPolicy } from '../../shared/access.policy.js';
import { ClientCareSettingsService } from './care-settings.service.js';
import {
  GENERATION_LOOKBACK_DAYS,
  addDays,
  anniversaryInWindow,
  careBeforeRenewal,
  careDay3,
  carePaymentReminder,
  careQuarterly,
  careWeek2,
  completedMonthInWindow,
  eventDedupeKey,
  inWindow,
  isGoodNps,
  isMonthWithoutAbsences,
  iso,
  quarterStart,
  sectionPriority,
  yearsWord,
} from './domain/care-schedule.js';
import type { CompleteEventDto, EventCrmActionDto, NpsDto } from './my-base.dto.js';

const P = PERMISSIONS;
const DAY_MS = 86_400_000;
const CHUNK = 200;

const CATEGORY_OF: Record<ClientWorkEventType, ClientWorkEventCategory> = {
  CARE_DAY3: 'CARE',
  CARE_WEEK2: 'CARE',
  CARE_BEFORE_FIRST_RENEWAL: 'CARE',
  CARE_PAYMENT_REMINDER: 'CARE',
  CARE_QUARTERLY: 'CARE',
  POSITIVE_RANK: 'POSITIVE',
  POSITIVE_COMPETITION: 'POSITIVE',
  POSITIVE_MONTH_NO_ABSENCES: 'POSITIVE',
  POSITIVE_BIRTHDAY: 'POSITIVE',
  POSITIVE_ANNIVERSARY: 'POSITIVE',
  POSITIVE_NPS: 'POSITIVE',
  RESULT_TO_PARENT: 'FOLLOW_UP',
};

interface Candidate {
  type: ClientWorkEventType;
  childId: string;
  branchId: string;
  responsibleUserId: string | null;
  period: string;
  occasionOn: string;
  dueOn: string | null;
  detail: string | null;
  sourceId: string | null;
}

interface BaseChild {
  childId: string;
  branchId: string;
  userId: string;
  birthDate: string;
}

export const EVENT_INCLUDE = {
  child: { select: { id: true, lastName: true, firstName: true, middleName: true } },
  branch: { select: { id: true, name: true } },
  task: { select: { id: true, number: true, status: true } },
} as const;

export type EventRow = Prisma.ClientWorkEventGetPayload<{ include: typeof EVENT_INCLUDE }>;

const fullName = (c: { lastName: string; firstName: string; middleName: string | null }) =>
  [c.lastName, c.firstName, c.middleName].filter(Boolean).join(' ');

/** Статус события: закрытие события важнее; иначе — статус связанной задачи (ADR-042). */
export function eventStatus(row: {
  closeKind: 'DONE' | 'DISMISSED' | null;
  task: { status: TaskStatus } | null;
}): ClientWorkEventStatus {
  if (row.closeKind) return row.closeKind;
  if (!row.task) return 'OPEN';
  if (row.task.status === 'DONE') return 'DONE';
  if (row.task.status === 'CANCELLED' || row.task.status === 'REJECTED') return 'DISMISSED';
  return 'OPEN';
}

/** Условие выборки событий по статусу (то же правило, что `eventStatus`). */
export function eventStatusWhere(status: ClientWorkEventStatus): Prisma.ClientWorkEventWhereInput {
  const closed: TaskStatus[] = ['DONE', 'CANCELLED', 'REJECTED'];
  if (status === 'OPEN')
    return { closeKind: null, OR: [{ taskId: null }, { task: { status: { notIn: closed } } }] };
  if (status === 'DONE')
    return { OR: [{ closeKind: 'DONE' }, { closeKind: null, task: { status: 'DONE' } }] };
  return {
    OR: [
      { closeKind: 'DISMISSED' },
      { closeKind: null, task: { status: { in: ['CANCELLED', 'REJECTED'] } } },
    ],
  };
}

function crmMessage(e: IntegrationOutboxEvent): string {
  if (e.status === 'NOT_CONNECTED')
    return 'Интеграция не подключена — действие сохранено в журнале, в CRM не передано';
  if (e.status === 'SENT') return 'Действие передано в CRM';
  if (e.status === 'FAILED_RETRY')
    return `Временная ошибка CRM, будет повтор: ${e.lastError ?? ''}`.trim();
  if (e.status === 'FAILED') return `Ошибка CRM: ${e.lastError ?? ''}`.trim();
  return CRM_EVENT_STATUS_LABELS[e.status];
}

/**
 * События «Моей базы» (ТЗ 2.4.2, фаза B10):
 *  - плановая забота — системные задачи общего механизма (ADR-042, вид CLIENT_CARE, `source_key` =
 *    ключ события) ответственному администратору;
 *  - позитивные поводы — события без задачи, действие «Поздравить» через CRM (B12);
 *  - «сообщить результат родителю» — системная задача после выполнения запроса в отдел учёта,
 *    на который ссылается рабочий статус.
 * Генерация set-based и идемпотентна: UNIQUE `dedupe_key` (ребёнок + вид + период), повторный запуск
 * дублей не создаёт. События создаются только для детей с действующим закреплением за администратором.
 */
@Injectable()
export class ClientWorkEventsService {
  private readonly logger = new Logger(ClientWorkEventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly settings: ClientCareSettingsService,
    private readonly risk: RiskEvaluatorService,
    private readonly systemTasks: SystemTasksService,
    private readonly crmActions: CrmActionsService,
    private readonly outbox: CrmOutboxService,
  ) {}

  // ---------------------------------------------------------------------------
  // Генерация (ежедневное задание и ручной запуск)
  // ---------------------------------------------------------------------------

  async runAll(now = new Date()) {
    const orgs = await this.prisma.childResponsibleAdmin.findMany({
      where: { validTo: null },
      select: { organizationId: true },
      distinct: ['organizationId'],
    });
    const results: ClientWorkGenerationResult[] = [];
    for (const { organizationId } of orgs)
      results.push(await this.generate(organizationId, todayAlmaty(now), now));
    const followUps = await this.generateFollowUps(now);
    this.logger.log(
      { orgs: results.length, followUps },
      'Плановая забота и позитивные поводы сформированы',
    );
    return { results, followUps };
  }

  /** Действующие закрепления (ребёнок ACTIVE, не в архиве): ответственный — самое раннее закрепление. */
  private async baseChildren(organizationId: string): Promise<BaseChild[]> {
    const rows = await this.prisma.$queryRaw<
      { child_id: string; branch_id: string; user_id: string; birth_date: Date }[]
    >`
      SELECT DISTINCT ON (cra.child_id) cra.child_id, cra.branch_id, cra.user_id, c.birth_date
        FROM child_responsible_admins cra
        JOIN children c ON c.id = cra.child_id
       WHERE cra.organization_id = ${organizationId}::uuid AND cra.valid_to IS NULL
         AND c.status = 'ACTIVE' AND c.archived_at IS NULL
       ORDER BY cra.child_id, cra.valid_from ASC, cra.id ASC`;
    return rows.map((r) => ({
      childId: r.child_id,
      branchId: r.branch_id,
      userId: r.user_id,
      birthDate: iso(r.birth_date),
    }));
  }

  async generate(
    organizationId: string,
    today: string,
    now = new Date(),
  ): Promise<ClientWorkGenerationResult> {
    const st = await this.settings.get(organizationId);
    const base = await this.baseChildren(organizationId);
    const result: ClientWorkGenerationResult = {
      organizationId,
      date: today,
      created: {},
      tasksCreated: 0,
    };
    if (base.length === 0) return result;
    const byChild = new Map(base.map((b) => [b.childId, b]));
    const ids = base.map((b) => b.childId);
    const out: Candidate[] = [];
    const push = (
      b: BaseChild,
      type: ClientWorkEventType,
      period: string,
      occasionOn: string,
      dueOn: string | null,
      detail: string | null = null,
      sourceId: string | null = null,
    ) =>
      out.push({
        type,
        childId: b.childId,
        branchId: b.branchId,
        responsibleUserId: b.userId,
        period,
        occasionOn,
        dueOn,
        detail,
        sourceId,
      });

    // Первая основная услуга (дата начала обучения и первое плановое окончание).
    const first = await this.prisma.$queryRaw<
      { child_id: string; start_date: Date; planned_end_date: Date | null; ended_on: Date | null }[]
    >`
      SELECT DISTINCT ON (cs.child_id) cs.child_id, cs.start_date, cs.planned_end_date, cs.ended_on
        FROM child_services cs
       WHERE cs.child_id IN (${uuidList(ids)}) AND cs.category IN (${mainCategoriesSql()})
       ORDER BY cs.child_id, cs.start_date ASC, cs.created_at ASC, cs.id ASC`;
    const training = new Map(first.map((r) => [r.child_id, r]));

    for (const b of base) {
      const f = training.get(b.childId);
      if (f) {
        const start = iso(f.start_date);
        if (st.day3Enabled) {
          const d = careDay3(start, st.day3Day);
          if (inWindow(d.occasionOn, today)) push(b, 'CARE_DAY3', start, d.occasionOn, d.dueOn);
        }
        if (st.week2Enabled) {
          const d = careWeek2(start, st.week2Day);
          if (inWindow(d.occasionOn, today)) push(b, 'CARE_WEEK2', start, d.occasionOn, d.dueOn);
        }
        if (st.beforeRenewalEnabled && f.planned_end_date) {
          const end = iso(f.planned_end_date);
          const d = careBeforeRenewal(end, st.beforeRenewalDays);
          const endedEarly = f.ended_on && iso(f.ended_on) < d.occasionOn;
          if (!endedEarly && inWindow(d.occasionOn, today) && d.occasionOn >= start)
            push(b, 'CARE_BEFORE_FIRST_RENEWAL', end, d.occasionOn, d.dueOn);
        }
        const anniversary = anniversaryInWindow(start, today);
        if (anniversary)
          push(
            b,
            'POSITIVE_ANNIVERSARY',
            anniversary.date.slice(0, 4),
            anniversary.date,
            null,
            `${anniversary.years} ${yearsWord(anniversary.years)} обучения`,
          );
      }
      const birthday = anniversaryInWindow(b.birthDate, today);
      if (birthday)
        push(
          b,
          'POSITIVE_BIRTHDAY',
          birthday.date.slice(0, 4),
          birthday.date,
          null,
          `${birthday.years} ${yearsWord(birthday.years)}`,
        );
    }

    // Напоминание об оплате: действующая основная услуга на 1-е число следующего месяца.
    if (st.paymentReminderEnabled) {
      const r = carePaymentReminder(today, st.paymentReminderDays);
      if (r) {
        const rows = await this.prisma.$queryRaw<{ child_id: string }[]>`
          SELECT DISTINCT cs.child_id FROM child_services cs
           WHERE cs.child_id IN (${uuidList(ids)})
             AND ${serviceActiveOn('cs', Prisma.sql`${r.monthStart}::date`)}`;
        for (const row of rows) {
          const b = byChild.get(row.child_id);
          if (b) push(b, 'CARE_PAYMENT_REMINDER', r.period, r.occasionOn, r.dueOn);
        }
      }
    }

    // Позитивные поводы из источников (окно генерации).
    const since = new Date(now.getTime() - GENERATION_LOOKBACK_DAYS * DAY_MS);
    const ranks = await this.prisma.childRankRecord.findMany({
      where: { organizationId, childId: { in: ids }, recordedAt: { gte: since } },
      select: { id: true, childId: true, rank: true, assignedOn: true },
    });
    for (const r of ranks) {
      const b = byChild.get(r.childId);
      if (b) push(b, 'POSITIVE_RANK', r.id, iso(r.assignedOn), null, r.rank, r.id);
    }
    const competitions = await this.prisma.rankApplicationItem.findMany({
      where: {
        organizationId,
        childId: { in: ids },
        competitionDate: { not: null },
        application: { status: { not: 'DRAFT' }, submittedAt: { gte: since } },
      },
      select: { id: true, childId: true, competitionName: true, competitionDate: true },
    });
    for (const c of competitions) {
      const b = byChild.get(c.childId);
      if (b && c.competitionDate)
        push(
          b,
          'POSITIVE_COMPETITION',
          c.id,
          iso(c.competitionDate) > today ? today : iso(c.competitionDate),
          null,
          c.competitionName?.slice(0, 300) ?? null,
          c.id,
        );
    }
    const month = completedMonthInWindow(today);
    if (month) {
      const rows = await this.prisma.$queryRaw<
        { child_id: string; present: bigint; absent: bigint }[]
      >`
        SELECT am.child_id,
               COUNT(*) FILTER (WHERE am.status = 'PRESENT') AS present,
               COUNT(*) FILTER (WHERE am.status = 'ABSENT') AS absent
          FROM attendance_marks am JOIN lessons l ON l.id = am.lesson_id
         WHERE am.child_id IN (${uuidList(ids)})
           AND l.status = 'SCHEDULED' AND l.kind <> 'TRIAL'
           AND l.date BETWEEN ${month.from}::date AND ${month.to}::date
           AND NOT EXISTS (SELECT 1 FROM school_holidays h
             WHERE h.organization_id = l.organization_id AND h.date = l.date AND h.archived_at IS NULL)
         GROUP BY am.child_id`;
      for (const r of rows) {
        const b = byChild.get(r.child_id);
        if (b && isMonthWithoutAbsences({ present: Number(r.present), absent: Number(r.absent) }))
          push(b, 'POSITIVE_MONTH_NO_ABSENCES', month.period, month.occasionOn, null, month.period);
      }
    }
    if (st.npsPositiveThreshold !== null) {
      const nps = await this.prisma.npsResponse.findMany({
        where: {
          organizationId,
          childId: { in: ids },
          recordedAt: { gte: since },
          score: { gte: st.npsPositiveThreshold },
        },
        select: { id: true, childId: true, score: true, recordedAt: true },
      });
      for (const n of nps) {
        const b = byChild.get(n.childId);
        if (b && isGoodNps(n.score, st.npsPositiveThreshold))
          push(b, 'POSITIVE_NPS', n.id, todayAlmaty(n.recordedAt), null, `Оценка ${n.score}`, n.id);
      }
    }

    // Квартальный контакт: действующие клиенты без рисков и без контакта в этом квартале.
    if (st.quarterlyEnabled) {
      const q = careQuarterly(today);
      const existing = new Set(
        (
          await this.prisma.clientWorkEvent.findMany({
            where: { organizationId, type: 'CARE_QUARTERLY', periodKey: q.period },
            select: { childId: true },
          })
        ).map((e) => e.childId),
      );
      const active = await this.prisma.$queryRaw<{ child_id: string }[]>`
        SELECT DISTINCT cs.child_id FROM child_services cs
         WHERE cs.child_id IN (${uuidList(ids)})
           AND ${serviceActiveOn('cs', Prisma.sql`${today}::date`)}
           AND NOT EXISTS (SELECT 1 FROM child_contacts cc WHERE cc.child_id = cs.child_id
                 AND cc.contacted_at >= ${new Date(`${quarterStart(today)}T00:00:00+05:00`)})`;
      // Ребёнок, по которому в квартале уже есть другая плановая забота (3-й день, 2-я неделя, перед
      // продлением, напоминание), — не дублируется квартальным контактом.
      const qs = quarterStart(today);
      for (const c of out)
        if (c.type !== 'CARE_QUARTERLY' && CATEGORY_OF[c.type] === 'CARE') existing.add(c.childId);
      for (const e of await this.prisma.clientWorkEvent.findMany({
        where: {
          organizationId,
          category: 'CARE',
          type: { not: 'CARE_QUARTERLY' },
          occasionOn: { gte: new Date(`${qs}T00:00:00Z`) },
        },
        select: { childId: true },
      }))
        existing.add(e.childId);
      const pending = active.map((a) => a.child_id).filter((id) => !existing.has(id));
      if (pending.length) {
        const risks = await this.risk.evaluate(organizationId, pending, { now });
        for (const id of pending) {
          const b = byChild.get(id);
          if (b && (risks.get(id)?.length ?? 0) === 0)
            push(b, 'CARE_QUARTERLY', q.period, q.occasionOn, q.dueOn);
        }
      }
    }

    return this.persist(organizationId, out, result);
  }

  /** Вставка кандидатов: событие (UNIQUE ключ) → задача для заботы/«сообщить родителю». */
  private async persist(
    organizationId: string,
    candidates: Candidate[],
    result: ClientWorkGenerationResult,
  ): Promise<ClientWorkGenerationResult> {
    const keyed = candidates.map((c) => ({
      ...c,
      key: eventDedupeKey(c.type, c.childId, c.period),
    }));
    const unique = [...new Map(keyed.map((c) => [c.key, c])).values()];
    const existing = new Set(
      (
        await this.prisma.clientWorkEvent.findMany({
          where: { dedupeKey: { in: unique.map((c) => c.key) } },
          select: { dedupeKey: true },
        })
      ).map((e) => e.dedupeKey),
    );
    const fresh = unique.filter((c) => !existing.has(c.key));
    for (let i = 0; i < fresh.length; i += CHUNK) {
      const part = fresh.slice(i, i + CHUNK);
      await this.prisma.$transaction(async (tx) => {
        const rows = await tx.clientWorkEvent.createManyAndReturn({
          data: part.map((c) => ({
            organizationId,
            branchId: c.branchId,
            childId: c.childId,
            category: CATEGORY_OF[c.type],
            type: c.type,
            periodKey: c.period,
            dedupeKey: c.key,
            occasionOn: new Date(`${c.occasionOn}T00:00:00Z`),
            dueOn: c.dueOn ? new Date(`${c.dueOn}T00:00:00Z`) : null,
            detail: c.detail,
            sourceId: c.sourceId,
            responsibleUserId: c.responsibleUserId,
          })),
          skipDuplicates: true,
          select: { id: true, dedupeKey: true },
        });
        const byKey = new Map(part.map((c) => [c.key, c]));
        let tasks = 0;
        for (const row of rows) {
          const c = byKey.get(row.dedupeKey)!;
          result.created[c.type] = (result.created[c.type] ?? 0) + 1;
          if (CATEGORY_OF[c.type] === 'POSITIVE') continue;
          const label = CLIENT_WORK_EVENT_TYPE_LABELS[c.type];
          const task = await this.systemTasks.ensure(
            {
              sourceKey: c.key,
              organizationId,
              branchId: c.branchId,
              kind: 'CLIENT_CARE',
              title:
                c.type === 'RESULT_TO_PARENT' ? label : `Плановая забота: ${label.toLowerCase()}`,
              basis: `«Моя база» (ТЗ 2.4.2): ${label}. ${CLIENT_WORK_RECOMMENDED_ACTIONS[c.type]}.`,
              assigneeId: c.responsibleUserId,
              dueAt: c.dueOn ? endOfDayInstant(c.dueOn) : null,
              childId: c.childId,
            },
            tx,
          );
          await tx.clientWorkEvent.update({ where: { id: row.id }, data: { taskId: task.id } });
          if (task.created) tasks++;
        }
        result.tasksCreated += tasks;
        if (rows.length)
          await this.audit.record(
            {
              actorUserId: null,
              action: 'client_work.events_generated',
              entityType: 'Organization',
              entityId: organizationId,
              organizationId,
              data: { events: rows.length, tasks, date: result.date },
            },
            tx,
          );
      });
    }
    return result;
  }

  /**
   * ТЗ 2.4.2: «Статус «Запрос в отдел учёта» содержит ссылку на задачу, а после её выполнения
   * создаётся действие администратору сообщить результат родителю». Источник — выполненные (DONE)
   * задачи ACCOUNTING_REQUEST, на которые ссылается рабочий статус ребёнка. Идемпотентно.
   */
  async generateFollowUps(now = new Date()): Promise<number> {
    const since = new Date(now.getTime() - GENERATION_LOOKBACK_DAYS * DAY_MS);
    const rows = await this.prisma.$queryRaw<
      {
        task_id: string;
        organization_id: string;
        branch_id: string;
        child_id: string;
        number: string;
        closed_at: Date;
        set_by_id: string | null;
        responsible: string | null;
      }[]
    >`
      SELECT DISTINCT ON (t.id) t.id AS task_id, t.organization_id, t.branch_id, t.child_id, t.number,
             t.closed_at, ws.set_by_id,
             (SELECT cra.user_id FROM child_responsible_admins cra
               WHERE cra.child_id = t.child_id AND cra.valid_to IS NULL
               ORDER BY (cra.branch_id = t.branch_id) DESC, cra.valid_from ASC LIMIT 1) AS responsible
        FROM tasks t
        JOIN child_work_statuses ws ON ws.task_id = t.id
       WHERE t.kind = 'ACCOUNTING_REQUEST' AND t.status = 'DONE' AND t.child_id IS NOT NULL
         AND t.closed_at >= ${since}
         AND NOT EXISTS (SELECT 1 FROM client_work_events e
               WHERE e.type = 'RESULT_TO_PARENT' AND e.source_id = t.id)
       ORDER BY t.id, ws.created_at DESC`;
    let created = 0;
    const byOrg = new Map<string, Candidate[]>();
    for (const r of rows) {
      const closedOn = todayAlmaty(r.closed_at);
      const list = byOrg.get(r.organization_id) ?? [];
      list.push({
        type: 'RESULT_TO_PARENT',
        childId: r.child_id,
        branchId: r.branch_id,
        responsibleUserId: r.responsible ?? r.set_by_id,
        period: r.task_id,
        occasionOn: closedOn,
        dueOn: addDays(closedOn, 1),
        detail: `Запрос ${r.number} выполнен`,
        sourceId: r.task_id,
      });
      byOrg.set(r.organization_id, list);
    }
    for (const [org, list] of byOrg) {
      const res = await this.persist(org, list, {
        organizationId: org,
        date: todayAlmaty(now),
        created: {},
        tasksCreated: 0,
      });
      created += res.created.RESULT_TO_PARENT ?? 0;
    }
    return created;
  }

  // ---------------------------------------------------------------------------
  // Представление
  // ---------------------------------------------------------------------------

  async views(rows: EventRow[], today = todayAlmaty()): Promise<MyBaseEventView[]> {
    if (rows.length === 0) return [];
    const childIds = [...new Set(rows.map((r) => r.childId))];
    const userIds = [
      ...new Set(rows.map((r) => r.responsibleUserId).filter((x): x is string => !!x)),
    ];
    const crmIds = rows.map((r) => r.crmEventId).filter((x): x is string => !!x);
    const [users, contacts, crm] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, fullName: true },
      }),
      this.prisma.childContact.findMany({
        where: { childId: { in: childIds } },
        orderBy: [{ contactedAt: 'desc' }, { id: 'desc' }],
        distinct: ['childId'],
        select: { childId: true, contactedAt: true, type: true },
      }),
      crmIds.length
        ? this.prisma.integrationOutboxEvent.findMany({
            where: { id: { in: crmIds } },
            select: { id: true, status: true },
          })
        : Promise.resolve([]),
    ]);
    const userBy = new Map(users.map((u) => [u.id, u]));
    const contactBy = new Map(contacts.map((c) => [c.childId, c]));
    const crmBy = new Map(crm.map((c) => [c.id, c]));
    return rows.map((r) => {
      const status = eventStatus(r);
      const dueOn = r.dueOn ? iso(r.dueOn) : null;
      const last = contactBy.get(r.childId);
      const section = r.category;
      const label = CLIENT_WORK_EVENT_TYPE_LABELS[r.type];
      return {
        id: r.id,
        section,
        type: r.type,
        typeLabel: label,
        child: { id: r.child.id, fullName: fullName(r.child) },
        branch: r.branch,
        responsible: r.responsibleUserId ? (userBy.get(r.responsibleUserId) ?? null) : null,
        reason: r.detail ? `${label}: ${r.detail}` : label,
        riskReasons: [],
        occasionOn: iso(r.occasionOn),
        dueOn,
        overdue: status === 'OPEN' && dueOn !== null && dueOn < today,
        priority: sectionPriority(section),
        lastContact: last ? { at: last.contactedAt.toISOString(), type: last.type } : null,
        recommendedAction: CLIENT_WORK_RECOMMENDED_ACTIONS[r.type],
        status,
        task: r.task,
        crmEvent: r.crmEventId ? (crmBy.get(r.crmEventId) ?? null) : null,
        sourceNote:
          r.category === 'POSITIVE'
            ? (POSITIVE_SOURCE_NOTES[r.type as keyof typeof POSITIVE_SOURCE_NOTES] ?? null)
            : null,
      };
    });
  }

  private async loadForAction(ctx: AccessContext, id: string) {
    const row = await this.prisma.clientWorkEvent.findUnique({
      where: { id },
      include: EVENT_INCLUDE,
    });
    if (!row) throw AppException.notFound('Событие не найдено');
    // Объект вне области неотличим от несуществующего (404).
    const scope = await this.policy
      .assertChild(ctx, row.childId, P.CLIENT_WORK_MANAGE)
      .catch(() => {
        throw AppException.notFound('Событие не найдено');
      });
    if (
      !ctx.canAccess(P.CLIENT_WORK_MANAGE, {
        organizationId: row.organizationId,
        branchId: row.branchId,
      }) &&
      !ctx.canAccess(P.CLIENT_WORK_MANAGE, { organizationId: row.organizationId })
    )
      throw AppException.forbidden();
    return { row, scope };
  }

  private async viewOne(id: string) {
    const row = await this.prisma.clientWorkEvent.findUniqueOrThrow({
      where: { id },
      include: EVENT_INCLUDE,
    });
    return (await this.views([row]))[0]!;
  }

  // ---------------------------------------------------------------------------
  // Действия в строке события
  // ---------------------------------------------------------------------------

  /** Результат контакта по событию: запись `child_contacts` + закрытие задачи и события (одна транзакция). */
  async complete(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: CompleteEventDto,
    client: ClientInfo,
  ): Promise<ClientWorkEventActionResult> {
    const { row } = await this.loadForAction(ctx, id);
    if (eventStatus(row) !== 'OPEN') throw AppException.conflict('Событие уже закрыто');
    const contactedAt = new Date(dto.contactedAt);
    if (Number.isNaN(contactedAt.getTime()) || contactedAt.getTime() > Date.now() + 60_000)
      throw AppException.badRequest('Дата контакта не может быть в будущем');
    await this.prisma.$transaction(async (tx) => {
      const contact = await tx.childContact.create({
        data: {
          childId: row.childId,
          branchId: row.branchId,
          adminUserId: user.id,
          contactedAt,
          type: dto.type,
          result: dto.result.trim(),
          comment: dto.comment?.trim() || null,
          nextAction: dto.nextAction?.trim() || null,
          nextActionAt: dto.nextActionAt ? new Date(`${dto.nextActionAt}T00:00:00Z`) : null,
        },
      });
      const closed = await tx.clientWorkEvent.updateMany({
        where: { id, closedAt: null },
        data: {
          closedAt: new Date(),
          closedById: user.id,
          closeKind: 'DONE',
          contactId: contact.id,
        },
      });
      if (closed.count === 0) throw AppException.conflict('Событие уже закрыто');
      if (row.taskId)
        await this.systemTasks.close(
          row.dedupeKey,
          'Контакт зафиксирован в «Моей базе»',
          user.id,
          tx,
        );
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'client_work.event_completed',
          entityType: 'Child',
          entityId: row.childId,
          organizationId: row.organizationId,
          branchId: row.branchId,
          data: { eventId: id, type: row.type, contactId: contact.id, taskId: row.taskId },
          client,
        },
        tx,
      );
    });
    return { event: await this.viewOne(id), message: null };
  }

  /** Скрыть позитивный повод без поздравления. Забота закрывается только результатом контакта. */
  async dismiss(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    const { row } = await this.loadForAction(ctx, id);
    if (row.category !== 'POSITIVE')
      throw AppException.badRequest('Скрыть можно только позитивный повод');
    await this.prisma.$transaction(async (tx) => {
      const n = await tx.clientWorkEvent.updateMany({
        where: { id, closedAt: null },
        data: { closedAt: new Date(), closedById: user.id, closeKind: 'DISMISSED' },
      });
      if (n.count === 0) throw AppException.conflict('Событие уже закрыто');
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'client_work.event_dismissed',
          entityType: 'Child',
          entityId: row.childId,
          organizationId: row.organizationId,
          branchId: row.branchId,
          data: { eventId: id, type: row.type },
          client,
        },
        tx,
      );
    });
    return { event: await this.viewOne(id), message: null };
  }

  /**
   * «Поздравить» (ТЗ 2.4.2, 2.4.5) — действие CRM B12. Событие закрывается только если CRM подтвердила
   * отправку (SENT); при NOT_CONNECTED/ошибке остаётся открытым, результат показывается честно.
   */
  async congratulate(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: EventCrmActionDto,
    client: ClientInfo,
  ): Promise<ClientWorkEventActionResult> {
    const { row } = await this.loadForAction(ctx, id);
    if (row.category !== 'POSITIVE')
      throw AppException.badRequest('Поздравить можно только по позитивному поводу');
    if (eventStatus(row) !== 'OPEN') throw AppException.conflict('Событие уже закрыто');
    const res = await this.crmActions.act(
      ctx,
      user,
      row.childId,
      'CONGRATULATE',
      {
        requestKey: dto.requestKey,
        parentId: dto.parentId,
        branchId: row.branchId,
        comment: dto.comment ?? CLIENT_WORK_EVENT_TYPE_LABELS[row.type],
      },
      client,
    );
    await this.prisma.$transaction(async (tx) => {
      await tx.clientWorkEvent.update({ where: { id }, data: { crmEventId: res.event.id } });
      if (res.event.status === 'SENT')
        await tx.clientWorkEvent.updateMany({
          where: { id, closedAt: null },
          data: { closedAt: new Date(), closedById: user.id, closeKind: 'DONE' },
        });
    });
    return { event: await this.viewOne(id), message: res.message };
  }

  /**
   * Стандартный вопрос NPS по завершённому событию плановой заботы (ТЗ 2.4.2) — только через CRM (B12):
   * без подключения событие outbox сохраняется со статусом NOT_CONNECTED, «отправлено» не показывается.
   * Один опрос на событие (dedupe). Автоматическая рассылка не включается (Q-CRM-02).
   */
  async npsSurvey(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: EventCrmActionDto,
    client: ClientInfo,
  ): Promise<ClientWorkEventActionResult> {
    const { row } = await this.loadForAction(ctx, id);
    if (row.category !== 'CARE' || eventStatus(row) !== 'DONE')
      throw AppException.badRequest('Опрос NPS — только по завершённому событию плановой заботы');
    if (dto.parentId) {
      const rel = await this.prisma.childParentRelation.findFirst({
        where: { childId: row.childId, parentId: dto.parentId },
        select: { parentId: true },
      });
      if (!rel) throw AppException.badRequest('Родитель не связан с ребёнком');
    }
    const { event, created } = await this.prisma.$transaction(async (tx) => {
      const r = await this.outbox.enqueue(tx, {
        organizationId: row.organizationId,
        branchId: row.branchId,
        kind: 'NPS_SURVEY',
        entityType: 'ClientWorkEvent',
        entityId: row.id,
        childId: row.childId,
        payload: {
          eventId: row.id,
          eventType: row.type,
          parentId: dto.parentId ?? null,
          comment: dto.comment ?? null,
        },
        dedupeKey: `crm:nps:${row.id}`,
        requestedById: user.id,
      });
      if (r.created) {
        await tx.clientWorkEvent.update({ where: { id }, data: { crmEventId: r.event.id } });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'integrations.crm.action_requested',
            entityType: 'Child',
            entityId: row.childId,
            organizationId: row.organizationId,
            branchId: row.branchId,
            data: {
              kind: 'NPS_SURVEY',
              eventId: r.event.id,
              status: r.event.status,
              careEventId: id,
            },
            client,
          },
          tx,
        );
      }
      return r;
    });
    const final =
      created && event.status === 'PENDING' ? await this.outbox.dispatchOne(event.id) : event;
    return { event: await this.viewOne(id), message: crmMessage(final) };
  }

  // ---------------------------------------------------------------------------
  // NPS
  // ---------------------------------------------------------------------------

  private npsView(
    r: Prisma.NpsResponseGetPayload<object>,
    users: Map<string, { id: string; fullName: string }>,
  ): NpsResponseView {
    return {
      id: r.id,
      childId: r.childId,
      parentId: r.parentId,
      trigger: r.trigger,
      eventId: r.eventId,
      score: r.score,
      comment: r.comment,
      source: r.source,
      recordedBy: r.recordedById ? (users.get(r.recordedById) ?? null) : null,
      recordedAt: r.recordedAt.toISOString(),
    };
  }

  async listNps(ctx: AccessContext, childId: string): Promise<NpsResponseView[]> {
    await this.policy.assertChild(ctx, childId, P.CLIENT_WORK_MANAGE);
    const rows = await this.prisma.npsResponse.findMany({
      where: { childId },
      orderBy: { recordedAt: 'desc' },
      take: 100,
    });
    const ids = [...new Set(rows.map((r) => r.recordedById).filter((x): x is string => !!x))];
    const users = new Map(
      (
        await this.prisma.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, fullName: true },
        })
      ).map((u) => [u.id, u]),
    );
    return rows.map((r) => this.npsView(r, users));
  }

  /** Ответ NPS 0–10 + комментарий (ручной ввод). Хорошая оценка (≥ порога) → позитивный повод. */
  async recordNps(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    dto: NpsDto,
    client: ClientInfo,
  ): Promise<NpsResponseView> {
    const scope = await this.policy.assertChild(ctx, childId, P.CLIENT_WORK_MANAGE);
    const existing = await this.prisma.npsResponse.findUnique({
      where: { requestKey: dto.requestKey },
    });
    if (existing) {
      if (existing.childId !== childId)
        throw new AppException(
          'IDEMPOTENCY_KEY_REUSED',
          'Ключ запроса уже использован',
          HttpStatus.CONFLICT,
        );
      return (await this.listNps(ctx, childId)).find((n) => n.id === existing.id)!;
    }
    let trigger: 'CARE_EVENT' | 'OTHER' = 'OTHER';
    let eventBranchId: string | null = null;
    if (dto.eventId) {
      const ev = await this.prisma.clientWorkEvent.findFirst({
        where: { id: dto.eventId, childId },
        include: { task: { select: { status: true } } },
      });
      if (!ev || ev.category !== 'CARE')
        throw AppException.badRequest('Событие плановой заботы не найдено у этого ребёнка');
      if (eventStatus(ev) !== 'DONE')
        throw AppException.badRequest('NPS вносится по завершённому событию плановой заботы');
      trigger = 'CARE_EVENT';
      eventBranchId = ev.branchId;
    }
    if (dto.parentId) {
      const rel = await this.prisma.childParentRelation.findFirst({
        where: { childId, parentId: dto.parentId },
        select: { parentId: true },
      });
      if (!rel) throw AppException.badRequest('Родитель не связан с ребёнком');
    }
    const st = await this.settings.get(scope.organizationId);
    const row = await this.prisma.$transaction(async (tx) => {
      const nps = await tx.npsResponse.create({
        data: {
          organizationId: scope.organizationId,
          childId,
          parentId: dto.parentId ?? null,
          trigger,
          eventId: dto.eventId ?? null,
          score: dto.score,
          comment: dto.comment?.trim() || null,
          source: 'MANUAL',
          requestKey: dto.requestKey,
          recordedById: user.id,
        },
      });
      if (isGoodNps(dto.score, st.npsPositiveThreshold)) {
        const resp = await tx.childResponsibleAdmin.findFirst({
          where: { childId, validTo: null },
          orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
          select: { userId: true, branchId: true },
        });
        if (resp)
          await tx.clientWorkEvent.createMany({
            data: [
              {
                organizationId: scope.organizationId,
                branchId: eventBranchId ?? resp.branchId,
                childId,
                category: 'POSITIVE',
                type: 'POSITIVE_NPS',
                periodKey: nps.id,
                dedupeKey: eventDedupeKey('POSITIVE_NPS', childId, nps.id),
                occasionOn: new Date(`${todayAlmaty()}T00:00:00Z`),
                detail: `Оценка ${dto.score}`,
                sourceId: nps.id,
                responsibleUserId: resp.userId,
              },
            ],
            skipDuplicates: true,
          });
      }
      // Комментарий родителя в журнал не пишется (свободный текст о семье).
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'client_work.nps_recorded',
          entityType: 'Child',
          entityId: childId,
          organizationId: scope.organizationId,
          branchId: eventBranchId ?? scope.branchIds[0] ?? null,
          data: { npsId: nps.id, score: dto.score, trigger, eventId: dto.eventId ?? null },
          client,
        },
        tx,
      );
      return nps;
    });
    const users = new Map([[user.id, { id: user.id, fullName: user.fullName }]]);
    return this.npsView(row, users);
  }
}
