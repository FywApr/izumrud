import type { FranchiseReportDetailView } from '@izumrud/shared';
import { useQueryClient } from '@tanstack/react-query';
import { reportKeys } from './report-utils';

/** Общая инвалидация после изменения отчёта: деталь, списки, сводка и состояние режима (сдача может его снять). */
export function useReportRefresh() {
  const qc = useQueryClient();
  return (report?: FranchiseReportDetailView) => {
    if (report) qc.setQueryData(reportKeys.detail(report.id), report);
    void qc.invalidateQueries({ queryKey: reportKeys.all });
    void qc.invalidateQueries({ queryKey: ['franchise', 'restriction'] });
  };
}
