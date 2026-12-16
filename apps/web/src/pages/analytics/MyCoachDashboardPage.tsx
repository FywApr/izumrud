import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Award,
  CalendarClock,
  ClipboardCheck,
  MessageSquareText,
  ReceiptText,
  UserRoundCog,
  UserRoundX,
} from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { analyticsApi } from '@/shared/api/analytics-api';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { PeriodFields } from './analytics-ui';
import { fill, useAnalyticsFilters } from './analytics-utils';
import { CoachDashboardView, type QuickAction } from './coach-ui';

const ATTENDANCE_ANY: readonly PermissionCode[] = [
  PERMISSIONS.ATTENDANCE_READ,
  PERMISSIONS.ATTENDANCE_MARK,
  PERMISSIONS.ATTENDANCE_MARK_OWN,
];
const SUBSTITUTIONS_ANY: readonly PermissionCode[] = [
  PERMISSIONS.SCHEDULE_SUBSTITUTIONS_MANAGE,
  PERMISSIONS.SCHEDULE_SUBSTITUTIONS_APPROVE,
  PERMISSIONS.SCHEDULE_SUBSTITUTIONS_CONFIRM_OWN,
];

/**
 * Быстрые действия тренера (ТЗ 2.3.8). Каждая ссылка — на существующий маршрут и только при праве,
 * которое требует охрана этого маршрута (сервер всё равно проверяет доступ).
 */
function useQuickActions(): QuickAction[] {
  const a = useMessages().an.coaches.actions;
  const { can } = useAuth();
  const any = (codes: readonly PermissionCode[]) => codes.some((c) => can(c));
  const canAttendance = any(ATTENDANCE_ANY);
  const list: (QuickAction | false)[] = [
    canAttendance &&
      (can(PERMISSIONS.ATTENDANCE_MARK) || can(PERMISSIONS.ATTENDANCE_MARK_OWN)) && {
        key: 'attendance',
        to: '/attendance',
        label: a.attendance,
        icon: ClipboardCheck,
      },
    can(PERMISSIONS.TRIALS_FEEDBACK_OWN) && {
      key: 'trial-feedback',
      to: '/trials',
      label: a.trialFeedback,
      icon: MessageSquareText,
    },
    canAttendance &&
      can(PERMISSIONS.SCHEDULE_TRANSFER_REQUEST) && {
        key: 'reschedule',
        to: '/attendance',
        label: a.reschedule,
        hint: a.rescheduleHint,
        icon: CalendarClock,
      },
    any(SUBSTITUTIONS_ANY) && {
      key: 'substitutions',
      to: '/schedule/substitutions?mine=true',
      label: a.substitutions,
      icon: UserRoundCog,
    },
    can(PERMISSIONS.RANKS_APPLICATIONS_CREATE) && {
      key: 'rank-application',
      to: '/ranks/new',
      label: a.rankApplication,
      icon: Award,
    },
    can(PERMISSIONS.PAYROLL_READ_OWN) && {
      key: 'payslip',
      to: '/me/payslips',
      label: a.payslip,
      icon: ReceiptText,
    },
  ];
  return list.filter((x): x is QuickAction => Boolean(x));
}

/** «Мой дашборд» тренера (ТЗ 2.3.8): GET /analytics/coaches/me; 404 — учётная запись не связана. */
export function MyCoachDashboardPage() {
  const m = useMessages();
  const t = m.an.myDashboard;
  const f = useAnalyticsFilters();
  const actions = useQuickActions();
  const period = { from: f.from, to: f.to };
  const query = useQuery({
    queryKey: ['analytics', 'coach-dashboard', 'me', period],
    queryFn: () => analyticsApi.myCoachDashboard(period),
    enabled: !f.periodInvalid,
  });
  const d = query.data;
  const error = query.error ? toApiError(query.error) : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.title}
        description={
          d
            ? `${d.coach.fullName}${d.coach.branches.length > 0 ? ` · ${fill(m.an.coaches.branches, { list: d.coach.branches.map((b) => b.name).join(', ') })}` : ''}`
            : t.subtitle
        }
      />
      <section
        className="surface grid gap-3 p-4 sm:grid-cols-2"
        aria-label={m.an.clientWork.filters}
      >
        <PeriodFields from={f.from} to={f.to} onChange={f.set} />
        {f.periodInvalid ? (
          <p role="alert" className="text-sm text-destructive sm:col-span-2">
            {m.an.periodInvalid}
          </p>
        ) : null}
      </section>
      {f.periodInvalid ? null : query.isLoading ? (
        <LoadingSkeleton variant="card" />
      ) : error?.status === 404 ? (
        <EmptyState
          icon={UserRoundX}
          title={t.notLinkedTitle}
          description={t.notLinkedDescription}
        />
      ) : error ? (
        <ErrorState
          variant={error.status === 403 ? 'forbidden' : 'error'}
          description={error.message}
          requestId={error.requestId}
          onRetry={() => void query.refetch()}
        />
      ) : d ? (
        <CoachDashboardView data={d} self quickActions={actions} />
      ) : null}
    </div>
  );
}
