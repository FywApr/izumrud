import { PAY_TYPE_LABELS, PERMISSIONS, type EmployeeDetailView } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { PayTermDetails } from '@/pages/payroll/settings/PayTermsPanel';
import { currentMonth, formatMonthLabel } from '@/pages/payroll/settings/payroll-format';
import { payrollApi } from '@/shared/api/payroll-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { TabError } from './shared';

/** «Зарплата и начисления»: текущие условия оплаты (только при payroll.settings.read), иначе «Нет доступа». */
export function PayrollTab({ employee }: { employee: EmployeeDetailView }) {
  const { can } = useAuth();
  const t = useMessages().pay.employeeTab;
  if (!can(PERMISSIONS.PAYROLL_SETTINGS_READ))
    return (
      <ErrorState
        variant="forbidden"
        title={t.noAccessTitle}
        description={t.noAccessText}
        className="py-8"
      />
    );
  return <PayrollTabContent employee={employee} />;
}

function PayrollTabContent({ employee }: { employee: EmployeeDetailView }) {
  const m = useMessages().pay;
  const t = m.employeeTab;
  const history = useQuery({
    queryKey: ['payroll', 'pay-term-history', employee.id],
    queryFn: () => payrollApi.payTermHistory(employee.id),
  });
  if (history.isPending) return <LoadingSkeleton variant="table" />;
  if (history.isError)
    return <TabError error={history.error} onRetry={() => void history.refetch()} />;
  const month = currentMonth();
  const current = history.data.find(
    (h) => h.validFrom.slice(0, 7) <= month && (!h.validTo || h.validTo.slice(0, 7) >= month),
  );
  return (
    <section className="space-y-3" aria-labelledby="emp-pay-title" data-testid="employee-payroll">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="emp-pay-title" className="text-base font-semibold">
          {t.title}
        </h2>
        <Button asChild variant="outline" size="sm">
          <Link to="/payroll?tab=paySettings&section=payTerms">{t.openSettings}</Link>
        </Button>
      </div>
      {current ? (
        <div className="rounded-lg border p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge label={PAY_TYPE_LABELS[current.payType]} tone="info" />
            <span>
              {t.from}: {formatMonthLabel(current.validFrom)}
            </span>
          </div>
          <PayTermDetails term={current} />
        </div>
      ) : (
        <EmptyState title={t.noTerms} description={t.noTermsText} />
      )}
    </section>
  );
}
