/**
 * Ключи идемпотентности событий CRM (`integration_outbox_events.dedupe_key` UNIQUE, ТЗ 2.4.4:
 * «повторная доставка события не создаёт дубликат»). Ключ определяется источником, а не временем
 * постановки — повторная постановка того же факта даёт тот же ключ.
 */
const MAX = 200;

function clamp(key: string): string {
  if (key.length > MAX) throw new Error('dedupe key too long');
  return key;
}

/** Событие расписания/посещаемости (schedule_outbox_events уже уникально по своему ключу). */
export function scheduleEventKey(scheduleOutboxEventId: string): string {
  return clamp(`crm:sched:${scheduleOutboxEventId}`);
}

/** Первая продажа: одна продажа — одно событие. */
export function firstSaleKey(saleId: string): string {
  return clamp(`crm:sale:${saleId}:first`);
}

/** Действие пользователя с клиентским ключом запроса (повтор запроса — то же событие). */
export function actionKey(userId: string, requestKey: string): string {
  return clamp(`crm:action:${userId}:${requestKey.toLowerCase()}`);
}

/** Рассылка: один получатель — одно событие на ключ запроса. */
export function bulkKey(userId: string, requestKey: string, childId: string): string {
  return clamp(`crm:bulk:${userId}:${requestKey.toLowerCase()}:${childId}`);
}

/** Внешний ID входящего события, если провайдер его не даёт: дайджест тела. */
export function inboundDigestId(digest: string): string {
  return `digest:${digest}`;
}
