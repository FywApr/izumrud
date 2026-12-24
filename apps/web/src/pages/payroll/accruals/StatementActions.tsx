import type { PayrollStatementDetail } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { FormField } from '@/components/common/FormField';
import { Money } from '@/components/finance/finance-ui';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { FieldSelect } from '@/pages/employees/FieldSelect';
import { payrollApi } from '@/shared/api/payroll-api';
import { payrollCalcApi } from '@/shared/api/payroll-calc-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { decimalError, normalizeDecimal } from '../settings/payroll-validation';
import { ActionError, ReasonDialog } from './accruals-ui';
import { currentLineValue, newRequestKey, type PayrollRights } from './accruals-utils';

const refreshKey = ['payroll-calc'] as const;

/** Комментарии руководителя: список (текст, автор, дата) и добавление (ТЗ 2.3.17). */
export function CommentsBlock({
  detail,
  canComment,
}: {
  detail: PayrollStatementDetail;
  canComment: boolean;
}) {
  const m = useMessages().pay.acc.comments;
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [touched, setTouched] = useState(false);
  const empty = text.trim() === '';
  const add = useMutation({
    mutationFn: () => payrollCalcApi.addComment(detail.id, text.trim()),
    onSuccess: () => {
      setText('');
      setTouched(false);
      toast.success(m.added);
      void qc.invalidateQueries({ queryKey: refreshKey });
    },
  });
  return (
    <section aria-label={m.title} className="space-y-2">
      <h3 className="text-sm font-semibold">{m.title}</h3>
      {detail.comments.length === 0 ? (
        <p className="text-sm text-muted-foreground">{m.empty}</p>
      ) : (
        <ul className="space-y-2">
          {detail.comments.map((c) => (
            <li key={c.id} className="rounded-lg border p-2 text-sm">
              <p className="break-words whitespace-pre-wrap">{c.text}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {c.authorName ?? m.author} · {formatDateTime(c.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {canComment ? (
        <form
          noValidate
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (!empty) add.mutate();
          }}
        >
          <FormField label={m.label} error={touched && empty ? m.required : undefined}>
            <Textarea
              rows={2}
              maxLength={4000}
              value={text}
              placeholder={m.placeholder}
              onChange={(e) => setText(e.target.value)}
            />
          </FormField>
          <ActionError error={add.error} />
          <Button type="submit" size="sm" disabled={add.isPending}>
            {m.add}
          </Button>
        </form>
      ) : null}
    </section>
  );
}

/** Корректировки: история «было → стало» и форма (основание обязательно, ТЗ 2.3.13). */
export function CorrectionsBlock({
  detail,
  canEdit,
}: {
  detail: PayrollStatementDetail;
  canEdit: boolean;
}) {
  const acc = useMessages().pay;
  const m = acc.acc.corrections;
  const qc = useQueryClient();
  const [lineKey, setLineKey] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const [key, setKey] = useState(newRequestKey);
  const lines = detail.lines.filter((l) => l.block !== 'CORRECTION');
  const line = lines.find((l) => l.lineKey === lineKey);
  const current = line ? currentLineValue(detail, line) : null;
  const amountError = decimalError(amount, 'money', acc.validation, true);
  const reasonEmpty = reason.trim() === '';
  const valid = Boolean(line) && !amountError && !reasonEmpty;
  const create = useMutation({
    mutationFn: () =>
      payrollCalcApi.createCorrection(detail.id, {
        lineKey,
        newAmount: normalizeDecimal(amount),
        reason: reason.trim(),
        requestKey: key,
      }),
    onSuccess: () => {
      setLineKey('');
      setAmount('');
      setReason('');
      setTouched(false);
      setKey(newRequestKey());
      toast.success(m.saved);
      void qc.invalidateQueries({ queryKey: refreshKey });
    },
  });
  return (
    <section aria-label={m.title} className="space-y-2">
      <h3 className="text-sm font-semibold">{m.title}</h3>
      {detail.corrections.length === 0 ? (
        <p className="text-sm text-muted-foreground">{m.empty}</p>
      ) : (
        <ul className="space-y-2">
          {detail.corrections.map((c) => (
            <li key={c.id} className="rounded-lg border p-2 text-sm" data-testid="correction-item">
              <p className="font-medium break-words">
                {detail.lines.find((l) => l.lineKey === c.lineKey)?.label ?? c.lineKey}
              </p>
              <p className="flex flex-wrap items-center gap-1">
                <Money value={c.oldValue} /> → <Money value={c.newValue} strong />
                <span className="text-xs text-muted-foreground">
                  ({m.delta}: <Money value={c.delta} />)
                </span>
              </p>
              <p className="break-words text-muted-foreground">{c.reason}</p>
              <p className="text-xs text-muted-foreground">
                {c.authorName ?? '—'} · {formatDateTime(c.createdAt)} · {m.target}: {c.targetMonth}
              </p>
            </li>
          ))}
        </ul>
      )}
      {canEdit ? (
        <form
          noValidate
          className="space-y-3 rounded-xl border p-3"
          aria-label={m.add}
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (valid) create.mutate();
          }}
        >
          <h4 className="text-sm font-medium">{m.add}</h4>
          {detail.periodStatus !== 'DRAFT' ? (
            <p className="text-xs text-muted-foreground">{m.laterPeriod}</p>
          ) : null}
          <FormField label={m.line} required error={touched && !line ? m.lineRequired : undefined}>
            <FieldSelect
              value={lineKey}
              onChange={setLineKey}
              placeholder={m.pickLine}
              options={lines.map((l) => ({ value: l.lineKey, label: l.label }))}
            />
          </FormField>
          {line ? (
            <p className="text-sm">
              {m.current}: {current === null ? '—' : <Money value={current} strong />}
            </p>
          ) : null}
          <FormField
            label={m.newValue}
            required
            error={(touched || amount.trim() !== '') && amountError ? amountError : undefined}
          >
            <Input
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </FormField>
          <FormField
            label={m.reason}
            required
            error={touched && reasonEmpty ? m.reasonRequired : undefined}
          >
            <Textarea
              rows={2}
              maxLength={2000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </FormField>
          <ActionError error={create.error} />
          <Button type="submit" size="sm" disabled={create.isPending}>
            {m.submit}
          </Button>
        </form>
      ) : null}
    </section>
  );
}

/** Разовые доплаты/удержания сотрудника за месяц: список, добавление (только утверждённые типы), отмена. */
export function OneOffBlock({
  detail,
  organizationId,
  rights,
}: {
  detail: PayrollStatementDetail;
  organizationId: string;
  rights: PayrollRights;
}) {
  const msgs = useMessages();
  const acc = msgs.pay;
  const home = msgs.home;
  const m = acc.acc.oneOff;
  const qc = useQueryClient();
  const editable = rights.canCorrect && detail.periodStatus === 'DRAFT' && detail.isCurrent;
  const [kind, setKind] = useState<'BONUS' | 'DEDUCTION'>('BONUS');
  const [typeId, setTypeId] = useState('');
  const [voucher, setVoucher] = useState(false);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const [key, setKey] = useState(newRequestKey);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const types = useQuery({
    queryKey: ['payroll', 'item-types', organizationId, false],
    queryFn: () => payrollApi.itemTypes(organizationId, false),
    enabled: editable,
  });
  const options = (types.data ?? []).filter(
    (t) => t.kind === kind && t.status === 'ACTIVE' && t.approved,
  );
  const amountError = decimalError(amount, 'money', acc.validation, true);
  const positive = !amountError && /[1-9]/.test(amount);
  const reasonEmpty = reason.trim() === '';
  const create = useMutation({
    mutationFn: () =>
      payrollCalcApi.createOneOff({
        organizationId,
        employeeId: detail.employeeId,
        month: detail.month,
        kind,
        amount: normalizeDecimal(amount),
        reason: reason.trim(),
        itemTypeId: voucher ? undefined : typeId || undefined,
        voucherAdjustment: voucher || undefined,
        requestKey: key,
      }),
    onSuccess: () => {
      setAmount('');
      setReason('');
      setTypeId('');
      setVoucher(false);
      setTouched(false);
      setKey(newRequestKey());
      toast.success(m.saved);
      void qc.invalidateQueries({ queryKey: refreshKey });
    },
  });
  const cancel = useMutation({
    mutationFn: (r: string) => payrollCalcApi.cancelOneOff(cancelId!, r),
    onSuccess: () => {
      setCancelId(null);
      toast.success(m.cancelled);
      void qc.invalidateQueries({ queryKey: refreshKey });
    },
  });
  return (
    <section aria-label={m.title} className="space-y-2">
      <h3 className="text-sm font-semibold">{m.title}</h3>
      {detail.oneOffItems.length === 0 ? (
        <p className="text-sm text-muted-foreground">{m.empty}</p>
      ) : (
        <ul className="space-y-2">
          {detail.oneOffItems.map((o) => {
            const name = `${m.kinds[o.kind]} ${o.itemTypeName ?? ''}`.trim();
            return (
              <li key={o.id} className="rounded-lg border p-2 text-sm" data-testid="oneoff-item">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{name}</span>
                  <Money value={o.amount} strong />
                </div>
                <p className="break-words text-muted-foreground">{o.reason}</p>
                <p className="text-xs text-muted-foreground">
                  {o.authorName ?? '—'} · {formatDateTime(o.createdAt)}
                </p>
                {o.cancelledAt ? (
                  <p className="text-xs text-destructive">
                    {m.cancelledBadge}: {o.cancelReason}
                  </p>
                ) : editable ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-1"
                    aria-label={m.cancelFor(name)}
                    onClick={() => {
                      cancel.reset();
                      setCancelId(o.id);
                    }}
                  >
                    {m.cancel}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {rights.canCorrect && !editable ? (
        <p className="text-xs text-muted-foreground">{m.onlyDraft}</p>
      ) : null}
      {editable ? (
        <form
          noValidate
          className="space-y-3 rounded-xl border p-3"
          aria-label={m.add}
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (positive && !reasonEmpty) create.mutate();
          }}
        >
          <h4 className="text-sm font-medium">{m.add}</h4>
          <FormField label={m.kind} required>
            <FieldSelect
              value={kind}
              onChange={(v) => {
                setKind(v === 'DEDUCTION' ? 'DEDUCTION' : 'BONUS');
                setTypeId('');
              }}
              options={[
                { value: 'BONUS', label: m.kinds.BONUS! },
                { value: 'DEDUCTION', label: m.kinds.DEDUCTION! },
              ]}
            />
          </FormField>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox
              checked={voucher}
              onCheckedChange={(v) => setVoucher(v === true)}
              data-testid="oneoff-voucher"
              className="mt-0.5"
            />
            <span>
              {home.payroll.voucherAdjustment}
              <span className="block text-xs text-muted-foreground">
                {home.payroll.voucherAdjustmentHint}
              </span>
            </span>
          </label>
          <FormField label={m.itemType} description={m.onlyApproved}>
            <FieldSelect
              value={voucher ? '' : typeId}
              disabled={voucher}
              onChange={setTypeId}
              emptyLabel={m.noType}
              options={options.map((t) => ({ value: t.id, label: t.name }))}
            />
          </FormField>
          {types.isError ? <p className="text-xs text-destructive">{m.typesFailed}</p> : null}
          <FormField
            label={m.amount}
            required
            error={
              (touched || amount.trim() !== '') && !positive
                ? (amountError ?? acc.validation.money)
                : undefined
            }
          >
            <Input
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </FormField>
          <FormField
            label={m.reason}
            required
            error={touched && reasonEmpty ? m.reasonRequired : undefined}
          >
            <Textarea
              rows={2}
              maxLength={2000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </FormField>
          <ActionError error={create.error} />
          <Button type="submit" size="sm" disabled={create.isPending}>
            {m.submit}
          </Button>
        </form>
      ) : null}
      <ReasonDialog
        open={cancelId !== null}
        onOpenChange={(o) => !o && setCancelId(null)}
        title={m.cancelTitle}
        label={m.cancelReason}
        requiredMessage={m.cancelReasonRequired}
        confirmLabel={m.cancelConfirm}
        pending={cancel.isPending}
        error={cancel.error}
        onSubmit={(r) => cancel.mutate(r)}
      />
    </section>
  );
}
