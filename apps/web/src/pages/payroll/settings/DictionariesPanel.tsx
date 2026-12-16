import {
  PAYROLL_BASE_REFS,
  PAYROLL_BASE_REF_LABELS,
  PAYROLL_ITEM_KINDS,
  TAX_PAYERS,
  type PayrollBaseRef,
  type PayrollItemKind,
  type PayrollItemTypeView,
  type PayrollValueMode,
  type TaxPayer,
  type TaxRuleVersionView,
  type TaxRuleView,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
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
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { FieldSelect } from '@/pages/employees/FieldSelect';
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

function ApprovalBadge({ approved }: { approved: boolean }) {
  const d = useMessages().pay.dict;
  return (
    <StatusBadge
      label={approved ? d.approved : d.notApproved}
      tone={approved ? 'success' : 'warning'}
    />
  );
}

/** Кнопка утверждения: показывается только при праве payroll.taxes.approve (сервер проверяет повторно). */
export function ApprovalButton({
  approved,
  label,
  pending,
  onClick,
}: {
  approved: boolean;
  label: string;
  pending?: boolean;
  onClick: () => void;
}) {
  const { canApprove } = usePayrollRights();
  const d = useMessages().pay.dict;
  if (!canApprove) return null;
  return (
    <Button
      size="sm"
      variant={approved ? 'outline' : 'default'}
      disabled={pending}
      aria-label={label}
      onClick={onClick}
    >
      {approved ? d.revoke : d.approve}
    </Button>
  );
}

const valueText = (mode: PayrollValueMode, amount: string | null, percent: string | null) =>
  mode === 'FIXED' ? formatMoney(amount) : mode === 'PERCENT' ? formatPercentStr(percent) : '—';

/** Справочники «Бонусы и удержания» и «Налоги и отчисления» (ТЗ 2.3.11, 2.3.15). */
export function DictionariesPanel({ organizationId }: { organizationId: string }) {
  const m = useMessages().pay;
  const d = m.dict;
  const { canManage } = usePayrollRights();
  return (
    <div className="space-y-6">
      <div
        role="note"
        className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
      >
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p>{d.warning}</p>
      </div>
      {!canManage ? <ReadOnlyNotice /> : null}
      <ItemsSection organizationId={organizationId} />
      <TaxesSection organizationId={organizationId} />
    </div>
  );
}

function ItemsSection({ organizationId }: { organizationId: string }) {
  const m = useMessages().pay;
  const d = m.dict;
  const { canManage } = usePayrollRights();
  const queryClient = useQueryClient();
  const [includeArchived, setIncludeArchived] = useState(false);
  const [editing, setEditing] = useState<PayrollItemTypeView | 'new' | null>(null);
  const list = useQuery({
    queryKey: ['payroll', 'item-types', organizationId, includeArchived],
    queryFn: () => payrollApi.itemTypes(organizationId, includeArchived),
  });
  const approval = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) =>
      payrollApi.setItemApproval(id, approve),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payroll', 'item-types'] });
      toast.success(m.common.saved);
    },
  });
  return (
    <section aria-labelledby="items-title" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="items-title" className="text-base font-semibold">
          {d.itemsTitle}
        </h3>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={includeArchived}
              onCheckedChange={(c) => setIncludeArchived(c === true)}
            />
            {d.includeArchived}
          </label>
          {canManage ? (
            <Button size="sm" onClick={() => setEditing('new')}>
              <Plus aria-hidden />
              {d.addItem}
            </Button>
          ) : null}
        </div>
      </div>
      {approval.isError ? <ServerError error={approval.error} /> : null}
      {list.isPending ? (
        <LoadingSkeleton variant="table" />
      ) : list.isError ? (
        <ErrorState
          description={toApiError(list.error).message}
          requestId={toApiError(list.error).requestId}
          onRetry={() => void list.refetch()}
        />
      ) : list.data.length === 0 ? (
        <EmptyState title={d.itemsEmpty} />
      ) : (
        <div className="surface overflow-x-auto" data-testid="items-table">
          <Table>
            <caption className="sr-only">{d.itemsTitle}</caption>
            <TableHeader className="bg-muted/50">
              <TableRow>
                <TableHead>{d.itemColumns.name}</TableHead>
                <TableHead>{d.itemColumns.kind}</TableHead>
                <TableHead className="text-right">{d.itemColumns.value}</TableHead>
                <TableHead>{d.itemColumns.base}</TableHead>
                <TableHead>{d.itemColumns.status}</TableHead>
                <TableHead>
                  <span className="sr-only">{m.payTerms.columns.actions}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.data.map((it) => (
                <TableRow key={it.id}>
                  <TableCell className="font-medium">
                    {it.name}
                    {it.status === 'ARCHIVED' ? (
                      <span className="ml-2 text-xs text-muted-foreground">
                        ({m.common.archived})
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>{d.kinds[it.kind]}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {valueText(it.valueMode, it.amountValue, it.percentValue)}
                  </TableCell>
                  <TableCell>{it.baseRef ? PAYROLL_BASE_REF_LABELS[it.baseRef] : '—'}</TableCell>
                  <TableCell>
                    <ApprovalBadge approved={it.approved} />
                  </TableCell>
                  <TableCell className="space-x-2 whitespace-nowrap text-right">
                    {canManage ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`${m.common.edit}: ${it.name}`}
                        onClick={() => setEditing(it)}
                      >
                        {m.common.edit}
                      </Button>
                    ) : null}
                    <ApprovalButton
                      approved={it.approved}
                      label={it.approved ? d.revokeItemAria(it.name) : d.approveItemAria(it.name)}
                      pending={approval.isPending}
                      onClick={() => approval.mutate({ id: it.id, approve: !it.approved })}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {editing ? (
        <ItemDialog
          organizationId={organizationId}
          item={editing === 'new' ? null : editing}
          onOpenChange={(o) => !o && setEditing(null)}
        />
      ) : null}
    </section>
  );
}

function ItemDialog({
  organizationId,
  item,
  onOpenChange,
}: {
  organizationId: string;
  item: PayrollItemTypeView | null;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages().pay;
  const f = m.dict.itemForm;
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<PayrollItemKind>(item?.kind ?? 'BONUS');
  const [name, setName] = useState(item?.name ?? '');
  const [mode, setMode] = useState<PayrollValueMode>(item?.valueMode ?? 'NONE');
  const [value, setValue] = useState(
    item ? (item.valueMode === 'FIXED' ? (item.amountValue ?? '') : (item.percentValue ?? '')) : '',
  );
  const [baseRef, setBaseRef] = useState<PayrollBaseRef | ''>(item?.baseRef ?? '');
  const [archived, setArchived] = useState(item?.status === 'ARCHIVED');
  const [submitted, setSubmitted] = useState(false);
  const valueError =
    mode === 'NONE'
      ? null
      : decimalError(value, mode === 'FIXED' ? 'money' : 'percent', m.validation, true);
  const mutation = useMutation({
    mutationFn: () => {
      const common = {
        name: name.trim(),
        valueMode: mode,
        ...(mode !== 'NONE' ? { value: normalizeDecimal(value) } : {}),
        ...(baseRef ? { baseRef } : {}),
      };
      return item
        ? payrollApi.updateItemType(item.id, {
            ...common,
            status: archived ? 'ARCHIVED' : 'ACTIVE',
          })
        : payrollApi.createItemType({ organizationId, kind, ...common });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payroll', 'item-types'] });
      toast.success(m.common.saved);
      onOpenChange(false);
    },
  });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{item ? f.editTitle : f.createTitle}</DialogTitle>
          <DialogDescription>{m.dict.warning}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {!item ? (
            <FormField label={f.kind} required>
              <FieldSelect
                value={kind}
                onChange={(x) => setKind(x as PayrollItemKind)}
                options={PAYROLL_ITEM_KINDS.map((k) => ({ value: k, label: m.dict.kinds[k] ?? k }))}
              />
            </FormField>
          ) : null}
          <FormField
            label={f.name}
            required
            error={submitted && !name.trim() ? m.validation.required : undefined}
          >
            <Input maxLength={255} value={name} onChange={(e) => setName(e.target.value)} />
          </FormField>
          <FormField label={f.valueMode}>
            <FieldSelect
              value={mode}
              onChange={(x) => {
                setMode(x as PayrollValueMode);
                setValue('');
              }}
              options={(['NONE', 'FIXED', 'PERCENT'] as const).map((k) => ({
                value: k,
                label: m.dict.valueModes[k] ?? k,
              }))}
            />
          </FormField>
          {mode !== 'NONE' ? (
            <DecimalField
              label={mode === 'FIXED' ? f.amount : f.percent}
              value={value}
              onChange={setValue}
              kind={mode === 'FIXED' ? 'money' : 'percent'}
              required
              showRequired={submitted}
            />
          ) : null}
          <FormField label={f.base}>
            <FieldSelect
              value={baseRef}
              onChange={(x) => setBaseRef(x as PayrollBaseRef | '')}
              emptyLabel={f.baseNone}
              options={PAYROLL_BASE_REFS.map((b) => ({
                value: b,
                label: PAYROLL_BASE_REF_LABELS[b],
              }))}
            />
          </FormField>
          {item ? (
            <>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={archived} onCheckedChange={(c) => setArchived(c === true)} />
                {f.archive}
              </label>
              <p className="text-xs text-muted-foreground">{f.changeResets}</p>
            </>
          ) : null}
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
              if (name.trim() && !valueError) mutation.mutate();
            }}
          >
            {mutation.isPending ? m.common.saving : m.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TaxesSection({ organizationId }: { organizationId: string }) {
  const m = useMessages().pay;
  const d = m.dict;
  const { canManage } = usePayrollRights();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<{ rule: TaxRuleView | null } | null>(null);
  const list = useQuery({
    queryKey: ['payroll', 'tax-rules', organizationId],
    queryFn: () => payrollApi.taxRules(organizationId),
  });
  const approval = useMutation({
    mutationFn: ({ rule, version, approve }: { rule: string; version: string; approve: boolean }) =>
      payrollApi.setTaxVersionApproval(rule, version, approve),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payroll', 'tax-rules'] });
      toast.success(m.common.saved);
    },
  });
  return (
    <section aria-labelledby="taxes-title" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="taxes-title" className="text-base font-semibold">
          {d.taxesTitle}
        </h3>
        {canManage ? (
          <Button size="sm" onClick={() => setDialog({ rule: null })}>
            <Plus aria-hidden />
            {d.addTax}
          </Button>
        ) : null}
      </div>
      {approval.isError ? <ServerError error={approval.error} /> : null}
      {list.isPending ? (
        <LoadingSkeleton variant="table" />
      ) : list.isError ? (
        <ErrorState
          description={toApiError(list.error).message}
          requestId={toApiError(list.error).requestId}
          onRetry={() => void list.refetch()}
        />
      ) : list.data.length === 0 ? (
        <EmptyState title={d.taxesEmpty} />
      ) : (
        <div className="space-y-3" data-testid="taxes-list">
          {list.data.map((rule) => (
            <div key={rule.id} className="surface overflow-x-auto">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
                <h4 className="font-medium">{rule.name}</h4>
                {canManage ? (
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`${d.addTaxVersion}: ${rule.name}`}
                    onClick={() => setDialog({ rule })}
                  >
                    {d.addTaxVersion}
                  </Button>
                ) : null}
              </div>
              <Table>
                <caption className="sr-only">{rule.name}</caption>
                <TableHeader className="bg-muted/50">
                  <TableRow>
                    <TableHead>{d.taxColumns.value}</TableHead>
                    <TableHead>{d.taxColumns.base}</TableHead>
                    <TableHead>{d.taxColumns.payer}</TableHead>
                    <TableHead>{d.taxColumns.from}</TableHead>
                    <TableHead>{d.taxColumns.status}</TableHead>
                    <TableHead>
                      <span className="sr-only">{m.payTerms.columns.actions}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rule.versions.map((v: TaxRuleVersionView) => (
                    <TableRow key={v.id}>
                      <TableCell className="tabular-nums">
                        {valueText(v.valueMode, v.amountValue, v.percentValue)}
                      </TableCell>
                      <TableCell>{PAYROLL_BASE_REF_LABELS[v.baseRef]}</TableCell>
                      <TableCell>{d.payers[v.payer] ?? v.payer}</TableCell>
                      <TableCell>
                        {formatMonthLabel(v.validFrom)}
                        {v.validTo ? ` — ${formatMonthLabel(v.validTo)}` : ''}
                      </TableCell>
                      <TableCell>
                        <ApprovalBadge approved={v.approved} />
                      </TableCell>
                      <TableCell className="text-right">
                        <ApprovalButton
                          approved={v.approved}
                          label={
                            v.approved ? d.revokeItemAria(rule.name) : d.approveItemAria(rule.name)
                          }
                          pending={approval.isPending}
                          onClick={() =>
                            approval.mutate({ rule: rule.id, version: v.id, approve: !v.approved })
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ))}
        </div>
      )}
      {dialog ? (
        <TaxDialog
          organizationId={organizationId}
          rule={dialog.rule}
          onOpenChange={(o) => !o && setDialog(null)}
        />
      ) : null}
    </section>
  );
}

function TaxDialog({
  organizationId,
  rule,
  onOpenChange,
}: {
  organizationId: string;
  rule: TaxRuleView | null;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages().pay;
  const f = m.dict.taxForm;
  const queryClient = useQueryClient();
  const last = rule?.versions[0];
  const [name, setName] = useState('');
  const [baseRef, setBaseRef] = useState<PayrollBaseRef>(last?.baseRef ?? 'SALARY');
  const [mode, setMode] = useState<'FIXED' | 'PERCENT'>(last?.valueMode ?? 'PERCENT');
  const [value, setValue] = useState('');
  const [payer, setPayer] = useState<TaxPayer>(last?.payer ?? 'EMPLOYEE');
  const [validFrom, setValidFrom] = useState(currentMonth());
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const valueError = decimalError(
    value,
    mode === 'FIXED' ? 'money' : 'percent',
    m.validation,
    true,
  );
  const mutation = useMutation({
    mutationFn: () => {
      const body = {
        baseRef,
        valueMode: mode,
        value: normalizeDecimal(value),
        payer,
        validFrom,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      };
      return rule
        ? payrollApi.addTaxVersion(rule.id, body)
        : payrollApi.createTaxRule({ ...body, organizationId, name: name.trim() });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payroll', 'tax-rules'] });
      toast.success(m.common.saved);
      onOpenChange(false);
    },
  });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{rule ? `${f.versionTitle}: ${rule.name}` : f.createTitle}</DialogTitle>
          <DialogDescription>{f.note}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {!rule ? (
            <FormField
              label={f.name}
              required
              error={submitted && !name.trim() ? m.validation.required : undefined}
            >
              <Input maxLength={255} value={name} onChange={(e) => setName(e.target.value)} />
            </FormField>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={f.base} required>
              <FieldSelect
                value={baseRef}
                onChange={(x) => setBaseRef(x as PayrollBaseRef)}
                options={PAYROLL_BASE_REFS.map((b) => ({
                  value: b,
                  label: PAYROLL_BASE_REF_LABELS[b],
                }))}
              />
            </FormField>
            <FormField label={f.payer} required>
              <FieldSelect
                value={payer}
                onChange={(x) => setPayer(x as TaxPayer)}
                options={TAX_PAYERS.map((p) => ({ value: p, label: m.dict.payers[p] ?? p }))}
              />
            </FormField>
            <FormField label={f.valueMode} required>
              <FieldSelect
                value={mode}
                onChange={(x) => {
                  setMode(x as 'FIXED' | 'PERCENT');
                  setValue('');
                }}
                options={[
                  { value: 'PERCENT', label: m.dict.valueModes.PERCENT! },
                  { value: 'FIXED', label: m.dict.valueModes.FIXED! },
                ]}
              />
            </FormField>
            <DecimalField
              label={mode === 'FIXED' ? f.amount : f.percent}
              value={value}
              onChange={setValue}
              kind={mode === 'FIXED' ? 'money' : 'percent'}
              required
              showRequired={submitted}
            />
            <MonthField
              label={m.common.validFrom}
              value={validFrom}
              onChange={setValidFrom}
              error={submitted && !MONTH_RE.test(validFrom) ? m.validation.month : undefined}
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
              if ((rule || name.trim()) && !valueError && MONTH_RE.test(validFrom))
                mutation.mutate();
            }}
          >
            {mutation.isPending ? m.common.saving : m.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
