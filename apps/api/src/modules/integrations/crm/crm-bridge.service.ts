import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { CrmOutboxService } from './crm-outbox.service.js';
import { isConnectionUsable, primaryProvidersOf } from './crm-adapter.registry.js';
import { firstSaleKey, scheduleEventKey } from './dedupe.js';

/** Окно просмотра источников: события старше не переносятся (без «лавины» при первом запуске). */
const LOOKBACK_DAYS = 7;
const BATCH = 500;

interface Candidate {
  organizationId: string;
  branchId: string | null;
  kind: string;
  entityType: string;
  entityId: string | null;
  childId: string | null;
  payload: Record<string, unknown>;
  dedupeKey: string;
}

/**
 * Перенос фактов учёта в outbox CRM (ТЗ 2.4.4: запись на пробное, посещение, обратная связь тренера,
 * первая продажа). Подписка на существующие журналы без изменения их поведения:
 *  - `schedule_outbox_events` (TRIAL_BOOKED, TRIAL_FEEDBACK_SAVED, ATTENDANCE_MARKED/CORRECTED по
 *    ребёнку с записью на пробное в этом занятии) — `consumed_at` не трогается;
 *  - `service_sales` с классификацией FIRST_SALE (ТЗ 2.1.10) у детей с записью на пробное.
 * Идемпотентно: dedupe_key от ID источника, вставка `ON CONFLICT DO NOTHING`.
 */
@Injectable()
export class CrmBridgeService {
  private readonly logger = new Logger(CrmBridgeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: CrmOutboxService,
  ) {}

  async run(now = new Date()): Promise<{ created: number }> {
    const since = new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000);
    const candidates = [
      ...(await this.scheduleCandidates(since)),
      ...(await this.saleCandidates(since)),
    ];
    if (candidates.length === 0) return { created: 0 };

    const orgIds = [...new Set(candidates.map((c) => c.organizationId))];
    const primaries = await primaryProvidersOf(this.prisma, orgIds);
    const connections = await this.prisma.integrationConnection.findMany({
      where: { organizationId: { in: orgIds }, provider: { in: ['AMOCRM', 'BITRIX24'] } },
      select: {
        organizationId: true,
        provider: true,
        status: true,
        credentialsEncrypted: true,
        baseUrl: true,
      },
    });
    const usable = new Set(
      connections
        .filter((c) => c.provider === primaries.get(c.organizationId) && isConnectionUsable(c))
        .map((c) => c.organizationId),
    );
    const providerOf = (orgId: string): 'AMOCRM' | 'BITRIX24' => {
      const p = primaries.get(orgId);
      return p === 'BITRIX24' ? 'BITRIX24' : 'AMOCRM';
    };

    const created = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.integrationOutboxEvent.createManyAndReturn({
        data: candidates.map((c) => ({
          organizationId: c.organizationId,
          branchId: c.branchId,
          provider: providerOf(c.organizationId),
          kind: c.kind,
          entityType: c.entityType,
          entityId: c.entityId,
          childId: c.childId,
          payload: c.payload as Prisma.InputJsonValue,
          dedupeKey: c.dedupeKey,
          status: usable.has(c.organizationId) ? ('PENDING' as const) : ('NOT_CONNECTED' as const),
          lastError: usable.has(c.organizationId) ? null : 'Интеграция не подключена',
        })),
        skipDuplicates: true,
      });
      for (const row of rows)
        await this.outbox.log(tx, {
          organizationId: row.organizationId,
          branchId: row.branchId,
          provider: row.provider,
          action: 'EVENT_QUEUED',
          kind: row.kind,
          status: row.status,
          error: row.lastError,
          outboxEventId: row.id,
        });
      return rows.length;
    });
    if (created > 0) this.logger.log({ created }, 'События учёта поставлены в очередь CRM');
    return { created };
  }

  private async scheduleCandidates(since: Date): Promise<Candidate[]> {
    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        organization_id: string;
        branch_id: string;
        kind: string;
        child_id: string;
        lesson_id: string | null;
        payload: Record<string, unknown>;
        booking_id: string | null;
        lesson_date: Date | null;
      }[]
    >`
      SELECT e.id, e.organization_id, e.branch_id, e.kind, e.child_id, e.lesson_id, e.payload,
             tb.id AS booking_id, l.date AS lesson_date
        FROM schedule_outbox_events e
        LEFT JOIN lessons l ON l.id = e.lesson_id
        LEFT JOIN LATERAL (
          SELECT b.id FROM trial_bookings b
           WHERE b.lesson_id = e.lesson_id AND b.child_id = e.child_id AND b.status <> 'CANCELLED'
           ORDER BY b.created_at DESC LIMIT 1
        ) tb ON TRUE
       WHERE e.created_at >= ${since}
         AND e.child_id IS NOT NULL
         AND (e.kind IN ('TRIAL_BOOKED', 'TRIAL_FEEDBACK_SAVED')
              OR (e.kind IN ('ATTENDANCE_MARKED', 'ATTENDANCE_CORRECTED') AND tb.id IS NOT NULL))
         AND NOT EXISTS (
           SELECT 1 FROM integration_outbox_events i WHERE i.dedupe_key = 'crm:sched:' || e.id::text
         )
       ORDER BY e.created_at
       LIMIT ${BATCH}`;
    return rows.map((r) => {
      const p = r.payload ?? {};
      const bookingId = (typeof p.bookingId === 'string' ? p.bookingId : null) ?? r.booking_id;
      const lessonDate = r.lesson_date ? r.lesson_date.toISOString().slice(0, 10) : null;
      const base = { bookingId, lessonId: r.lesson_id, lessonDate };
      const kind =
        r.kind === 'TRIAL_BOOKED'
          ? 'TRIAL_BOOKED'
          : r.kind === 'TRIAL_FEEDBACK_SAVED'
            ? 'TRIAL_FEEDBACK'
            : 'TRIAL_ATTENDANCE';
      const payload: Record<string, unknown> =
        kind === 'TRIAL_BOOKED'
          ? { ...base, attempt: p.attempt ?? null }
          : kind === 'TRIAL_FEEDBACK'
            ? { ...base, version: p.version ?? null }
            : { ...base, attendanceStatus: p.to ?? null, previousStatus: p.from ?? null };
      return {
        organizationId: r.organization_id,
        branchId: r.branch_id,
        kind,
        entityType: 'TrialBooking',
        entityId: bookingId,
        childId: r.child_id,
        payload: { ...payload, source: 'schedule_outbox', sourceEventId: r.id },
        dedupeKey: scheduleEventKey(r.id),
      };
    });
  }

  private async saleCandidates(since: Date): Promise<Candidate[]> {
    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        service_id: string;
        child_id: string;
        organization_id: string;
        branch_id: string | null;
        sold_at: Date;
      }[]
    >`
      SELECT s.id, s.service_id, s.child_id, c.organization_id, COALESCE(s.branch_id, cs.branch_id) AS branch_id, s.sold_at
        FROM service_sales s
        JOIN children c ON c.id = s.child_id
        JOIN child_services cs ON cs.id = s.service_id
       WHERE s.sale_type = 'FIRST_SALE'
         AND s.sold_at >= ${since}
         AND EXISTS (SELECT 1 FROM trial_bookings b WHERE b.child_id = s.child_id)
         AND NOT EXISTS (
           SELECT 1 FROM integration_outbox_events i WHERE i.dedupe_key = 'crm:sale:' || s.id::text || ':first'
         )
       ORDER BY s.sold_at
       LIMIT ${BATCH}`;
    return rows.map((r) => ({
      organizationId: r.organization_id,
      branchId: r.branch_id,
      kind: 'FIRST_SALE',
      entityType: 'ServiceSale',
      entityId: r.id,
      childId: r.child_id,
      payload: {
        saleId: r.id,
        serviceId: r.service_id,
        saleType: 'FIRST_SALE',
        soldAt: r.sold_at.toISOString(),
        source: 'service_sales',
      },
      dedupeKey: firstSaleKey(r.id),
    }));
  }
}
