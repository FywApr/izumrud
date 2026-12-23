import { zodResolver } from '@hookform/resolvers/zod';
import {
  FRANCHISE_REPORT_PERIODICITIES,
  FRANCHISE_REPORT_PERIODICITY_LABELS,
  PERMISSIONS,
  type FranchiseReportTypeView,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FormField } from '@/components/common/FormField';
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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { franchiseReportsApi } from '@/shared/api/franchise-reports-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { actionErrorMessage, nullIfEmpty } from '../franchise-utils';
import { reportKeys } from './report-utils';

interface Values {
  name: string;
  description: string;
  periodicity: (typeof FRANCHISE_REPORT_PERIODICITIES)[number];
  dueDay: string;
  mandatory: boolean;
  minFiles: string;
  active: boolean;
}

function TypeDialog({
  type,
  onOpenChange,
}: {
  type: FranchiseReportTypeView | null;
  onOpenChange: (open: boolean) => void;
}) {
  const all = useMessages();
  const t = all.frr.types;
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(
    () =>
      z.object({
        name: z.string().trim().min(1, t.errors.name).max(255),
        description: z.string().trim().max(2000),
        periodicity: z.enum(FRANCHISE_REPORT_PERIODICITIES),
        dueDay: z
          .string()
          .trim()
          .refine(
            (v) => v === '' || (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 28),
            t.errors.dueDay,
          ),
        mandatory: z.boolean(),
        minFiles: z
          .string()
          .trim()
          .regex(/^\d+$/, t.errors.minFiles)
          .refine((v) => Number(v) <= 30, t.errors.minFiles),
        active: z.boolean(),
      }),
    [t],
  );
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: type?.name ?? '',
      description: type?.description ?? '',
      periodicity: type?.periodicity ?? 'MONTHLY',
      dueDay: type?.dueDay ? String(type.dueDay) : '',
      mandatory: type?.mandatory ?? true,
      minFiles: String(type?.minFiles ?? 1),
      active: type?.active ?? true,
    },
  });
  const periodicity = useWatch({ control: form.control, name: 'periodicity' });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      type
        ? franchiseReportsApi.updateType(type.id, {
            name: v.name,
            description: nullIfEmpty(v.description),
            ...(v.dueDay && type.periodicity !== 'ONE_TIME' ? { dueDay: Number(v.dueDay) } : {}),
            mandatory: v.mandatory,
            minFiles: Number(v.minFiles),
            active: v.active,
          })
        : franchiseReportsApi.createType({
            name: v.name,
            description: nullIfEmpty(v.description),
            periodicity: v.periodicity,
            ...(v.periodicity !== 'ONE_TIME' && v.dueDay ? { dueDay: Number(v.dueDay) } : {}),
            mandatory: v.mandatory,
            minFiles: Number(v.minFiles),
          }),
    onSuccess: () => {
      toast.success(t.saved);
      void qc.invalidateQueries({ queryKey: reportKeys.types });
      onOpenChange(false);
    },
    onError: (e) => setError(actionErrorMessage(e, all.fr.common.saveFailed)),
  });
  const errors = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{type ? t.editTitle : t.createTitle}</DialogTitle>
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
          <FormField label={t.fields.name} required error={errors.name}>
            <Input autoComplete="off" {...form.register('name')} />
          </FormField>
          <FormField label={t.fields.description} error={errors.description}>
            <Textarea rows={2} {...form.register('description')} />
          </FormField>
          <FormField
            label={t.fields.periodicity}
            description={type ? t.periodicityLocked : undefined}
          >
            <Controller
              control={form.control}
              name="periodicity"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange} disabled={Boolean(type)}>
                  <SelectTrigger aria-label={t.fields.periodicity} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {FRANCHISE_REPORT_PERIODICITIES.map((p) => (
                      <SelectItem key={p} value={p}>
                        {FRANCHISE_REPORT_PERIODICITY_LABELS[p]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          {periodicity !== 'ONE_TIME' ? (
            <FormField
              label={t.fields.dueDay}
              error={errors.dueDay}
              description={t.fields.dueDayHint}
            >
              <Input inputMode="numeric" autoComplete="off" {...form.register('dueDay')} />
            </FormField>
          ) : null}
          <FormField label={t.fields.minFiles} required error={errors.minFiles}>
            <Input inputMode="numeric" autoComplete="off" {...form.register('minFiles')} />
          </FormField>
          <div className="flex items-center gap-2">
            <Controller
              control={form.control}
              name="mandatory"
              render={({ field }) => (
                <Checkbox
                  id="type-mandatory"
                  checked={field.value}
                  onCheckedChange={(v) => field.onChange(v === true)}
                />
              )}
            />
            <Label htmlFor="type-mandatory">{t.fields.mandatory}</Label>
          </div>
          {type ? (
            <div className="flex items-center gap-2">
              <Controller
                control={form.control}
                name="active"
                render={({ field }) => (
                  <Checkbox
                    id="type-active"
                    checked={field.value}
                    onCheckedChange={(v) => field.onChange(v === true)}
                  />
                )}
              />
              <Label htmlFor="type-active">{t.fields.active}</Label>
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {all.fr.common.close}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="report-type-save">
              {mutation.isPending ? all.fr.common.saving : all.fr.common.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Справочник типов отчётов (franchise.report_types.manage): периодичность, срок, обязательность, комплектность. */
export function ReportTypesAdmin() {
  const t = useMessages().frr.types;
  const { can, canNetwork } = useAuth();
  const canManage =
    can(PERMISSIONS.FRANCHISE_REPORT_TYPES_MANAGE) &&
    canNetwork(PERMISSIONS.FRANCHISE_REPORT_TYPES_MANAGE);
  const [editing, setEditing] = useState<FranchiseReportTypeView | 'new' | null>(null);
  const query = useQuery({
    queryKey: reportKeys.types,
    queryFn: () => franchiseReportsApi.listTypes(),
  });
  const columns = useMemo<DataTableColumn<FranchiseReportTypeView>[]>(
    () => [
      {
        id: 'name',
        header: t.columns.name,
        cell: ({ row }) => (
          <span className="block min-w-36 font-semibold">{row.original.name}</span>
        ),
      },
      {
        id: 'periodicity',
        header: t.columns.periodicity,
        cell: ({ row }) => FRANCHISE_REPORT_PERIODICITY_LABELS[row.original.periodicity],
      },
      { id: 'dueDay', header: t.columns.dueDay, cell: ({ row }) => t.dueDay(row.original.dueDay) },
      {
        id: 'mandatory',
        header: t.columns.mandatory,
        cell: ({ row }) => (row.original.mandatory ? t.mandatoryYes : t.mandatoryNo),
      },
      {
        id: 'minFiles',
        header: t.columns.minFiles,
        cell: ({ row }) => <span className="tabular-nums">{row.original.minFiles}</span>,
      },
      {
        id: 'active',
        header: t.columns.active,
        cell: ({ row }) => (
          <StatusBadge
            label={row.original.active ? t.active : t.inactive}
            tone={row.original.active ? 'success' : 'neutral'}
          />
        ),
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: () => <span className="sr-only">{t.columns.actions}</span>,
              cell: ({ row }: { row: { original: FranchiseReportTypeView } }) => (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={`${t.edit}: ${row.original.name}`}
                  onClick={() => setEditing(row.original)}
                >
                  <Pencil aria-hidden />
                  {t.edit}
                </Button>
              ),
            } satisfies DataTableColumn<FranchiseReportTypeView>,
          ]
        : []),
    ],
    [t, canManage],
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl text-sm text-muted-foreground">{t.description}</p>
        {canManage ? (
          <Button type="button" onClick={() => setEditing('new')} data-testid="report-type-create">
            <Plus aria-hidden />
            {t.create}
          </Button>
        ) : null}
      </div>
      <DataTable
        columns={columns}
        data={query.data}
        getRowId={(r) => r.id}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        emptyTitle={t.empty}
        emptyDescription={t.emptyHint}
        caption={t.title}
      />
      {editing ? (
        <TypeDialog
          type={editing === 'new' ? null : editing}
          onOpenChange={(o) => !o && setEditing(null)}
        />
      ) : null}
    </div>
  );
}
