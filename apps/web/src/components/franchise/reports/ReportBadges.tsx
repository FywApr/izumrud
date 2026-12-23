import { FRANCHISE_REPORT_STATUS_LABELS, type FranchiseReportView } from '@izumrud/shared';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useMessages } from '@/shared/i18n';
import { REPORT_STATUS_TONE } from './report-utils';

/**
 * Статус отчёта и отдельные признаки просрочки: «Просрочен» (франчайзи) и «Ответ ГО просрочен» —
 * вычисляемые признаки, они не подменяют статус (ТЗ 2.5.18).
 */
export function ReportBadges({
  report,
}: {
  report: Pick<FranchiseReportView, 'status' | 'overdue' | 'hqOverdue'>;
}) {
  const t = useMessages().frr.flags;
  return (
    <span className="flex flex-wrap gap-1">
      <StatusBadge
        label={FRANCHISE_REPORT_STATUS_LABELS[report.status]}
        tone={REPORT_STATUS_TONE[report.status]}
      />
      {report.overdue ? (
        <span title={t.overdueHint}>
          <StatusBadge label={t.overdue} tone="danger" />
        </span>
      ) : null}
      {report.hqOverdue ? (
        <span title={t.hqOverdueHint}>
          <StatusBadge label={t.hqOverdue} tone="warning" />
        </span>
      ) : null}
    </span>
  );
}
