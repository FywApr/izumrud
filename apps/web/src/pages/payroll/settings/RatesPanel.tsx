import {
  RATE_LESSON_KINDS,
  RATE_LESSON_KIND_LABELS,
  RATE_MODES,
  RATE_MODE_LABELS,
  type CoachRateView,
  type RateLessonKind,
  type RateMode,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { FieldSelect } from '@/pages/employees/FieldSelect';
import { ManagerPicker, type PickedEmployee } from '@/pages/employees/ManagerPicker';
import { employeesApi } from '@/shared/api/employees-api';
import { toApiError } from '@/shared/api/errors';
import { payrollApi } from '@/shared/api/payroll-api';
import { useMessages } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';
import { DecimalField, MonthField, ReadOnlyNotice, ServerError } from './payroll-ui';
import {
  currentMonth,
  formatMonthLabel,
  formatPercentStr,
  usePayrollRights,
} from './payroll-format';
import { decimalError, MONTH_RE, normalizeDecimal } from './payroll-validation';

const ALL = '__all__';
type TargetKind = 'position' | 'employee';

function rateValue(r: CoachRateView): string {
  return r.rateMode === 'PERCENT' ? formatPercentStr(r.percentValue) : formatMoney(r.amountValue);
}

/** Ставки тренеров (ТЗ 2.3.11): версии по видам занятий и действующие на месяц; значений по умолчанию нет. */
export function RatesPanel({ organizationId }: { organizationId: string }) {
  const m = useMessages().pay;
  const t = m.rates;
  const { canManage } = usePayrollRights();
  const [targetKind, setTargetKind] = useState<TargetKind>('position');
  const [positionId, setPositionId] = useState('');
  const [employee, setEmployee] = useState<PickedEmployee | null>(null);
  const [kind, setKind] = useState<string>(ALL);
  const [currentOnly, setCurrentOnly] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [month, setMonth] = useState(currentMonth());
  const positions = useQuery({
    queryKey: ['positions', 'all'],
    queryFn: () => employeesApi.positions(),
  });
  const orgPositions = (positions.data ?? []).filter((p) => p.organizationId === organizationId);
  const targetId = targetKind === 'position' ? positionId : (employee?.id ?? '');
  const lessonKind = (RATE_LESSON_KINDS as readonly string[]).includes(kind)
    ? (kind as RateLessonKind)
    : undefined;
  const rates = useQuery({
    queryKey: ['payroll', 'rates', organizationId, targetKind, targetId, lessonKind, currentOnly],
    queryFn: () =>
      payrollApi.rates({
        organizationId,
        ...(targetKind === 'position' ? { positionId: targetId } : { employeeId: targetId }),
        lessonKind,
        currentOnly: currentOnly || undefined,
      }),
    enabled: targetId !== '',
  });
  const effectiveEmployeeId = employee?.id ?? '';
  const effective = useQuery({
    queryKey: ['payroll', 'rates-effective', effectiveEmployeeId, month],
    queryFn: () => payrollApi.effectiveRates(effectiveEmployeeId, month),
    enabled: effectiveEmployeeId !== '' && MONTH_RE.test(month),
  });
  const target = (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <FormField label={t.target}>
        <FieldSelect
          value={targetKind}
          onChange={(x) => setTargetKind(x as TargetKind)}
          options={[
            { value: 'position', label: t.targetPosition },
            { value: 'employee', label: t.targetEmployee },
          ]}
        />
      </FormField>
      {targetKind === 'position' ? (
        <FormField label={t.targetPosition}>
          <FieldSelect
            value={positionId}
            onChange={setPositionId}
            placeholder={t.pickPosition}
            options={orgPositions.map((p) => ({ value: p.id, label: p.name }))}
          />
        </FormField>
      ) : (
        <div className="sm:col-span-1 lg:col-span-2">
          <ManagerPicker value={employee} onChange={setEmployee} label={t.pickEmployee} />
        </div>
      )}
    </div>
  );
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-muted-foreground">{t.hint}</p>
      {!canManage ? <ReadOnlyNotice /> : null}
      {target}
      <Tabs defaultValue="versions">
        <TabsList>
          <TabsTrigger value="versions">{t.versionsTab}</TabsTrigger>
          <TabsTrigger value="effective">{t.effectiveTab}</TabsTrigger>
        </TabsList>
        <TabsContent value="versions" className="space-y-3 pt-3">
          <div className="flex flex-wrap items-end gap-3">
            <FilterSelect
              label={t.kind}
              value={kind}
              onChange={setKind}
              options={[
                { value: ALL, label: t.allKinds },
                ...RATE_LESSON_KINDS.map((k) => ({ value: k, label: RATE_LESSON_KIND_LABELS[k] })),
              ]}
            />
            <label className="flex h-12 items-center gap-2 text-sm">
              <Checkbox checked={currentOnly} onCheckedChange={(c) => setCurrentOnly(c === true)} />
              {t.onlyCurrent}
            </label>
            {canManage ? (
              <Button className="ml-auto" onClick={() => setAddOpen(true)}>
                <Plus aria-hidden />
                {t.add}
              </Button>
            ) : null}
          </div>
          {targetId === '' ? (
            <EmptyState title={t.needTarget} />
          ) : rates.isPending ? (
            <LoadingSkeleton variant="table" />
          ) : rates.isError ? (
            <ErrorState
              description={toApiError(rates.error).message}
              requestId={toApiError(rates.error).requestId}
              onRetry={() => void rates.refetch()}
            />
          ) : rates.data.length === 0 ? (
            <EmptyState title={t.empty} description={t.emptyText} />
          ) : (
            <div className="surface overflow-x-auto" data-testid="rates-table">
              <Table>
                <caption className="sr-only">{t.title}</caption>
                <TableHeader className="bg-muted/50">
                  <TableRow>
                    <TableHead>{t.columns.kind}</TableHead>
                    <TableHead>{t.columns.mode}</TableHead>
                    <TableHead className="text-right">{t.columns.value}</TableHead>
                    <TableHead>{t.columns.from}</TableHead>
                    <TableHead>{t.columns.to}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rates.data.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>{RATE_LESSON_KIND_LABELS[r.lessonKind]}</TableCell>
                      <TableCell>{RATE_MODE_LABELS[r.rateMode]}</TableCell>
                      <TableCell className="text-right tabular-nums">{rateValue(r)}</TableCell>
                      <TableCell>{formatMonthLabel(r.validFrom)}</TableCell>
                      <TableCell>
                        {r.validTo ? formatMonthLabel(r.validTo) : m.common.openEnded}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>
        <TabsContent value="effective" className="space-y-3 pt-3">
          <p className="text-xs text-muted-foreground">{t.effectiveHint}</p>
          <MonthField
            label={m.common.month}
            value={month}
            onChange={setMonth}
            className="max-w-48"
          />
          {effectiveEmployeeId === '' ? (
            <EmptyState title={t.targetEmployee} description={t.pickEmployee} />
          ) : effective.isPending ? (
            <LoadingSkeleton variant="table" />
          ) : effective.isError ? (
            <ErrorState
              description={toApiError(effective.error).message}
              requestId={toApiError(effective.error).requestId}
              onRetry={() => void effective.refetch()}
            />
          ) : (
            <div className="surface overflow-x-auto" data-testid="effective-rates">
              <Table>
                <caption className="sr-only">{t.effectiveTab}</caption>
                <TableHeader className="bg-muted/50">
                  <TableRow>
                    <TableHead>{t.columns.kind}</TableHead>
                    <TableHead>{t.columns.mode}</TableHead>
                    <TableHead className="text-right">{t.columns.value}</TableHead>
                    <TableHead>{t.columns.source}</TableHead>
                    <TableHead>{t.columns.from}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {effective.data.map((e) => (
                    <TableRow key={e.lessonKind}>
                      <TableCell>{RATE_LESSON_KIND_LABELS[e.lessonKind]}</TableCell>
                      {e.rate ? (
                        <>
                          <TableCell>{RATE_MODE_LABELS[e.rate.rateMode]}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {rateValue(e.rate)}
                          </TableCell>
                          <TableCell>
                            {e.source === 'PERSONAL' ? t.sourcePersonal : t.sourcePosition}
                          </TableCell>
                          <TableCell>{formatMonthLabel(e.rate.validFrom)}</TableCell>
                        </>
                      ) : (
                        <TableCell colSpan={4}>
                          <StatusBadge label={t.notSet} tone="warning" />
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>
      </Tabs>
      {addOpen ? (
        <RateDialog
          organizationId={organizationId}
          positions={orgPositions}
          initialKind={targetKind}
          initialPositionId={positionId}
          initialEmployee={employee}
          onOpenChange={setAddOpen}
        />
      ) : null}
    </div>
  );
}

function RateDialog({
  organizationId,
  positions,
  initialKind,
  initialPositionId,
  initialEmployee,
  onOpenChange,
}: {
  organizationId: string;
  positions: { id: string; name: string }[];
  initialKind: TargetKind;
  initialPositionId: string;
  initialEmployee: PickedEmployee | null;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages().pay;
  const t = m.rates;
  const v = m.validation;
  const queryClient = useQueryClient();
  const [targetKind, setTargetKind] = useState<TargetKind>(initialKind);
  const [positionId, setPositionId] = useState(initialPositionId);
  const [employee, setEmployee] = useState<PickedEmployee | null>(initialEmployee);
  const [lessonKind, setLessonKind] = useState<RateLessonKind>('MAIN_GROUPS');
  const [mode, setMode] = useState<RateMode>('PERCENT');
  const [value, setValue] = useState('');
  const [validFrom, setValidFrom] = useState(currentMonth());
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const targetOk = targetKind === 'position' ? positionId !== '' : employee !== null;
  const valueError = decimalError(value, mode === 'PERCENT' ? 'percent' : 'money', v, true);
  const mutation = useMutation({
    mutationFn: () =>
      payrollApi.createRate({
        organizationId,
        ...(targetKind === 'position' ? { positionId } : { employeeId: employee!.id }),
        lessonKind,
        rateMode: mode,
        value: normalizeDecimal(value),
        validFrom,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payroll'] });
      toast.success(m.common.saved);
      onOpenChange(false);
    },
  });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t.addTitle}</DialogTitle>
          <DialogDescription>{t.hint}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <FormField label={t.target}>
            <FieldSelect
              value={targetKind}
              onChange={(x) => setTargetKind(x as TargetKind)}
              options={[
                { value: 'position', label: t.targetPosition },
                { value: 'employee', label: t.targetEmployee },
              ]}
            />
          </FormField>
          {targetKind === 'position' ? (
            <FormField
              label={t.targetPosition}
              required
              error={submitted && !positionId ? v.required : undefined}
            >
              <FieldSelect
                value={positionId}
                onChange={setPositionId}
                placeholder={t.pickPosition}
                options={positions.map((p) => ({ value: p.id, label: p.name }))}
              />
            </FormField>
          ) : (
            <div className="space-y-1">
              <ManagerPicker value={employee} onChange={setEmployee} label={t.pickEmployee} />
              {submitted && !employee ? (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {v.required}
                </p>
              ) : null}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t.kind} required>
              <FieldSelect
                value={lessonKind}
                onChange={(x) => setLessonKind(x as RateLessonKind)}
                options={RATE_LESSON_KINDS.map((k) => ({
                  value: k,
                  label: RATE_LESSON_KIND_LABELS[k],
                }))}
              />
            </FormField>
            <FormField label={t.mode} required>
              <FieldSelect
                value={mode}
                onChange={(x) => {
                  setMode(x as RateMode);
                  setValue('');
                }}
                options={RATE_MODES.map((k) => ({ value: k, label: RATE_MODE_LABELS[k] }))}
              />
            </FormField>
            <DecimalField
              label={mode === 'PERCENT' ? t.valuePercent : t.valueAmount}
              value={value}
              onChange={setValue}
              kind={mode === 'PERCENT' ? 'percent' : 'money'}
              required
              showRequired={submitted}
            />
            <MonthField
              label={m.common.validFrom}
              value={validFrom}
              onChange={setValidFrom}
              error={submitted && !MONTH_RE.test(validFrom) ? v.month : undefined}
            />
          </div>
          <FormField label={m.common.reason}>
            <Textarea
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </FormField>
          {mutation.isError ? <ServerError error={mutation.error} /> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button
            disabled={mutation.isPending}
            onClick={() => {
              setSubmitted(true);
              if (targetOk && !valueError && MONTH_RE.test(validFrom)) mutation.mutate();
            }}
          >
            {mutation.isPending ? m.common.saving : m.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
