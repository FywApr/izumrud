import { PERMISSIONS, type ExpenseCategoryView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { expensesApi } from '@/shared/api/pnl-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { actionErrorMessage } from './pnl-utils';

function CategoryRow({
  c,
  onSave,
  busy,
}: {
  c: ExpenseCategoryView;
  onSave: (id: string, body: { name?: string; status?: 'ACTIVE' | 'ARCHIVED' }) => void;
  busy: boolean;
}) {
  const t = useMessages().exp.categories;
  const st = useMessages().pnl.status;
  const [name, setName] = useState(c.name);
  const changed = name.trim() !== c.name && name.trim().length > 0 && name.trim().length <= 120;
  return (
    <li className="flex flex-wrap items-center gap-2 py-2">
      <Input
        aria-label={t.nameLabel(c.name)}
        className="min-w-40 flex-1"
        value={name}
        maxLength={120}
        disabled={c.isBase || busy}
        onChange={(e) => setName(e.target.value)}
      />
      <span className="text-xs text-muted-foreground">
        {[
          c.isBase ? t.base : null,
          c.isPayroll ? t.payroll : null,
          c.status === 'ARCHIVED' ? st.ARCHIVED : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
      {!c.isBase ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!changed || busy}
          onClick={() => onSave(c.id, { name: name.trim() })}
        >
          {t.save}
        </Button>
      ) : null}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => onSave(c.id, { status: c.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE' })}
      >
        {c.status === 'ACTIVE' ? t.archive : t.restore}
        <span className="sr-only"> {c.name}</span>
      </Button>
    </li>
  );
}

function Body({ organizationId }: { organizationId: string | undefined }) {
  const m = useMessages();
  const t = m.exp.categories;
  const { can } = useAuth();
  const qc = useQueryClient();
  const [archived, setArchived] = useState(false);
  const [name, setName] = useState('');
  const [isPayroll, setIsPayroll] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['expenses', 'categories', organizationId, archived],
    queryFn: () => expensesApi.categories(organizationId, archived),
  });
  const done = () => {
    toast.success(t.saved);
    void qc.invalidateQueries({ queryKey: ['expenses', 'categories'] });
  };
  const create = useMutation({
    mutationFn: () =>
      expensesApi.createCategory({
        ...(organizationId ? { organizationId } : {}),
        name: name.trim(),
        ...(isPayroll ? { isPayroll: true } : {}),
      }),
    onSuccess: () => {
      setName('');
      setIsPayroll(false);
      done();
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.failed, m)),
  });
  const update = useMutation({
    mutationFn: (v: { id: string; body: { name?: string; status?: 'ACTIVE' | 'ARCHIVED' } }) =>
      expensesApi.updateCategory(v.id, v.body),
    onSuccess: done,
    onError: (e) => toast.error(actionErrorMessage(e, t.failed, m)),
  });

  return (
    <div className="space-y-4">
      <form
        noValidate
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          const v = name.trim();
          if (!v) return setNameError(t.nameRequired);
          if (v.length > 120) return setNameError(t.nameMax);
          setNameError(null);
          create.mutate();
        }}
      >
        <Label htmlFor="cat-name">{t.name}</Label>
        <div className="flex flex-wrap gap-2">
          <Input
            id="cat-name"
            className="min-w-48 flex-1"
            value={name}
            maxLength={120}
            aria-invalid={nameError ? true : undefined}
            onChange={(e) => setName(e.target.value)}
          />
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? t.adding : t.add}
          </Button>
        </div>
        {can(PERMISSIONS.EXPENSES_PAYROLL_MANUAL) ? (
          <div className="flex items-center gap-2">
            <Checkbox
              id="cat-payroll"
              checked={isPayroll}
              onCheckedChange={(v) => setIsPayroll(v === true)}
            />
            <Label htmlFor="cat-payroll">{t.isPayroll}</Label>
          </div>
        ) : null}
        {nameError ? (
          <p role="alert" className="text-xs font-medium text-destructive">
            {nameError}
          </p>
        ) : null}
      </form>
      <div className="flex items-center gap-2">
        <Checkbox
          id="cat-archived"
          checked={archived}
          onCheckedChange={(v) => setArchived(v === true)}
        />
        <Label htmlFor="cat-archived">{t.showArchived}</Label>
      </div>
      {q.isLoading ? <LoadingSkeleton variant="table" /> : null}
      {q.isError ? (
        <ErrorState title={t.loadError} error={q.error} onRetry={() => void q.refetch()} />
      ) : null}
      {q.data && q.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.empty}</p>
      ) : null}
      {q.data && q.data.length > 0 ? (
        <ul aria-label={t.listLabel} className="divide-y">
          {q.data.map((c) => (
            <CategoryRow
              key={`${c.id}-${c.name}-${c.status}`}
              c={c}
              busy={update.isPending}
              onSave={(id, body) => update.mutate({ id, body })}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Справочник статей расходов: добавление, переименование, архивирование (базовые — только архив). */
export function ExpenseCategoriesDialog({
  open,
  onOpenChange,
  organizationId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: string | undefined;
}) {
  const t = useMessages().exp.categories;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        {open ? <Body organizationId={organizationId} /> : null}
      </DialogContent>
    </Dialog>
  );
}
