import type { Messages } from '@/shared/i18n';
import { stripInternalCodes } from './public-text';

/**
 * Источник показателя для пользователя. Сервер может вернуть технический идентификатор
 * («KpiFinanceBlockService.finance:PAID», «franchise_profiles, …»): он переводится словарём
 * `common.sources` в понятное название; незнакомый идентификатор не показывается вовсе (null).
 * Готовый русский текст (без технических идентификаторов) проходит как есть, без служебных кодов.
 */
export function humanSourceLabel(raw: string | null | undefined, m: Messages): string | null {
  const text = (raw ?? '').trim();
  if (!text) return null;
  const technical = /Service\b|Service[.:]|[a-z]+_[a-z_]+|\w+\.\w+:|:[A-Z_]{3,}/.test(text);
  if (!technical) return stripInternalCodes(text) || null;
  const dictionary = m.common.sources;
  const keys = Object.keys(dictionary).sort((a, b) => b.length - a.length);
  const labels: string[] = [];
  for (const token of text.split(/[;,]/).map((t) => t.trim())) {
    const key = keys.find((k) => token.startsWith(k));
    const label = key ? dictionary[key] : undefined;
    if (label && !labels.includes(label)) labels.push(label);
  }
  if (labels.length === 0) return null;
  const head = labels.slice(0, -1).join(', ');
  const joined = head ? `${head} и ${labels[labels.length - 1]}` : (labels[0] ?? '');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}
