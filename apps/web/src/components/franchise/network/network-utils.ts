import type {
  NetworkMetric,
  NetworkMetricKey,
  NetworkProblem,
  OverviewSection,
} from '@izumrud/shared';
import { formatDate, formatMoney, formatPercent } from '@/shared/lib/format';

const MONEY_KEYS: NetworkMetricKey[] = ['revenue', 'debt'];
const PERCENT_KEYS: NetworkMetricKey[] = ['renewals', 'attendance', 'trialConversion'];

/** Значение показателя: null остаётся null (причину показывает интерфейс), число — в формате показателя. */
export function formatNetworkMetric(key: NetworkMetricKey, metric: NetworkMetric): string | null {
  if (metric.value === null) return null;
  const raw = String(metric.value);
  if (MONEY_KEYS.includes(key)) return formatMoney(raw);
  if (PERCENT_KEYS.includes(key)) return formatPercent(raw);
  if (key === 'parentFeedback') return raw.replace('.', ',');
  return raw;
}

/** Вкладки карточки франчайзи, на которые ведут проблемы и предупреждения. */
export type CardTab = 'reports' | 'finance' | 'launch' | 'audits' | 'academy' | 'recommendations';

const cardUrl = (organizationId: string, tab: CardTab) => `/franchise/${organizationId}?tab=${tab}`;

/** Проблема сети → экран-источник в интерфейсе (пути API из ответа в UI не используются). */
export function problemHref(p: Pick<NetworkProblem, 'kind' | 'organizationId'>): string {
  switch (p.kind) {
    case 'CRITICAL_FINDING':
      return `/checklists?tab=findings&severity=CRITICAL&fstatus=OPEN&organizationId=${p.organizationId}`;
    case 'OVERDUE_REPORT':
    case 'RESTRICTED_MODE':
      return cardUrl(p.organizationId, 'reports');
    case 'ROYALTY_DEBT':
      return cardUrl(p.organizationId, 'finance');
    case 'LAUNCH_BLOCKED':
      return cardUrl(p.organizationId, 'launch');
  }
}

/** Предупреждение обзора карточки → вкладка карточки (по префиксу ссылки источника). */
export function warningHref(organizationId: string, link: string): string | null {
  if (link.startsWith('/franchise/reports')) return cardUrl(organizationId, 'reports');
  if (link.startsWith('/audits')) return cardUrl(organizationId, 'audits');
  if (link.startsWith('/franchise/royalty')) return cardUrl(organizationId, 'finance');
  if (link.startsWith('/academy')) return cardUrl(organizationId, 'academy');
  if (link.startsWith('/franchise/recommendations'))
    return cardUrl(organizationId, 'recommendations');
  return null;
}

/** Значение блока обзора: деньги, проценты, булево и числа без превращения «нет данных» в ноль. */
export function sectionValue(
  key: string,
  value: string | number | boolean | null,
  unit: string | null,
  yes: string,
  no: string,
): string {
  if (value === null || value === undefined) return '—';
  if (key === 'contractDate') return formatDate(String(value));
  if (typeof value === 'boolean') return value ? yes : no;
  if (unit === 'MONEY_KZT' || /debt$/i.test(key)) return formatMoney(String(value));
  if (unit === 'PERCENT' || key === 'conversion') return formatPercent(value);
  return String(value);
}

export function sectionUnit(section: OverviewSection): string | null {
  const u = section.data?.unit;
  return typeof u === 'string' ? u : null;
}
