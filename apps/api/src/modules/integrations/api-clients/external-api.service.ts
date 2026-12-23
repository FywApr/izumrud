import { Injectable } from '@nestjs/common';
import type {
  ExternalChange,
  ExternalChild,
  ExternalContact,
  ExternalPage,
  ExternalPayment,
  ExternalRefund,
  ExternalTrial,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { decodeCursor, encodeCursor } from './api-token.js';
import type { ExternalChangesQueryDto, ExternalListQueryDto } from './api-clients.dto.js';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 200;

function limitOf(raw: number | undefined): number {
  if (raw === undefined) return DEFAULT_LIMIT;
  if (!Number.isInteger(raw) || raw < 1 || raw > MAX_LIMIT)
    throw AppException.validation([
      { field: 'limit', messages: [`Допустимо от 1 до ${MAX_LIMIT}`] },
    ]);
  return raw;
}

const iso = (d: Date) => d.toISOString();
const day = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Курсор списков — id последней записи (keyset по `id`, полный порядок). Полный проход со снимком не пропускает
 * записи, существовавшие на старте; запись, созданная/изменённая во время прохода (в т.ч. с меньшим id при
 * неупорядоченном commit), попадёт в ленту `/external/changes` по `updated_at` — инкрементальная синхронизация
 * должна идти через неё.
 */
function idCursor(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(raw))
    throw AppException.validation([{ field: 'cursor', messages: ['Недопустимый курсор'] }]);
  return raw;
}

function page<T extends { id: string }>(rows: T[], limit: number): ExternalPage<T> {
  const items = rows.slice(0, limit);
  return {
    items,
    nextCursor: rows.length > limit ? (items[items.length - 1] as T).id : null,
  };
}

const CHILD_SELECT = {
  id: true,
  code: true,
  lastName: true,
  firstName: true,
  middleName: true,
  birthDate: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  branches: { select: { branchId: true } },
} satisfies Prisma.ChildSelect;
const toChild = (c: Prisma.ChildGetPayload<{ select: typeof CHILD_SELECT }>): ExternalChild => ({
  id: c.id,
  code: c.code,
  lastName: c.lastName,
  firstName: c.firstName,
  middleName: c.middleName,
  birthDate: day(c.birthDate),
  status: c.status,
  branchIds: c.branches.map((b) => b.branchId),
  createdAt: iso(c.createdAt),
  updatedAt: iso(c.updatedAt),
});

const CONTACT_SELECT = {
  id: true,
  lastName: true,
  firstName: true,
  middleName: true,
  phone: true,
  whatsappPhone: true,
  email: true,
  createdAt: true,
  updatedAt: true,
  children: { select: { childId: true, relationshipType: true, isPrimaryContact: true } },
} satisfies Prisma.ParentSelect;
const toContact = (
  p: Prisma.ParentGetPayload<{ select: typeof CONTACT_SELECT }>,
): ExternalContact => ({
  id: p.id,
  lastName: p.lastName,
  firstName: p.firstName,
  middleName: p.middleName,
  phone: p.phone,
  whatsappPhone: p.whatsappPhone,
  email: p.email,
  children: p.children,
  createdAt: iso(p.createdAt),
  updatedAt: iso(p.updatedAt),
});

const TRIAL_SELECT = {
  id: true,
  childId: true,
  branchId: true,
  groupId: true,
  status: true,
  attempt: true,
  createdAt: true,
  updatedAt: true,
  lesson: { select: { date: true } },
} satisfies Prisma.TrialBookingSelect;
const toTrial = (
  t: Prisma.TrialBookingGetPayload<{ select: typeof TRIAL_SELECT }>,
): ExternalTrial => ({
  id: t.id,
  childId: t.childId,
  branchId: t.branchId,
  groupId: t.groupId,
  lessonDate: day(t.lesson.date),
  status: t.status,
  attempt: t.attempt,
  createdAt: iso(t.createdAt),
  updatedAt: iso(t.updatedAt),
});

const PAYMENT_SELECT = {
  id: true,
  number: true,
  childId: true,
  branchId: true,
  amount: true,
  currency: true,
  paidOn: true,
  createdAt: true,
  method: { select: { name: true } },
} satisfies Prisma.PaymentSelect;
const toPayment = (
  p: Prisma.PaymentGetPayload<{ select: typeof PAYMENT_SELECT }>,
): ExternalPayment => ({
  id: p.id,
  number: p.number,
  childId: p.childId,
  branchId: p.branchId,
  amount: p.amount.toFixed(2),
  currency: p.currency,
  paidOn: day(p.paidOn),
  methodName: p.method.name,
  createdAt: iso(p.createdAt),
});

/** Возврат — только выполненный (DONE): сумма и даты, без причин, заявлений и комментариев. */
const REFUND_SELECT = {
  id: true,
  number: true,
  childId: true,
  branchId: true,
  amount: true,
  sourcePaymentId: true,
  completedAt: true,
} satisfies Prisma.RefundSelect;
const toRefund = (
  r: Prisma.RefundGetPayload<{ select: typeof REFUND_SELECT }>,
): ExternalRefund => ({
  id: r.id,
  number: r.number,
  childId: r.childId,
  branchId: r.branchId,
  amount: r.amount.toFixed(2),
  paymentId: r.sourcePaymentId,
  completedAt: iso(r.completedAt as Date),
});

const notFound = () => AppException.notFound('Запись не найдена');

/**
 * Чтение для внешней CRM франчайзи (ТЗ 2.5.10; ADR-078). Каждый запрос ограничен `organizationId` ключа
 * (аргумент приходит только из аутентифицированного ключа, не из запроса). Поля выбираются ЯВНО (`select`):
 * ИИН, медицинские данные, заметки, фото, документы и платёжные комментарии в ответ не попадают.
 * Запись другой организации неотличима от несуществующей (404).
 */
@Injectable()
export class ExternalApiService {
  constructor(private readonly prisma: PrismaService) {}

  async children(
    organizationId: string,
    q: ExternalListQueryDto,
  ): Promise<ExternalPage<ExternalChild>> {
    const limit = limitOf(q.limit);
    const cursor = idCursor(q.cursor);
    const rows = await this.prisma.child.findMany({
      where: {
        organizationId,
        ...(cursor ? { id: { gt: cursor } } : {}),
        ...(q.updatedSince ? { updatedAt: { gte: new Date(q.updatedSince) } } : {}),
        ...(q.branchId ? { branches: { some: { branchId: q.branchId } } } : {}),
      },
      select: CHILD_SELECT,
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    return page(rows.map(toChild), limit);
  }

  async child(organizationId: string, id: string): Promise<ExternalChild> {
    const row = await this.prisma.child.findFirst({
      where: { id, organizationId },
      select: CHILD_SELECT,
    });
    if (!row) throw notFound();
    return toChild(row);
  }

  async contacts(
    organizationId: string,
    q: ExternalListQueryDto,
  ): Promise<ExternalPage<ExternalContact>> {
    const limit = limitOf(q.limit);
    const cursor = idCursor(q.cursor);
    const rows = await this.prisma.parent.findMany({
      where: {
        organizationId,
        ...(cursor ? { id: { gt: cursor } } : {}),
        ...(q.updatedSince ? { updatedAt: { gte: new Date(q.updatedSince) } } : {}),
        ...(q.branchId
          ? { children: { some: { child: { branches: { some: { branchId: q.branchId } } } } } }
          : {}),
      },
      select: CONTACT_SELECT,
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    return page(rows.map(toContact), limit);
  }

  async contact(organizationId: string, id: string): Promise<ExternalContact> {
    const row = await this.prisma.parent.findFirst({
      where: { id, organizationId },
      select: CONTACT_SELECT,
    });
    if (!row) throw notFound();
    return toContact(row);
  }

  async trials(
    organizationId: string,
    q: ExternalListQueryDto,
  ): Promise<ExternalPage<ExternalTrial>> {
    const limit = limitOf(q.limit);
    const cursor = idCursor(q.cursor);
    const rows = await this.prisma.trialBooking.findMany({
      where: {
        organizationId,
        ...(cursor ? { id: { gt: cursor } } : {}),
        ...(q.updatedSince ? { updatedAt: { gte: new Date(q.updatedSince) } } : {}),
        ...(q.branchId ? { branchId: q.branchId } : {}),
      },
      select: TRIAL_SELECT,
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    return page(rows.map(toTrial), limit);
  }

  async trial(organizationId: string, id: string): Promise<ExternalTrial> {
    const row = await this.prisma.trialBooking.findFirst({
      where: { id, organizationId },
      select: TRIAL_SELECT,
    });
    if (!row) throw notFound();
    return toTrial(row);
  }

  async payments(
    organizationId: string,
    q: ExternalListQueryDto,
  ): Promise<ExternalPage<ExternalPayment>> {
    const limit = limitOf(q.limit);
    const cursor = idCursor(q.cursor);
    const rows = await this.prisma.payment.findMany({
      where: {
        organizationId,
        ...(cursor ? { id: { gt: cursor } } : {}),
        ...(q.updatedSince ? { createdAt: { gte: new Date(q.updatedSince) } } : {}),
        ...(q.branchId ? { branchId: q.branchId } : {}),
      },
      select: PAYMENT_SELECT,
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    return page(rows.map(toPayment), limit);
  }

  async payment(organizationId: string, id: string): Promise<ExternalPayment> {
    const row = await this.prisma.payment.findFirst({
      where: { id, organizationId },
      select: PAYMENT_SELECT,
    });
    if (!row) throw notFound();
    return toPayment(row);
  }

  async refunds(
    organizationId: string,
    q: ExternalListQueryDto,
  ): Promise<ExternalPage<ExternalRefund>> {
    const limit = limitOf(q.limit);
    const cursor = idCursor(q.cursor);
    const rows = await this.prisma.refund.findMany({
      where: {
        organizationId,
        status: 'DONE',
        ...(cursor ? { id: { gt: cursor } } : {}),
        ...(q.updatedSince ? { completedAt: { gte: new Date(q.updatedSince) } } : {}),
        ...(q.branchId ? { branchId: q.branchId } : {}),
      },
      select: REFUND_SELECT,
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    return page(rows.map(toRefund), limit);
  }

  async refund(organizationId: string, id: string): Promise<ExternalRefund> {
    const row = await this.prisma.refund.findFirst({
      where: { id, organizationId, status: 'DONE' },
      select: REFUND_SELECT,
    });
    if (!row) throw notFound();
    return toRefund(row);
  }

  /**
   * Лента изменений (ТЗ 2.5.10: «события изменений»): строится по меткам времени существующих таблиц —
   * новой шины событий нет. В ленте только тип, id и время; содержимое клиент запрашивает списками выше.
   * Платежи неизменяемы — событие «создан»; возврат попадает в ленту, когда выполнен (DONE). Курсор — `(время, тип, id)`: повторный запрос с курсором не
   * возвращает уже выданное и не теряет события с тем же временем.
   */
  async changes(
    organizationId: string,
    q: ExternalChangesQueryDto,
  ): Promise<ExternalPage<ExternalChange> & { nextCursor: string | null }> {
    const limit = limitOf(q.limit);
    const cursor = q.after ? decodeCursor(q.after) : null;
    if (q.after && !cursor)
      throw AppException.validation([{ field: 'after', messages: ['Недопустимый курсор'] }]);
    const since = q.since ? new Date(q.since) : null;
    const cond: Prisma.Sql[] = [];
    if (since) cond.push(Prisma.sql`e.at >= ${since}`);
    if (cursor)
      cond.push(
        Prisma.sql`(e.at, e.t::text, e.id::text) > (${new Date(cursor.at)}::timestamptz, ${cursor.type}::text, ${cursor.id}::text)`,
      );
    const where = cond.length ? Prisma.sql`WHERE ${Prisma.join(cond, ' AND ')}` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<{ t: string; id: string; at: Date }[]>`
      SELECT e.t, e.id, e.at FROM (
        SELECT 'child' AS t, id::text AS id, updated_at AS at FROM children WHERE organization_id = ${organizationId}::uuid
        UNION ALL
        SELECT 'contact', id::text, updated_at FROM parents WHERE organization_id = ${organizationId}::uuid
        UNION ALL
        SELECT 'trial', id::text, updated_at FROM trial_bookings WHERE organization_id = ${organizationId}::uuid
        UNION ALL
        SELECT 'payment', id::text, created_at FROM payments WHERE organization_id = ${organizationId}::uuid
        UNION ALL
        SELECT 'refund', id::text, completed_at FROM refunds
         WHERE organization_id = ${organizationId}::uuid AND status = 'DONE' AND completed_at IS NOT NULL
      ) e
      ${where}
      ORDER BY e.at, e.t, e.id
      LIMIT ${limit + 1}`;
    const items = rows.slice(0, limit).map((r) => ({
      entityType: r.t as ExternalChange['entityType'],
      entityId: r.id,
      changedAt: iso(r.at),
    }));
    const last = rows[Math.min(limit, rows.length) - 1];
    // Курсор возвращается и в конце ленты: клиент продолжает с него позже («после последнего виденного»).
    const nextCursor = last
      ? encodeCursor({ at: iso(last.at), type: last.t, id: last.id })
      : (q.after ?? null);
    return { items, nextCursor };
  }
}
