import { Prisma } from '../../generated/prisma/client.js';
import { MAIN_SERVICE_CATEGORIES } from './domain/client-metrics.js';

/**
 * Общие SQL-фрагменты аналитики: ОДНА реализация правил «действующая основная услуга на дату»,
 * «статус ребёнка на момент» и «закрепление на момент» для показателей администраторов и тренеров.
 * Идентификаторы (алиасы) — только внутренние константы, не вводятся пользователем.
 */
const raw = (s: string) => Prisma.raw(s);

export const uuidList = (ids: readonly string[]) =>
  Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`));

export const mainCategoriesSql = () =>
  Prisma.join(MAIN_SERVICE_CATEGORIES.map((c) => Prisma.sql`${c}::tariff_category`));

/**
 * Основная услуга действует на дату `d` (тип date): начата, не закончена досрочно (`ended_on`
 * включительно) и не истекла плановая дата окончания (иначе ребёнок без продления считался бы
 * действующим, ADR-049: услуги по плановой дате автоматически не закрываются).
 */
export function serviceActiveOn(alias: string, d: Prisma.Sql): Prisma.Sql {
  const a = raw(alias);
  return Prisma.sql`${a}.category IN (${mainCategoriesSql()})
    AND ${a}.start_date <= ${d}
    AND (${a}.ended_on IS NULL OR ${a}.ended_on >= ${d})
    AND (${a}.planned_end_date IS NULL OR ${a}.planned_end_date >= ${d})`;
}

/**
 * Статус ребёнка на момент `instant` (timestamptz) по `child_status_history`. Ребёнок, созданный
 * позже, — NULL. Нет записи до момента → прежний статус первой последующей записи → текущий статус.
 */
export function childStatusAt(childAlias: string, instant: Prisma.Sql): Prisma.Sql {
  const c = raw(childAlias);
  return Prisma.sql`(CASE WHEN ${c}.created_at > ${instant} THEN NULL ELSE COALESCE(
    (SELECT h.new_status::text FROM child_status_history h
      WHERE h.child_id = ${c}.id AND h.changed_at <= ${instant}
      ORDER BY h.changed_at DESC, h.id DESC LIMIT 1),
    (SELECT h.previous_status::text FROM child_status_history h
      WHERE h.child_id = ${c}.id AND h.changed_at > ${instant} AND h.previous_status IS NOT NULL
      ORDER BY h.changed_at ASC, h.id ASC LIMIT 1),
    ${c}.status::text) END)`;
}

/** Первый день расчётного месяца, следующего за месяцем даты `d` (date). */
export function nextPeriodStart(d: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`((date_trunc('month', ${d}::timestamp) + interval '1 month')::date)`;
}

/** Последний день расчётного месяца, следующего за месяцем даты `d`. */
export function nextPeriodEnd(d: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`((date_trunc('month', ${d}::timestamp) + interval '2 month' - interval '1 day')::date)`;
}

/**
 * Основная услуга охватывает расчётный месяц, следующий за месяцем даты окончания `pe`
 * (продолжение). Прежняя услуга под условие не подходит: её плановая дата окончания раньше.
 */
export function serviceContinuesAfter(alias: string, pe: Prisma.Sql): Prisma.Sql {
  const a = raw(alias);
  return Prisma.sql`${a}.category IN (${mainCategoriesSql()})
    AND ${a}.start_date <= ${nextPeriodEnd(pe)}
    AND (${a}.ended_on IS NULL OR ${a}.ended_on >= ${nextPeriodStart(pe)})
    AND (${a}.planned_end_date IS NULL OR ${a}.planned_end_date >= ${nextPeriodStart(pe)})`;
}

/** Основная услуга, плановая дата окончания которой попадает в период (требовалось продление). */
export function serviceRenewalDue(alias: string, from: string, to: string): Prisma.Sql {
  const a = raw(alias);
  return Prisma.sql`${a}.category IN (${mainCategoriesSql()})
    AND ${a}.planned_end_date BETWEEN ${from}::date AND ${to}::date
    AND ${a}.start_date <= ${a}.planned_end_date
    AND (${a}.ended_on IS NULL OR ${a}.ended_on >= ${from}::date)`;
}

/** Тренер услуги на дату `d`: у группы — по истории назначений, иначе текущий; без группы — тренер услуги. */
export function serviceCoachAt(svcAlias: string, groupAlias: string, d: Prisma.Sql): Prisma.Sql {
  const s = raw(svcAlias);
  const g = raw(groupAlias);
  return Prisma.sql`(CASE WHEN ${s}.group_id IS NOT NULL THEN COALESCE(
    (SELECT gca.coach_id FROM group_coach_assignments gca
      WHERE gca.group_id = ${s}.group_id AND gca.valid_from <= ${d}
        AND (gca.valid_to IS NULL OR gca.valid_to >= ${d})
      ORDER BY gca.valid_from DESC LIMIT 1), ${g}.coach_id)
    ELSE ${s}.coach_id END)`;
}
