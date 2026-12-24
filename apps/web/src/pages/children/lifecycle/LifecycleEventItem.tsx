import {
  CHILD_STATUS_LABELS,
  CONTACT_TYPE_LABELS,
  CRM_EVENT_KIND_LABELS,
  CRM_EVENT_STATUS_LABELS,
  PERMISSIONS,
  RECALC_STATUS_LABELS,
  SALE_TYPE_LABELS,
  SERVICE_END_REASON_LABELS,
  TARIFF_CATEGORY_LABELS,
  TRIAL_STATUS_LABELS,
  type CrmEventKind,
  type CrmEventStatus,
  type LifecycleEvent,
  type LifecycleEventType,
  type RecalcStatus,
} from '@izumrud/shared';
import {
  Award,
  Ban,
  CalendarCheck,
  CalendarClock,
  Calculator,
  PencilLine,
  CircleDollarSign,
  ClipboardCheck,
  FilePlus2,
  Flag,
  HandCoins,
  MessageCircle,
  MessageSquareText,
  Palmtree,
  Phone,
  RefreshCw,
  ShoppingBag,
  Shuffle,
  UserCheck,
  UserMinus,
  Workflow,
  CircleStop,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime, formatMoney } from '@/shared/lib/format';
import { fill, leaveReasonsAnchor, monthLabel } from './lifecycle-utils';

const ICONS: Record<LifecycleEventType, { icon: LucideIcon; tone: string }> = {
  CHILD_CREATED: { icon: FilePlus2, tone: 'bg-sky-100 text-sky-700' },
  STATUS_CHANGED: { icon: RefreshCw, tone: 'bg-sky-100 text-sky-700' },
  RESPONSIBLE_ASSIGNED: { icon: UserCheck, tone: 'bg-teal-100 text-teal-700' },
  RESPONSIBLE_ENDED: { icon: UserMinus, tone: 'bg-slate-100 text-slate-700' },
  TRIAL_BOOKED: { icon: CalendarClock, tone: 'bg-violet-100 text-violet-700' },
  TRIAL_RESULT: { icon: CalendarCheck, tone: 'bg-violet-100 text-violet-700' },
  TRIAL_FEEDBACK: { icon: MessageSquareText, tone: 'bg-violet-100 text-violet-700' },
  SERVICE_SOLD: { icon: ShoppingBag, tone: 'bg-emerald-100 text-emerald-700' },
  SERVICE_ENDED: { icon: CircleStop, tone: 'bg-slate-100 text-slate-700' },
  SERVICE_TRANSFER: { icon: Shuffle, tone: 'bg-emerald-100 text-emerald-700' },
  EXPULSION: { icon: Ban, tone: 'bg-rose-100 text-rose-700' },
  LEAVE_REASON: { icon: Flag, tone: 'bg-rose-100 text-rose-700' },
  PAYMENT: { icon: CircleDollarSign, tone: 'bg-amber-100 text-amber-800' },
  DEBT_MONTH_END: { icon: HandCoins, tone: 'bg-amber-100 text-amber-800' },
  VACATION_RECALC: { icon: Palmtree, tone: 'bg-amber-100 text-amber-800' },
  ATTENDANCE_MONTH: { icon: ClipboardCheck, tone: 'bg-teal-100 text-teal-700' },
  WORK_STATUS: { icon: Workflow, tone: 'bg-teal-100 text-teal-700' },
  CONTACT: { icon: Phone, tone: 'bg-teal-100 text-teal-700' },
  RANK_ASSIGNED: { icon: Award, tone: 'bg-yellow-100 text-yellow-800' },
  CRM_ACTION: { icon: MessageCircle, tone: 'bg-slate-100 text-slate-700' },
  RECALCULATION: { icon: Calculator, tone: 'bg-amber-100 text-amber-800' },
  CARD_CHANGED: { icon: PencilLine, tone: 'bg-sky-100 text-sky-700' },
};

interface EventLink {
  to: string;
  hash?: boolean;
}

function useEventLink(childId: string, e: LifecycleEvent): EventLink | null {
  const { can } = useAuth();
  switch (e.type) {
    case 'SERVICE_SOLD':
    case 'SERVICE_ENDED':
    case 'SERVICE_TRANSFER':
      return can(PERMISSIONS.SERVICES_READ) ? { to: `/services/${e.data.serviceId}` } : null;
    case 'TRIAL_BOOKED':
    case 'TRIAL_RESULT':
      return can(PERMISSIONS.TRIALS_READ)
        ? { to: `/trials?booking=${encodeURIComponent(e.source.id)}` }
        : null;
    case 'PAYMENT':
    case 'DEBT_MONTH_END':
    case 'VACATION_RECALC':
      return can(PERMISSIONS.FINANCE_READ) ? { to: `/children/${childId}?tab=finance` } : null;
    case 'ATTENDANCE_MONTH':
      return { to: `/children/${childId}?tab=attendance` };
    case 'EXPULSION':
    case 'LEAVE_REASON':
      return { to: leaveReasonsAnchor(e.data.expulsionId), hash: true };
    default:
      return null;
  }
}

/** Детали события: только поля контракта; суммы — когда сервер их вернул (finance.read). */
function useEventDetails(e: LifecycleEvent): ReactNode[] {
  const t = useMessages().lc.ev;
  const lines: ReactNode[] = [];
  switch (e.type) {
    case 'CHILD_CREATED':
      if (e.data.status) lines.push(CHILD_STATUS_LABELS[e.data.status]);
      break;
    case 'STATUS_CHANGED':
      lines.push(
        fill(t.statusFromTo, {
          from: e.data.from ? CHILD_STATUS_LABELS[e.data.from] : '—',
          to: CHILD_STATUS_LABELS[e.data.to],
        }),
      );
      if (e.data.reason) lines.push(fill(t.reason, { text: e.data.reason }));
      break;
    case 'RESPONSIBLE_ASSIGNED':
    case 'RESPONSIBLE_ENDED':
      lines.push(e.data.admin.fullName);
      break;
    case 'TRIAL_BOOKED':
      lines.push(fill(t.attempt, { n: e.data.attempt }));
      lines.push(fill(t.lessonAt, { at: formatDateTime(e.data.lessonAt) }));
      if (e.data.group) lines.push(fill(t.group, { name: e.data.group.name }));
      if (e.data.coach) lines.push(fill(t.coach, { name: e.data.coach.name }));
      break;
    case 'TRIAL_RESULT':
      lines.push(
        `${fill(t.attempt, { n: e.data.attempt })} · ${TRIAL_STATUS_LABELS[e.data.status]}`,
      );
      break;
    case 'TRIAL_FEEDBACK':
      lines.push(
        `${fill(t.attempt, { n: e.data.attempt })} · ${fill(t.feedbackVersion, { n: e.data.version })}`,
      );
      break;
    case 'SERVICE_SOLD':
      lines.push(
        [
          e.data.tariff.name,
          TARIFF_CATEGORY_LABELS[e.data.category as keyof typeof TARIFF_CATEGORY_LABELS] ??
            e.data.category,
          e.data.saleType ? SALE_TYPE_LABELS[e.data.saleType] : t.noSaleType,
        ].join(' · '),
      );
      if (e.data.group) lines.push(fill(t.group, { name: e.data.group.name }));
      if (e.data.coach) lines.push(fill(t.coach, { name: e.data.coach.name }));
      lines.push(fill(t.startDate, { date: formatDate(e.data.startDate) }));
      if (e.data.finalPrice !== null)
        lines.push(fill(t.price, { amount: formatMoney(e.data.finalPrice) }));
      break;
    case 'SERVICE_ENDED':
      lines.push(
        e.data.endReason
          ? `${e.data.tariff.name} · ${SERVICE_END_REASON_LABELS[e.data.endReason]}`
          : e.data.tariff.name,
      );
      break;
    case 'SERVICE_TRANSFER': {
      const from = [e.data.fromBranch?.name, e.data.fromGroup?.name].filter(Boolean).join(', ');
      const to = [e.data.toBranch?.name, e.data.toGroup?.name].filter(Boolean).join(', ');
      const side = (
        group: string,
        tariff: string | undefined,
        coach: string | undefined,
        price: string | null | undefined,
      ) =>
        [
          group,
          tariff,
          coach ? fill(t.coach, { name: coach }) : null,
          price ? formatMoney(price) : null,
        ]
          .filter(Boolean)
          .join(' · ');
      const fromFull = side(
        from,
        e.data.fromTariff?.name,
        e.data.fromCoach?.name,
        e.data.fromPrice,
      );
      const toFull = side(to, e.data.toTariff?.name, e.data.toCoach?.name, e.data.toPrice);
      if (fromFull) lines.push(fill(t.transferFrom, { from: fromFull }));
      if (toFull) lines.push(fill(t.transferTo, { to: toFull }));
      if (e.data.fromPeriod)
        lines.push(
          fill(t.transferPeriod, {
            from: formatDate(e.data.fromPeriod.from, { timeZone: 'UTC' }),
            to: e.data.fromPeriod.to ? formatDate(e.data.fromPeriod.to, { timeZone: 'UTC' }) : '…',
          }),
        );
      if (e.data.reason) lines.push(fill(t.reason, { text: e.data.reason }));
      break;
    }
    case 'EXPULSION':
      if (e.data.reason) lines.push(fill(t.reason, { text: e.data.reason }));
      break;
    case 'LEAVE_REASON':
      lines.push(
        <span className="flex flex-wrap items-center gap-1.5">
          <span>
            {e.data.source === 'ADMIN' ? t.leaveAdmin : t.leaveParent}:{' '}
            <strong className="font-medium">{e.data.reason?.name ?? t.leaveNoDictionary}</strong>
            {e.data.channel === 'CRM' ? ` (${t.leaveViaCrm})` : ''}
          </span>
          {e.data.superseded ? (
            <Badge variant="outline" className="text-muted-foreground">
              {t.superseded}
            </Badge>
          ) : null}
        </span>,
      );
      break;
    case 'PAYMENT':
      lines.push(fill(t.payment, { n: e.data.number }));
      if (e.data.amount !== null)
        lines.push(fill(t.amount, { amount: formatMoney(e.data.amount) }));
      break;
    case 'DEBT_MONTH_END':
      lines.push(fill(t.month, { month: monthLabel(e.data.month.slice(0, 7)) }));
      if (e.data.amount !== null)
        lines.push(fill(t.amount, { amount: formatMoney(e.data.amount) }));
      break;
    case 'VACATION_RECALC':
      lines.push(
        fill(t.period, { from: formatDate(e.data.periodFrom), to: formatDate(e.data.periodTo) }),
      );
      lines.push(
        fill(t.statusLabel, {
          status: RECALC_STATUS_LABELS[e.data.status as RecalcStatus] ?? t.unknownStatus,
        }),
      );
      break;
    case 'ATTENDANCE_MONTH':
      lines.push(
        fill(t.attendance, {
          present: e.data.present,
          missed: e.data.missed,
          vacation: e.data.vacation,
          other: e.data.otherAbsences,
        }),
      );
      if (e.data.longestMissedStreak > 1)
        lines.push(fill(t.streak, { n: e.data.longestMissedStreak }));
      break;
    case 'WORK_STATUS':
      lines.push(
        <span className="inline-flex items-center gap-1.5">
          <span
            className="size-2.5 rounded-full"
            style={{ backgroundColor: e.data.color }}
            aria-hidden
          />
          {e.data.status.name}
        </span>,
      );
      break;
    case 'CONTACT':
      lines.push(
        `${CONTACT_TYPE_LABELS[e.data.type]} · ${fill(t.contactResult, { text: e.data.result })}`,
      );
      break;
    case 'RANK_ASSIGNED':
      lines.push(fill(t.rank, { rank: e.data.rank }));
      break;
    case 'RECALCULATION':
      lines.push(`${e.data.kindLabel} · ${e.data.statusLabel}`);
      lines.push(
        fill(t.period, {
          from: formatDate(e.data.periodFrom, { timeZone: 'UTC' }),
          to: formatDate(e.data.periodTo, { timeZone: 'UTC' }),
        }),
      );
      if (e.data.amount !== null)
        lines.push(fill(t.amount, { amount: formatMoney(e.data.amount) }));
      break;
    case 'CARD_CHANGED':
      lines.push(e.data.title);
      for (const f of e.data.fields)
        lines.push(
          fill(t.fieldChange, { label: f.label, from: f.from ?? t.empty, to: f.to ?? t.empty }),
        );
      break;
    case 'CRM_ACTION':
      lines.push(
        fill(t.crm, {
          kind:
            t.crmKinds[e.data.kind] ??
            CRM_EVENT_KIND_LABELS[e.data.kind as CrmEventKind] ??
            t.crmUnknownKind,
          status:
            t.crmStatuses[e.data.status] ??
            CRM_EVENT_STATUS_LABELS[e.data.status as CrmEventStatus] ??
            t.unknownStatus,
        }),
      );
      break;
  }
  return lines;
}

export function LifecycleEventItem({ childId, event }: { childId: string; event: LifecycleEvent }) {
  const m = useMessages().lc;
  const { icon: Icon, tone } = ICONS[event.type];
  const details = useEventDetails(event);
  const link = useEventLink(childId, event);
  const when = event.date ? formatDate(event.date, { timeZone: 'UTC' }) : formatDateTime(event.at);
  const title = m.events[event.type];
  return (
    <li
      className="relative flex gap-3 pb-5 last:pb-0"
      data-testid="lifecycle-event"
      data-type={event.type}
    >
      <span
        className={cn(
          'relative z-10 flex size-9 shrink-0 items-center justify-center rounded-full ring-4 ring-card',
          tone,
        )}
        aria-hidden
      >
        <Icon className="size-4.5" />
      </span>
      <div className="min-w-0 flex-1 pt-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <h4 className="text-sm font-semibold">{title}</h4>
          <time
            className="text-xs text-muted-foreground tabular-nums"
            dateTime={event.date ?? event.at}
          >
            {when}
          </time>
        </div>
        {details.length > 0 ? (
          <ul className="mt-0.5 space-y-0.5 text-sm break-words text-foreground/90">
            {details.map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ul>
        ) : null}
        <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          {event.branch ? (
            <span>{fill(m.timeline.branch, { name: event.branch.name })}</span>
          ) : null}
          {event.actor ? <span>{fill(m.timeline.by, { name: event.actor.fullName })}</span> : null}
          {link ? (
            link.hash ? (
              <button
                type="button"
                className="text-primary underline-offset-2 hover:underline"
                onClick={() => {
                  const target = document.getElementById(link.to);
                  target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  target?.focus({ preventScroll: true });
                }}
              >
                {m.timeline.open}
                <span className="sr-only">: {title}</span>
              </button>
            ) : (
              <Link to={link.to} className="text-primary underline-offset-2 hover:underline">
                {m.timeline.open}
                <span className="sr-only">: {title}</span>
              </Link>
            )
          ) : null}
        </p>
      </div>
    </li>
  );
}
