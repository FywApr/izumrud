import {
  CHILD_STATUSES,
  CLIENT_WORK_EVENT_STATUSES,
  CONTACT_TYPES,
  MY_BASE_SECTIONS,
  PAGINATION_DEFAULTS,
  RISK_REASONS,
  type ChildStatus,
  type ClientWorkEventStatus,
  type MyBaseSection,
  type RiskReason,
} from '@izumrud/shared';
import { z } from 'zod';
import type { Messages } from '@/shared/i18n';

/** Вкладка рабочего места: список детей (по умолчанию) или раздел событий. */
export type MyBaseTab = 'CHILDREN' | MyBaseSection;
export const MY_BASE_TABS: readonly MyBaseTab[] = ['CHILDREN', ...MY_BASE_SECTIONS];

export const ALL = '__all__';

/** Колонка действий закреплена справа на широких экранах — не уходит за горизонтальную прокрутку. */
export const STICKY_ACTIONS = {
  actions: 'lg:sticky lg:right-0 lg:z-10 lg:bg-card lg:shadow-[-8px_0_8px_-8px_rgb(0_0_0/0.15)]',
};

export const ADMIN_ME = '__me__';

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? `{${key}}`));
}

const intParam = (v: string | null): number | undefined => {
  if (!v || !/^\d+$/.test(v)) return undefined;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : undefined;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidParam = (v: string | null) => (v && UUID.test(v) ? v : undefined);

/** Фильтры «Моей базы» в URL (ссылкой можно поделиться, назад/вперёд работают). */
export interface MyBaseFilters {
  tab: MyBaseTab;
  organizationId?: string;
  branchId?: string;
  /** UUID администратора или `all`; undefined — своя база. */
  adminId?: string;
  groupId?: string;
  childStatus?: ChildStatus;
  riskReason?: RiskReason | 'ANY';
  workStatusId?: string;
  overdueAction: boolean;
  q: string;
  eventStatus: ClientWorkEventStatus | 'ALL';
  page: number;
  pageSize: number;
}

export function parseFilters(params: URLSearchParams): MyBaseFilters {
  const tab = params.get('section');
  const childStatus = params.get('childStatus');
  const risk = params.get('riskReason');
  const admin = params.get('adminId');
  const eventStatus = params.get('eventStatus');
  return {
    tab: tab && (MY_BASE_TABS as readonly string[]).includes(tab) ? (tab as MyBaseTab) : 'CHILDREN',
    organizationId: uuidParam(params.get('organizationId')),
    branchId: uuidParam(params.get('branchId')),
    adminId: admin === 'all' ? 'all' : uuidParam(admin),
    groupId: uuidParam(params.get('groupId')),
    childStatus:
      childStatus && (CHILD_STATUSES as readonly string[]).includes(childStatus)
        ? (childStatus as ChildStatus)
        : undefined,
    riskReason:
      risk === 'ANY' || (risk && (RISK_REASONS as readonly string[]).includes(risk))
        ? (risk as RiskReason | 'ANY')
        : undefined,
    workStatusId: uuidParam(params.get('workStatusId')),
    overdueAction: params.get('overdueAction') === 'true',
    q: (params.get('q') ?? '').slice(0, 100),
    eventStatus:
      eventStatus === 'ALL' ||
      (eventStatus && (CLIENT_WORK_EVENT_STATUSES as readonly string[]).includes(eventStatus))
        ? (eventStatus as ClientWorkEventStatus | 'ALL')
        : 'OPEN',
    page: Math.max(1, intParam(params.get('page')) ?? 1),
    pageSize: Math.min(
      Math.max(1, intParam(params.get('pageSize')) ?? PAGINATION_DEFAULTS.pageSize),
      PAGINATION_DEFAULTS.maxPageSize,
    ),
  };
}

/** «Сегодня» в зоне Asia/Almaty (ГГГГ-ММ-ДД). */
export function todayAlmaty(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Almaty',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Значение для `<input type="datetime-local">` в зоне Asia/Almaty. */
export function nowLocalAlmaty(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Almaty',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

/** Локальное время Алматы (UTC+5, без перехода на летнее время) → ISO со смещением. */
export function almatyLocalToIso(local: string): string {
  return `${local}:00+05:00`;
}

/** Дата «ГГГГ-ММ-ДД» (или ISO) → «дд.мм.гггг» без сдвига зоны. */
export function dateOnly(value: string | null | undefined): string {
  if (!value) return '—';
  const [y, m, d] = value.slice(0, 10).split('-');
  return y && m && d ? `${d}.${m}.${y}` : '—';
}

export function contactSchema(m: Messages['mb']['contact'], now: () => Date = () => new Date()) {
  return z
    .object({
      type: z.enum(CONTACT_TYPES),
      contactedAt: z.string().min(1, m.contactedAtRequired),
      result: z.string().trim().min(1, m.resultRequired).max(500, m.resultTooLong),
      nextAction: z.string().trim().max(500, m.nextTooLong),
      nextActionAt: z.string(),
      comment: z.string().trim().max(2000, m.commentTooLong),
    })
    .superRefine((v, ctx) => {
      if (v.contactedAt) {
        const at = Date.parse(almatyLocalToIso(v.contactedAt));
        if (Number.isNaN(at))
          ctx.addIssue({ code: 'custom', path: ['contactedAt'], message: m.contactedAtRequired });
        else if (at > now().getTime() + 60_000)
          ctx.addIssue({ code: 'custom', path: ['contactedAt'], message: m.contactedAtFuture });
      }
      if (v.nextActionAt) {
        if (v.nextActionAt < todayAlmaty(now()))
          ctx.addIssue({ code: 'custom', path: ['nextActionAt'], message: m.nextActionAtPast });
        if (!v.nextAction)
          ctx.addIssue({ code: 'custom', path: ['nextAction'], message: m.nextActionNeedsTitle });
      }
    });
}
export type ContactValues = z.input<ReturnType<typeof contactSchema>>;

export function npsSchema(m: Messages['mb']['nps']) {
  return z.object({
    score: z
      .string()
      .regex(/^(10|\d)$/, m.scoreRequired)
      .transform(Number),
    comment: z.string().trim().max(2000, m.commentTooLong),
  });
}
export type NpsValues = z.input<ReturnType<typeof npsSchema>>;
