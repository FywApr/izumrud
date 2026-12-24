import { DateField } from '@/components/common/DateField';
import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { Banknote, Landmark, Receipt, Wallet } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { FilterSelect } from '@/components/common/FilterSelect';
import { KpiCard } from '@/components/common/KpiCard';
import { ScrollableTabs } from '@/components/common/ScrollableTabs';
import { PageHeader } from '@/components/common/PageHeader';
import { AddPaymentDialog } from '@/components/finance/AddPaymentDialog';
import { useFinanceBranches, useFinanceMessages } from '@/components/finance/finance-utils';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/shared/auth/auth-context';
import { financeApi } from '@/shared/api/finance-api';
import { todayInAlmaty } from '@/shared/lib/files';
import { formatMoney } from '@/shared/lib/format';
import { AwaitingPanel } from './AwaitingPanel';
import { AccountsPanel, ObligationsPanel } from './AccountsPanels';
import { ChargesPanel } from './ChargesPanel';
import { DebtorsPanel } from './DebtorsPanel';
import { MethodsPanel } from './MethodsPanel';
import { PaymentsPanel } from './PaymentsPanel';
import { RecalcsPanel } from './RecalcsPanel';
import { ReconciliationPanel, ReportsPanel } from './ReportsPanels';
import { RefundsPanel, UnmatchedPanel } from './RefundsPanels';

const ALL = '__all__';

type TabKey =
  | 'payments'
  | 'awaiting'
  | 'charges'
  | 'debtors'
  | 'accounts'
  | 'refunds'
  | 'obligations'
  | 'unmatched'
  | 'recalcs'
  | 'reports'
  | 'reconciliation'
  | 'methods';

const TAB_PERMISSION: Record<TabKey, PermissionCode> = {
  payments: PERMISSIONS.FINANCE_READ,
  awaiting: PERMISSIONS.FINANCE_READ,
  charges: PERMISSIONS.FINANCE_CHARGES_READ,
  debtors: PERMISSIONS.FINANCE_READ,
  accounts: PERMISSIONS.FINANCE_READ,
  refunds: PERMISSIONS.FINANCE_READ,
  obligations: PERMISSIONS.FINANCE_READ,
  unmatched: PERMISSIONS.FINANCE_READ,
  recalcs: PERMISSIONS.FINANCE_READ,
  reports: PERMISSIONS.FINANCE_REPORTS_READ,
  reconciliation: PERMISSIONS.FINANCE_REPORTS_READ,
  methods: PERMISSIONS.FINANCE_READ,
};

/**
 * «Финансы и оплаты» (ТЗ 2.2.4–2.2.21). Сводка разделяет доход (начисления), деньги (поступления),
 * задолженность клиентов и обязательства школы. Права проверяет сервер; вкладки скрываются для удобства.
 */
export function FinancePage() {
  const t = useFinanceMessages();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const today = todayInAlmaty();
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [branchId, setBranchId] = useState(params.get('branchId') ?? ALL);
  const [payOpen, setPayOpen] = useState(false);
  const { branches } = useFinanceBranches(PERMISSIONS.FINANCE_READ);
  const visible = (Object.keys(TAB_PERMISSION) as TabKey[]).filter((k) => can(TAB_PERMISSION[k]));
  const requested = params.get('tab') as TabKey | null;
  const tab: TabKey =
    requested && visible.includes(requested) ? requested : (visible[0] ?? 'payments');
  // Пустая/некорректная дата не оставляет прежний фильтр «молча»: запросы по периоду отключаются,
  // под полями показывается ошибка (как в аналитике: период недействителен — данные не показываем).
  const periodValid = Boolean(from && to && from <= to);
  const branch = branchId === ALL ? undefined : branchId;
  const summary = useQuery({
    queryKey: ['finance', 'summary', from, to, branch],
    queryFn: () => financeApi.summary({ from, to, branchId: branch }),
    enabled: periodValid,
  });
  const s = summary.data;
  const filters = { from, to, branchId: branch };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.title}
        description={t.subtitle}
        actions={
          can(PERMISSIONS.FINANCE_PAYMENTS_CREATE) ? (
            <Button onClick={() => setPayOpen(true)} data-testid="add-payment">
              <Banknote className="size-4" aria-hidden />
              {t.payments.add}
            </Button>
          ) : null
        }
      />
      <div className="grid gap-3 sm:grid-cols-3 sm:items-end lg:grid-cols-4">
        <FilterSelect
          label={t.common.branch}
          value={branchId}
          onChange={setBranchId}
          options={[
            { value: ALL, label: t.common.allBranches },
            ...branches.map((b) => ({ value: b.id, label: b.name })),
          ]}
          className="lg:w-full lg:max-w-none"
        />
        <div className="space-y-1.5">
          <Label htmlFor="fin-from">{t.common.from}</Label>
          <DateField
            className="h-12 rounded-xl"
            clearable
            id="fin-from"
            value={from}
            max={to}
            onChange={setFrom}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="fin-to">{t.common.to}</Label>
          <DateField
            className="h-12 rounded-xl"
            clearable
            id="fin-to"
            value={to}
            min={from}
            onChange={setTo}
          />
        </div>
      </div>
      {!periodValid ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {t.common.periodInvalid}
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" data-testid="finance-kpi">
        <KpiCard
          title={t.kpi.debt}
          value={s ? formatMoney(s.debt.amount) : null}
          hint={s ? t.kpi.debtHint(s.debt.debtors) : undefined}
          icon={Landmark}
          tone="rose"
          loading={summary.isLoading}
        />
        <KpiCard
          title={t.kpi.charges}
          value={s ? formatMoney(s.charges.amount) : null}
          hint={s ? t.kpi.chargesHint(formatMoney(s.charges.net)) : undefined}
          icon={Receipt}
          tone="teal"
          loading={summary.isLoading}
        />
        <KpiCard
          title={t.kpi.payments}
          value={s ? formatMoney(s.payments.amount) : null}
          hint={s ? t.kpi.paymentsHint(s.payments.count) : undefined}
          icon={Banknote}
          loading={summary.isLoading}
        />
        <KpiCard
          title={t.kpi.accounts}
          value={s ? formatMoney(s.accounts.balance) : null}
          hint={
            s
              ? t.kpi.accountsHint(formatMoney(s.accounts.reserved), s.accounts.children)
              : undefined
          }
          icon={Wallet}
          tone="sky"
          loading={summary.isLoading}
        />
      </div>
      <Tabs
        value={tab}
        onValueChange={(v) => {
          const next = new URLSearchParams(params);
          next.set('tab', v);
          if (v !== 'awaiting') next.delete('mine');
          setParams(next, { replace: true });
        }}
      >
        <ScrollableTabs activeKey={tab}>
          <TabsList variant="line" className="h-10 w-max border-b border-border/70 [&>button]:px-3">
            {visible.map((k) => (
              <TabsTrigger key={k} value={k} className="data-active:text-primary after:!bg-primary">
                {t.tabs[k]}
                {k === 'unmatched' && s?.unmatched ? ` (${s.unmatched})` : ''}
                {k === 'recalcs' && s?.pendingRecalcs ? ` (${s.pendingRecalcs})` : ''}
                {k === 'refunds' && s?.pendingRefunds ? ` (${s.pendingRefunds})` : ''}
              </TabsTrigger>
            ))}
          </TabsList>
        </ScrollableTabs>
        <TabsContent value="payments">
          {periodValid ? <PaymentsPanel {...filters} /> : null}
        </TabsContent>
        <TabsContent value="awaiting">
          <AwaitingPanel branchId={branch} />
        </TabsContent>
        <TabsContent value="charges">
          <ChargesPanel branchId={branch} />
        </TabsContent>
        <TabsContent value="debtors">
          <DebtorsPanel branchId={branch} />
        </TabsContent>
        <TabsContent value="accounts">
          <AccountsPanel branchId={branch} />
        </TabsContent>
        <TabsContent value="refunds">
          <RefundsPanel branchId={branch} />
        </TabsContent>
        <TabsContent value="obligations">
          <ObligationsPanel branchId={branch} />
        </TabsContent>
        <TabsContent value="unmatched">
          <UnmatchedPanel bank={s?.bank ?? null} />
        </TabsContent>
        <TabsContent value="recalcs">
          <RecalcsPanel branchId={branch} />
        </TabsContent>
        <TabsContent value="reports">
          {periodValid ? <ReportsPanel {...filters} /> : null}
        </TabsContent>
        <TabsContent value="reconciliation">
          {periodValid ? <ReconciliationPanel {...filters} /> : null}
        </TabsContent>
        <TabsContent value="methods">
          <MethodsPanel />
        </TabsContent>
      </Tabs>
      <AddPaymentDialog open={payOpen} onOpenChange={setPayOpen} />
    </div>
  );
}
