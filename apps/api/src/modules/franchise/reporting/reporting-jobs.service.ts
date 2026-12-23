import { Injectable, Logger } from '@nestjs/common';
import { DAY_MS, localDate } from '../../tasks/business-calendar.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { RestrictedModeService } from '../restrictions/restricted-mode.service.js';
import { isoDate } from '../franchise-scope.js';
import {
  completedPeriodStarts,
  dueAtOfDate,
  periodEnd,
  periodicDueDate,
  reminderDue,
  REPORT_TIME_ZONE,
  type PeriodicKind,
} from './report-deadlines.js';
import { ReportingService } from './reporting.service.js';
import {
  activeUserIds,
  franchiseRecipients,
  hqRecipients,
  loadSettings,
  managerUserId,
  OPEN_STATUSES,
} from './reporting-support.js';

export interface DeadlinesResult {
  created: number;
  reminders: number;
  slaNotified: number;
  escalated: number;
  restrictionChanges: number;
  errors: number;
}

/**
 * Задание `franchise-deadlines` (ТЗ 2.5.12, 2.5.18): создание отчётов за завершённые периоды, напоминания
 * за 3 и 1 календарный день, SLA ответа ГО и эскалация, сверка журнала ограниченного режима.
 * Повторный и параллельный запуск безопасен: UNIQUE экземпляра, `dedupe_key` уведомлений (событие истории
 * пишется только когда уведомление реально создано), advisory-блокировка журнала режима.
 * Внешний канал не подключён: уведомления внутренние (IN_APP), доставка во внешние каналы не заявляется.
 */
@Injectable()
export class ReportingJobsService {
  private readonly logger = new Logger(ReportingJobsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly reporting: ReportingService,
    private readonly restricted: RestrictedModeService,
  ) {}

  async runDeadlines(now = new Date()): Promise<DeadlinesResult> {
    const result: DeadlinesResult = {
      created: 0,
      reminders: 0,
      slaNotified: 0,
      escalated: 0,
      restrictionChanges: 0,
      errors: 0,
    };
    const step = async (name: string, fn: () => Promise<void>) => {
      try {
        await fn();
      } catch (error) {
        result.errors++;
        this.logger.error({ err: error }, `franchise-deadlines: шаг «${name}» завершился ошибкой`);
      }
    };
    await step('instances', async () => {
      result.created = await this.generateInstances(now);
    });
    await step('reminders', async () => {
      result.reminders = await this.sendReminders(now, result);
    });
    await step('hq-sla', async () => {
      await this.runHqSla(now, result);
    });
    await step('restrictions', async () => {
      result.restrictionChanges = await this.syncRestrictions(now);
    });
    return result;
  }

  /** Отчёты за завершённые периоды (начавшиеся после подключения франчайзи и создания типа). */
  async generateInstances(now: Date): Promise<number> {
    const [types, profiles] = await Promise.all([
      this.prisma.franchiseReportType.findMany({
        where: { active: true, periodicity: { in: ['MONTHLY', 'QUARTERLY'] } },
      }),
      this.prisma.franchiseProfile.findMany({
        where: { status: 'ACTIVE', organization: { status: 'ACTIVE', type: 'FRANCHISE' } },
        select: { organizationId: true, createdAt: true, responsibleAdminUserId: true },
      }),
    ]);
    const today = localDate(now, REPORT_TIME_ZONE);
    let created = 0;
    for (const profile of profiles) {
      let calendar: Awaited<ReturnType<ReportingService['orgCalendar']>> | null = null;
      for (const type of types) {
        const kind = type.periodicity as PeriodicKind;
        const after = [
          localDate(profile.createdAt, REPORT_TIME_ZONE),
          localDate(type.createdAt, REPORT_TIME_ZONE),
        ]
          .sort()
          .at(-1) as string;
        const starts = completedPeriodStarts(kind, after, today);
        if (starts.length === 0) continue;
        const existing = new Set(
          (
            await this.prisma.franchiseReport.findMany({
              where: { organizationId: profile.organizationId, typeId: type.id },
              select: { periodStart: true },
            })
          ).map((r) => isoDate(r.periodStart)),
        );
        for (const start of starts) {
          if (existing.has(start)) continue;
          calendar ??= await this.reporting.orgCalendar(profile.organizationId);
          const dueDate = periodicDueDate(kind, start, type.dueDay ?? 5, calendar);
          const id = await this.reporting.createInstance({
            organizationId: profile.organizationId,
            type,
            periodStart: start,
            periodEnd: periodEnd(kind, start),
            dueAt: dueAtOfDate(dueDate),
            responsibleUserId: profile.responsibleAdminUserId,
            actorUserId: null,
            now,
          });
          if (id) created++;
        }
      }
    }
    return created;
  }

  /** Напоминания за N календарных суток до срока: одно на отчёт, срок и вид (dedupe_key). */
  async sendReminders(now: Date, result?: DeadlinesResult): Promise<number> {
    const settings = await loadSettings(this.prisma);
    const maxDays = Math.max(...settings.reminderDaysBefore, 0);
    const reports = await this.prisma.franchiseReport.findMany({
      where: {
        status: { in: [...OPEN_STATUSES] },
        dueAt: { gt: now, lte: new Date(now.getTime() + maxDays * DAY_MS) },
      },
      include: { type: { select: { name: true } } },
    });
    let sent = 0;
    for (const r of reports) {
      const days = reminderDue(r.dueAt, r.deadlineSetAt, now, settings.reminderDaysBefore);
      if (days === null) continue;
      try {
        const count = await this.prisma.$transaction(async (tx) => {
          const recipients = await franchiseRecipients(tx, r);
          const n = await this.notifications.notifyUsers(
            recipients,
            {
              organizationId: r.organizationId,
              kind: 'franchise_report_reminder',
              title: `Срок сдачи отчёта через ${days} дн.`,
              body: `«${r.type.name}» за период ${isoDate(r.periodStart)}: срок сдачи — ${localDate(new Date(r.dueAt.getTime() - 1), REPORT_TIME_ZONE)}.`,
              entityType: 'FranchiseReport',
              entityId: r.id,
              link: '/franchise/reports',
              dedupeKey: `fr-remind:${r.id}:${r.dueAt.getTime()}:${days}`,
            },
            tx,
          );
          if (n > 0)
            await tx.franchiseReportEvent.create({
              data: { reportId: r.id, kind: 'REMINDER', data: { daysBefore: days } },
            });
          return n;
        });
        if (count > 0) sent++;
      } catch (error) {
        if (result) result.errors++;
        this.logger.error(
          { err: error, reportId: r.id },
          'franchise-deadlines: напоминание не создано',
        );
      }
    }
    return sent;
  }

  /**
   * Срок ответа ГО: по истечении — уведомление ответственному ГО; ещё через N рабочих дней — руководителю
   * (или настроенному получателю эскалации). Статус отчёта не меняется, франчайзи не ограничивается.
   */
  async runHqSla(now: Date, result?: DeadlinesResult): Promise<void> {
    const settings = await loadSettings(this.prisma);
    const reports = await this.prisma.franchiseReport.findMany({
      where: { status: { in: ['SUBMITTED', 'IN_REVIEW'] }, reviewDueAt: { lte: now } },
      include: { type: { select: { name: true } }, organization: { select: { name: true } } },
    });
    for (const r of reports) {
      const reviewDueAt = r.reviewDueAt as Date;
      try {
        const slaCount = await this.prisma.$transaction(async (tx) => {
          const recipients = await hqRecipients(tx, r, settings);
          const n = await this.notifications.notifyUsers(
            recipients,
            {
              organizationId: r.organizationId,
              kind: 'franchise_report_hq_overdue',
              title: 'Просрочен ответ по отчёту франчайзи',
              body: `«${r.type.name}» — ${r.organization.name}, отправлен ${r.submittedAt?.toISOString().slice(0, 10) ?? ''}. Срок ответа истёк.`,
              entityType: 'FranchiseReport',
              entityId: r.id,
              link: '/franchise/reports',
              dedupeKey: `fr-sla:${r.id}:${reviewDueAt.getTime()}`,
            },
            tx,
          );
          if (n > 0)
            await tx.franchiseReportEvent.create({
              data: { reportId: r.id, kind: 'HQ_SLA_OVERDUE', dueAt: reviewDueAt },
            });
          return n;
        });
        if (slaCount > 0 && result) result.slaNotified++;

        if (r.hqEscalationDueAt && r.hqEscalationDueAt <= now) {
          const escalated = await this.escalate(r, reviewDueAt, settings);
          if (escalated && result) result.escalated++;
        }
      } catch (error) {
        if (result) result.errors++;
        this.logger.error(
          { err: error, reportId: r.id },
          'franchise-deadlines: SLA ГО не обработан',
        );
      }
    }
  }

  private async escalate(
    r: {
      id: string;
      organizationId: string;
      reviewerUserId: string | null;
      type: { name: string };
    },
    reviewDueAt: Date,
    settings: Awaited<ReturnType<typeof loadSettings>>,
  ): Promise<boolean> {
    const responsible = r.reviewerUserId ?? settings.hqDefaultResponsibleUserId;
    const manager = responsible ? await managerUserId(this.prisma, responsible, new Date()) : null;
    const [target] = await activeUserIds(this.prisma, [manager ?? settings.hqEscalationUserId]);
    if (!target) {
      // Руководитель и получатель эскалации не определены (Q-FR-03): фиксируем один раз, уведомление не имитируем.
      const already = await this.prisma.franchiseReportEvent.count({
        where: { reportId: r.id, kind: 'HQ_ESCALATION_NO_TARGET', dueAt: reviewDueAt },
      });
      if (!already)
        await this.prisma.franchiseReportEvent.create({
          data: { reportId: r.id, kind: 'HQ_ESCALATION_NO_TARGET', dueAt: reviewDueAt },
        });
      return false;
    }
    return this.prisma.$transaction(async (tx) => {
      const n = await this.notifications.notifyUsers(
        [target],
        {
          organizationId: r.organizationId,
          kind: 'franchise_report_hq_escalated',
          title: 'Эскалация: не отвечено по отчёту франчайзи',
          body: `«${r.type.name}»: срок ответа головного офиса истёк, ответа нет.`,
          entityType: 'FranchiseReport',
          entityId: r.id,
          link: '/franchise/reports',
          dedupeKey: `fr-esc:${r.id}:${reviewDueAt.getTime()}`,
        },
        tx,
      );
      if (n > 0)
        await tx.franchiseReportEvent.create({
          data: {
            reportId: r.id,
            kind: 'HQ_ESCALATED',
            dueAt: reviewDueAt,
            data: { toUserId: target },
          },
        });
      return n > 0;
    });
  }

  /** Сверка журнала ограниченного режима с вычисленным состоянием (включение по просрочке, истечение снятия). */
  async syncRestrictions(now: Date): Promise<number> {
    const [overdue, journaled] = await Promise.all([
      this.prisma.franchiseReport.findMany({
        where: { mandatory: true, status: { in: [...OPEN_STATUSES] }, dueAt: { lte: now } },
        distinct: ['organizationId'],
        select: { organizationId: true },
      }),
      this.prisma.franchiseRestrictionEvent.findMany({
        where: { kind: { in: ['ENABLED', 'DISABLED'] } },
        distinct: ['organizationId'],
        select: { organizationId: true },
      }),
    ]);
    const orgs = new Set([...overdue, ...journaled].map((o) => o.organizationId));
    let changes = 0;
    for (const organizationId of orgs) {
      const changed = await this.prisma.$transaction((tx) =>
        this.restricted.syncJournal(tx, organizationId, now),
      );
      if (changed) changes++;
    }
    return changes;
  }
}
