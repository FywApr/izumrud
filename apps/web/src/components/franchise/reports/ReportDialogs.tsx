import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  FRANCHISE_REPORT_PERIODICITY_LABELS,
  type FranchiseReportDetailView,
  type FranchiseResponsibleCandidateView,
} from '@izumrud/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { FormField } from '@/components/common/FormField';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { franchiseApi } from '@/shared/api/franchise-api';
import { franchiseReportsApi } from '@/shared/api/franchise-reports-api';
import { useMessages } from '@/shared/i18n';
import { actionErrorMessage } from '../franchise-utils';
import { reportKeys } from './report-utils';
import { useReportRefresh } from './use-report-refresh';

function ErrorLine({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="text-sm font-medium text-destructive">
      {text}
    </p>
  ) : null;
}

interface ReasonDialogProps {
  reportId: string;
  mode: 'return' | 'accept';
  onOpenChange: (open: boolean) => void;
}

/** Возврат на доработку (комментарий обязателен) и принятие (комментарий необязателен). */
export function ReviewDecisionDialog({ reportId, mode, onOpenChange }: ReasonDialogProps) {
  const all = useMessages();
  const m = all.frr;
  const closeLabel = all.fr.common.close;
  const t = mode === 'return' ? m.returnDialog : m.acceptDialog;
  const refresh = useReportRefresh();
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(
    () =>
      z.object({
        comment:
          mode === 'return'
            ? z.string().trim().min(1, m.returnDialog.required).max(4000)
            : z.string().trim().max(4000),
      }),
    [mode, m.returnDialog.required],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { comment: '' } });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      mode === 'return'
        ? franchiseReportsApi.returnForRevision(reportId, v.comment)
        : franchiseReportsApi.accept(reportId, v.comment || undefined),
    onSuccess: (saved) => {
      toast.success(mode === 'return' ? m.detail.returned : m.detail.accepted);
      refresh(saved);
      onOpenChange(false);
    },
    onError: (e) => setError(actionErrorMessage(e, m.detail.actionFailed)),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          <FormField
            label={t.comment}
            required={mode === 'return'}
            error={form.formState.errors.comment}
          >
            <Textarea rows={4} maxLength={4000} {...form.register('comment')} />
          </FormField>
          <ErrorLine text={error} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {closeLabel}
            </Button>
            <Button
              type="submit"
              disabled={mutation.isPending}
              data-testid="report-decision-confirm"
            >
              {t.confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const NONE = '__none__';

/** Смена ответственного за отчёт; кандидаты — пользователи с доступом в организации (права на карточку франчайзи). */
export function ResponsibleDialog({
  report,
  onOpenChange,
}: {
  report: FranchiseReportDetailView;
  onOpenChange: (open: boolean) => void;
}) {
  const all = useMessages();
  const m = all.frr;
  const closeLabel = all.fr.common.close;
  const t = m.responsibleDialog;
  const refresh = useReportRefresh();
  const [value, setValue] = useState(report.responsibleUserId ?? NONE);
  const [error, setError] = useState<string | null>(null);
  const candidates = useQuery({
    queryKey: reportKeys.candidates(report.organizationId),
    queryFn: () => franchiseApi.responsibleCandidates(report.organizationId),
  });
  const mutation = useMutation({
    mutationFn: () => franchiseReportsApi.setResponsible(report.id, value === NONE ? null : value),
    onSuccess: (saved) => {
      toast.success(t.saved);
      refresh(saved);
      onOpenChange(false);
    },
    onError: (e) => setError(actionErrorMessage(e, m.detail.actionFailed)),
  });
  const list: FranchiseResponsibleCandidateView[] = candidates.data ?? [];
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription className="sr-only">{report.typeName}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            mutation.mutate();
          }}
        >
          <FormField label={t.label}>
            <Select value={value} onValueChange={setValue} disabled={candidates.isLoading}>
              <SelectTrigger aria-label={t.label} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{t.none}</SelectItem>
                {list.map((c) => (
                  <SelectItem key={c.userId} value={c.userId}>
                    {c.fullName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <ErrorLine text={candidates.isError ? t.loadError : error} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {closeLabel}
            </Button>
            <Button type="submit" disabled={mutation.isPending || candidates.isLoading}>
              {t.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Ручное создание отчёта (разовые и догоняющие периоды) — только область «Сеть». */
export function ReportCreateDialog({
  organizations,
  onOpenChange,
  onCreated,
}: {
  organizations: Array<{ id: string; name: string }>;
  onOpenChange: (open: boolean) => void;
  onCreated: (id: string) => void;
}) {
  const all = useMessages();
  const m = all.frr;
  const closeLabel = all.fr.common.close;
  const requiredText = all.fr.common.required;
  const t = m.create;
  const refresh = useReportRefresh();
  const [error, setError] = useState<string | null>(null);
  const types = useQuery({
    queryKey: reportKeys.types,
    queryFn: () => franchiseReportsApi.listTypes(),
  });
  const activeTypes = (types.data ?? []).filter((x) => x.active);
  const schema = useMemo(
    () =>
      z.object({
        organizationId: z.string().min(1, requiredText),
        typeId: z.string().min(1, requiredText),
        periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, requiredText),
        dueDate: z.string(),
      }),
    [requiredText],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      organizationId: organizations.length === 1 ? (organizations[0]?.id ?? '') : '',
      typeId: '',
      periodStart: '',
      dueDate: '',
    },
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      franchiseReportsApi.create({
        organizationId: v.organizationId,
        typeId: v.typeId,
        periodStart: v.periodStart,
        ...(v.dueDate ? { dueDate: v.dueDate } : {}),
      }),
    onSuccess: (created) => {
      toast.success(t.created);
      refresh();
      onOpenChange(false);
      onCreated(created.id);
    },
    onError: (e) => setError(actionErrorMessage(e, m.detail.actionFailed)),
  });
  const errors = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            const type = activeTypes.find((x) => x.id === v.typeId);
            if (type?.periodicity === 'ONE_TIME' && !v.dueDate) {
              form.setError('dueDate', { message: t.dueRequired });
              return;
            }
            mutation.mutate(v);
          })}
        >
          <FormField label={t.organization} required error={errors.organizationId}>
            <Controller
              control={form.control}
              name="organizationId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger aria-label={t.organization} className="w-full">
                    <SelectValue placeholder="—" />
                  </SelectTrigger>
                  <SelectContent>
                    {organizations.map((o) => (
                      <SelectItem key={o.id} value={o.id}>
                        {o.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label={t.type} required error={errors.typeId}>
            <Controller
              control={form.control}
              name="typeId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger aria-label={t.type} className="w-full">
                    <SelectValue placeholder="—" />
                  </SelectTrigger>
                  <SelectContent>
                    {activeTypes.map((x) => (
                      <SelectItem key={x.id} value={x.id}>
                        {`${x.name} · ${FRANCHISE_REPORT_PERIODICITY_LABELS[x.periodicity]}`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label={t.periodStart}
              required
              error={errors.periodStart}
              description={t.periodStartHint}
            >
              <ControlledDateField control={form.control} name="periodStart" />
            </FormField>
            <FormField label={t.dueDate} error={errors.dueDate} description={t.dueDateHint}>
              <ControlledDateField control={form.control} name="dueDate" />
            </FormField>
          </div>
          <ErrorLine text={error} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {closeLabel}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="report-create-confirm">
              {t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
