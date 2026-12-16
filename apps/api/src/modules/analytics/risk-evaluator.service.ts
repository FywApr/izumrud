import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  SLA_RUNNING_STATUSES,
  type RiskReason,
  type RiskReasonView,
  type RiskSettingsView,
} from '@izumrud/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { ClientWorkService } from '../children-parents/client-work/client-work.service.js';
import { validClearanceWhere } from '../children-parents/shared/medical.js';
import { parseDateOnly } from '../children-parents/shared/normalize.js';
import { monthStart } from '../finance/domain/billing.js';
import { D, money, ZERO } from '../finance/domain/money.js';
import { today } from '../finance/finance-core.js';
import { AnalyticsSettingsService } from './analytics-settings.service.js';
import { isLowAttendance, lowAttendanceDetail } from './domain/risk-rules.js';
import { uuidList } from './sql-fragments.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const CHUNK = 1000;

/** Порядок причин: как в `ClientWorkService.risk()`, новые правила ТЗ 2.4.2 — в конце. */
const ORDER: RiskReason[] = [
  'CONSECUTIVE_ABSENCES',
  'NO_ATTENDANCE_DAYS',
  'WORK_STATUS_RISK',
  'OVERDUE_TASK',
  'UNPAID_CHARGES',
  'OVERDUE_PROMISED_PAYMENT',
  'LOW_ATTENDANCE',
  'NO_MEDICAL_CLEARANCE',
];

export interface EvaluateOptions {
  /** Вычислять только эти причины (по умолчанию все). */
  only?: readonly RiskReason[];
  now?: Date;
}

/**
 * Пакетная оценка зоны риска (ТЗ 2.4.2) для списков («Моя база», B10) и ежедневных снимков (B7):
 * set-based запросы по пачке детей — число запросов не зависит от числа детей (нет N+1).
 *
 * Поведение по умолчанию совпадает с `ClientWorkService.risk()`: правила Замечаний 30.11 (ADR-051)
 * — пропуски подряд, нет посещений N дней (если порог задан), рабочий статус «риск», просроченная
 * задача, неоплаченные начисления с дня проверки, просроченная обещанная дата оплаты. Правила ТЗ 2.4.2
 * LOW_ATTENDANCE и NO_MEDICAL_CLEARANCE вычисляются ТОЛЬКО при включённых флагах организации
 * (по умолчанию выключены, Q-ADM-02). Вызывающий код отвечает за проверку доступа к детям: сервис
 * ограничивает выборку организацией, но не областью филиалов пользователя.
 */
@Injectable()
export class RiskEvaluatorService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clientWork: ClientWorkService,
    private readonly settings: AnalyticsSettingsService,
  ) {}

  /** Подключение новых источников к карточке ребёнка (`ClientWorkService.risk()`), под флагами. */
  onModuleInit() {
    for (const reason of ['LOW_ATTENDANCE', 'NO_MEDICAL_CLEARANCE'] as const) {
      this.clientWork.registerRiskSource(reason, async (childId) => {
        const child = await this.prisma.child.findUnique({
          where: { id: childId },
          select: { organizationId: true },
        });
        if (!child) return null;
        const map = await this.evaluate(child.organizationId, [childId], { only: [reason] });
        return map.get(childId)?.find((r) => r.reason === reason) ?? null;
      });
    }
  }

  async evaluate(
    organizationId: string,
    childIds: readonly string[],
    options: EvaluateOptions = {},
  ): Promise<Map<string, RiskReasonView[]>> {
    const out = new Map<string, RiskReasonView[]>();
    const unique = [...new Set(childIds)];
    if (unique.length === 0) return out;
    const [riskSettings, flags] = await Promise.all([
      this.clientWork.riskSettings(organizationId),
      this.settings.get(organizationId),
    ]);
    const now = options.now ?? new Date();
    const want = (r: RiskReason) => !options.only || options.only.includes(r);
    for (let i = 0; i < unique.length; i += CHUNK) {
      const chunkIds = unique.slice(i, i + CHUNK);
      // Только дети этой организации.
      const own = await this.prisma.child.findMany({
        where: { id: { in: chunkIds }, organizationId },
        select: { id: true, status: true },
      });
      const ids = own.map((c) => c.id);
      if (ids.length === 0) continue;
      const found = new Map<string, Map<RiskReason, RiskReasonView>>();
      const put = (childId: string, v: RiskReasonView) => {
        const m = found.get(childId) ?? new Map<RiskReason, RiskReasonView>();
        m.set(v.reason, v);
        found.set(childId, m);
      };
      const run: Promise<void>[] = [];
      if (want('CONSECUTIVE_ABSENCES') && riskSettings.consecutiveAbsences !== null)
        run.push(this.consecutiveAbsences(ids, riskSettings.consecutiveAbsences, now, put));
      if (want('NO_ATTENDANCE_DAYS') && riskSettings.noAttendanceDays !== null)
        run.push(this.noAttendanceDays(ids, riskSettings.noAttendanceDays, now, put));
      if (want('WORK_STATUS_RISK')) run.push(this.workStatus(ids, put));
      if (want('OVERDUE_TASK')) run.push(this.overdueTasks(ids, now, put));
      if (want('UNPAID_CHARGES') || want('OVERDUE_PROMISED_PAYMENT'))
        run.push(this.finance(ids, riskSettings.unpaidCheckDayOfMonth, now, options.only, put));
      if (want('LOW_ATTENDANCE') && flags.lowAttendanceRiskEnabled)
        run.push(
          this.lowAttendance(
            own.filter((c) => c.status === 'ACTIVE').map((c) => c.id),
            riskSettings,
            now,
            put,
          ),
        );
      if (want('NO_MEDICAL_CLEARANCE') && flags.noMedicalClearanceRiskEnabled)
        run.push(
          this.noClearance(
            own.filter((c) => c.status === 'ACTIVE').map((c) => c.id),
            now,
            put,
          ),
        );
      await Promise.all(run);
      for (const id of ids) {
        const m = found.get(id);
        out.set(id, m ? ORDER.filter((r) => m.has(r)).map((r) => m.get(r) as RiskReasonView) : []);
      }
    }
    return out;
  }

  private async consecutiveAbsences(
    ids: string[],
    n: number,
    now: Date,
    put: (id: string, v: RiskReasonView) => void,
  ) {
    const rows = await this.prisma.$queryRaw<{ child_id: string; status: string }[]>`
      SELECT t.child_id, t.status::text AS status FROM (
        SELECT am.child_id, am.status,
          row_number() OVER (PARTITION BY am.child_id ORDER BY l.starts_at DESC) AS rn
        FROM attendance_marks am JOIN lessons l ON l.id = am.lesson_id
        WHERE am.child_id IN (${uuidList(ids)}) AND l.status = 'SCHEDULED' AND l.starts_at <= ${now}
      ) t WHERE t.rn <= ${n}`;
    const byChild = new Map<string, string[]>();
    for (const r of rows) byChild.set(r.child_id, [...(byChild.get(r.child_id) ?? []), r.status]);
    for (const [id, list] of byChild)
      if (list.length === n && list.every((s) => s === 'ABSENT'))
        put(id, { reason: 'CONSECUTIVE_ABSENCES', detail: `${n} подряд` });
  }

  private async noAttendanceDays(
    ids: string[],
    days: number,
    now: Date,
    put: (id: string, v: RiskReasonView) => void,
  ) {
    const startedBefore = parseDateOnly(today(now));
    startedBefore.setUTCDate(startedBefore.getUTCDate() - days);
    const active = await this.prisma.childService.findMany({
      where: { childId: { in: ids }, status: 'ACTIVE', startDate: { lte: startedBefore } },
      select: { childId: true },
      distinct: ['childId'],
    });
    if (active.length === 0) return;
    const activeIds = active.map((a) => a.childId);
    const last = await this.prisma.$queryRaw<{ child_id: string; last_at: Date }[]>`
      SELECT am.child_id, MAX(l.starts_at) AS last_at
      FROM attendance_marks am JOIN lessons l ON l.id = am.lesson_id
      WHERE am.child_id IN (${uuidList(activeIds)}) AND am.status = 'PRESENT'
      GROUP BY am.child_id`;
    const lastBy = new Map(last.map((r) => [r.child_id, r.last_at]));
    const cutoff = new Date(now.getTime() - days * DAY_MS);
    for (const id of activeIds) {
      const at = lastBy.get(id);
      if (!at || at < cutoff)
        put(id, {
          reason: 'NO_ATTENDANCE_DAYS',
          detail: at ? `нет посещений более ${days} дн.` : 'посещений не было',
        });
    }
  }

  private async workStatus(ids: string[], put: (id: string, v: RiskReasonView) => void) {
    const rows = await this.prisma.childWorkStatus.findMany({
      where: { childId: { in: ids } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      distinct: ['childId'],
      select: { childId: true, definition: { select: { name: true, countsAsRisk: true } } },
    });
    for (const r of rows)
      if (r.definition.countsAsRisk)
        put(r.childId, { reason: 'WORK_STATUS_RISK', detail: r.definition.name });
  }

  private async overdueTasks(
    ids: string[],
    now: Date,
    put: (id: string, v: RiskReasonView) => void,
  ) {
    const rows = await this.prisma.task.findMany({
      where: {
        childId: { in: ids },
        status: { in: [...SLA_RUNNING_STATUSES] },
        dueAt: { lt: now },
      },
      orderBy: { number: 'asc' },
      select: { childId: true, number: true },
    });
    const byChild = new Map<string, string[]>();
    for (const r of rows)
      if (r.childId) byChild.set(r.childId, [...(byChild.get(r.childId) ?? []), r.number]);
    for (const [id, nums] of byChild) put(id, { reason: 'OVERDUE_TASK', detail: nums.join(', ') });
  }

  /** Неоплаченные начисления с дня проверки и просроченная обещанная дата (как `DebtorsService`). */
  private async finance(
    ids: string[],
    unpaidDay: number,
    now: Date,
    only: readonly RiskReason[] | undefined,
    put: (id: string, v: RiskReasonView) => void,
  ) {
    const rows = await this.prisma.$queryRaw<
      { child_id: string; number: string; period: Date; remaining: Prisma.Decimal }[]
    >`
      SELECT c.child_id, c.number, c.period,
        GREATEST(c.amount + COALESCE(adj.s, 0) - COALESCE(al.s, 0), 0) AS remaining
      FROM charges c
      LEFT JOIN LATERAL (SELECT SUM(ca.amount) AS s FROM charge_adjustments ca WHERE ca.charge_id = c.id) adj ON true
      LEFT JOIN LATERAL (SELECT SUM(pa.amount) AS s FROM payment_allocations pa
        WHERE pa.charge_id = c.id AND pa.revoked_at IS NULL) al ON true
      WHERE c.child_id IN (${uuidList(ids)})
      ORDER BY c.period ASC, c.accrual_date ASC, c.number ASC`;
    const todayIso = today(now);
    const day = Number(todayIso.slice(8, 10));
    const month = monthStart(todayIso);
    const debt = new Map<string, Prisma.Decimal>();
    const overdue = new Map<string, { sum: Prisma.Decimal; numbers: string[] }>();
    for (const r of rows) {
      if (!r.remaining.gt(0)) continue;
      debt.set(r.child_id, D(debt.get(r.child_id)).add(r.remaining));
      const period = r.period.toISOString().slice(0, 10);
      if (period < month || (period === month && day >= unpaidDay)) {
        const o = overdue.get(r.child_id) ?? { sum: ZERO, numbers: [] };
        o.sum = o.sum.add(r.remaining);
        o.numbers.push(r.number);
        overdue.set(r.child_id, o);
      }
    }
    if (!only || only.includes('UNPAID_CHARGES'))
      for (const [id, o] of overdue)
        put(id, {
          reason: 'UNPAID_CHARGES',
          detail: `${money(o.sum)} ₸ · ${o.numbers.join(', ')}`,
        });
    if (!only || only.includes('OVERDUE_PROMISED_PAYMENT')) {
      const contacts = await this.prisma.childContact.findMany({
        where: { childId: { in: ids }, promisedPaymentOn: { not: null } },
        orderBy: { contactedAt: 'desc' },
        distinct: ['childId'],
        select: { childId: true, promisedPaymentOn: true },
      });
      for (const c of contacts) {
        const promised = c.promisedPaymentOn?.toISOString().slice(0, 10);
        const owed = debt.get(c.childId);
        if (promised && promised < todayIso && owed && owed.gt(0))
          put(c.childId, {
            reason: 'OVERDUE_PROMISED_PAYMENT',
            detail: `Обещано до ${promised}; долг ${money(owed)} ₸`,
          });
      }
    }
  }

  /**
   * ТЗ 2.4.2: посещаемость ниже порога за окно (по умолчанию 70 % за 30 дней). Знаменатель — отметки
   * на проведённых занятиях (статус SCHEDULED, начавшихся в окне); праздники (статус HOLIDAY и даты
   * школьных праздников) и отменённые школой занятия не входят; пробные занятия не входят.
   * Только действующие клиенты (ACTIVE) с хотя бы одним проведённым занятием.
   */
  private async lowAttendance(
    ids: string[],
    s: RiskSettingsView,
    now: Date,
    put: (id: string, v: RiskReasonView) => void,
  ) {
    if (ids.length === 0) return;
    const since = new Date(now.getTime() - s.attendanceWindowDays * DAY_MS);
    const rows = await this.prisma.$queryRaw<
      { child_id: string; total: bigint; present: bigint }[]
    >`
      SELECT am.child_id, COUNT(*) AS total, COUNT(*) FILTER (WHERE am.status = 'PRESENT') AS present
      FROM attendance_marks am JOIN lessons l ON l.id = am.lesson_id
      WHERE am.child_id IN (${uuidList(ids)})
        AND l.status = 'SCHEDULED' AND l.kind <> 'TRIAL'
        AND l.starts_at > ${since} AND l.starts_at <= ${now}
        AND NOT EXISTS (SELECT 1 FROM school_holidays h
          WHERE h.organization_id = l.organization_id AND h.date = l.date AND h.archived_at IS NULL)
      GROUP BY am.child_id`;
    for (const r of rows) {
      const counts = { present: Number(r.present), total: Number(r.total) };
      if (isLowAttendance(counts, s.attendanceThresholdPercent))
        put(r.child_id, {
          reason: 'LOW_ATTENDANCE',
          detail: lowAttendanceDetail(counts, s.attendanceWindowDays),
        });
    }
  }

  /** ТЗ 2.4.2: нет действующего медицинского допуска (правило допуска — как `computeMedicalStatus`). */
  private async noClearance(
    ids: string[],
    now: Date,
    put: (id: string, v: RiskReasonView) => void,
  ) {
    if (ids.length === 0) return;
    const valid = await this.prisma.childDocument.findMany({
      where: { childId: { in: ids }, ...validClearanceWhere(today(now)) },
      select: { childId: true },
      distinct: ['childId'],
    });
    const ok = new Set(valid.map((d) => d.childId));
    for (const id of ids)
      if (!ok.has(id)) put(id, { reason: 'NO_MEDICAL_CLEARANCE', detail: null });
  }
}
