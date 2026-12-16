import type { EmployeeDetailView } from '@izumrud/shared';
import { EMPLOYEE_ACHIEVEMENT_KINDS, type EmployeeAchievementKind } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, Briefcase, KeyRound, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { useState } from 'react';
import { toast } from 'sonner';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { PanelCard } from '@/pages/children/detail/ChildSidePanel';
import { employeesApi } from '@/shared/api/employees-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { FieldSelect } from '../FieldSelect';
import { InfoRow, TabError } from './shared';

function AchievementDialog({
  employeeId,
  onOpenChange,
}: {
  employeeId: string;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages();
  const t = m.emp.positions;
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<EmployeeAchievementKind>('ACHIEVEMENT');
  const [title, setTitle] = useState('');
  const [year, setYear] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const yearNum = year ? Number(year) : undefined;
  const yearInvalid =
    year !== '' && !(Number.isInteger(yearNum) && yearNum! >= 1900 && yearNum! <= 2100);
  const mutation = useMutation({
    mutationFn: () =>
      employeesApi.addAchievement(employeeId, {
        kind,
        title: title.trim(),
        year: yearNum,
        description: description.trim() || undefined,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['employees', employeeId, 'achievements'] });
      toast.success(t.achievementAdded);
      onOpenChange(false);
    },
    onError: (e) => setError(toApiError(e).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.addAchievement}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <FormField label={t.achievementKind}>
            <FieldSelect
              value={kind}
              onChange={(v) => setKind(v as EmployeeAchievementKind)}
              options={EMPLOYEE_ACHIEVEMENT_KINDS.map((k) => ({
                value: k,
                label: m.emp.achievementKind[k],
              }))}
            />
          </FormField>
          <FormField label={t.achievementTitle} required>
            <Input maxLength={255} value={title} onChange={(e) => setTitle(e.target.value)} />
          </FormField>
          <FormField label={t.achievementYear} error={yearInvalid ? '1900–2100' : undefined}>
            <Input
              inputMode="numeric"
              value={year}
              onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))}
            />
          </FormField>
          <FormField label={t.achievementDescription}>
            <Textarea
              rows={3}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </FormField>
          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button
            disabled={!title.trim() || yearInvalid || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {t.addAchievement}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Achievements({ employee }: { employee: EmployeeDetailView }) {
  const m = useMessages().emp;
  const t = m.positions;
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [archived, setArchived] = useState(false);
  const list = useQuery({
    queryKey: ['employees', employee.id, 'achievements', archived],
    queryFn: () => employeesApi.achievements(employee.id, archived),
  });
  const archive = useMutation({
    mutationFn: (id: string) => employeesApi.archiveAchievement(employee.id, id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['employees', employee.id, 'achievements'] });
      toast.success(t.archived);
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const canManage = employee.abilities.manage;
  return (
    <PanelCard
      icon={Award}
      title={t.achievements}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            aria-pressed={archived}
            onClick={() => setArchived((v) => !v)}
          >
            {t.showArchived}
          </Button>
          {canManage ? (
            <Button size="sm" onClick={() => setOpen(true)}>
              <Plus aria-hidden />
              {t.addAchievement}
            </Button>
          ) : null}
        </div>
      }
    >
      {list.isLoading ? (
        <LoadingSkeleton variant="table" rows={2} />
      ) : list.error ? (
        <TabError error={list.error} onRetry={() => void list.refetch()} />
      ) : (list.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.achievementsEmpty}</p>
      ) : (
        <ul className="divide-y divide-border/60">
          {(list.data ?? []).map((a) => (
            <li
              key={a.id}
              className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-sm"
            >
              <span className="min-w-0">
                <span className="font-medium">{a.title}</span>
                <span className="block text-xs text-muted-foreground">
                  {m.achievementKind[a.kind]}
                  {a.year ? ` · ${a.year}` : ''}
                </span>
                {a.description ? <span className="block">{a.description}</span> : null}
              </span>
              {a.archivedAt ? (
                <StatusBadge label={m.documents.archivedLabel} />
              ) : canManage ? (
                <ConfirmDialog
                  trigger={
                    <Button size="sm" variant="outline">
                      {t.archive}
                    </Button>
                  }
                  title={t.archive}
                  onConfirm={() => archive.mutateAsync(a.id)}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {open ? <AchievementDialog employeeId={employee.id} onOpenChange={setOpen} /> : null}
    </PanelCard>
  );
}

/**
 * Должности и роли: должность — из назначения (кадровое название, прав не даёт); роли доступа
 * только для чтения — управление на вкладке «Доступы и учётные записи».
 */
export function PositionsTab({ employee: e }: { employee: EmployeeDetailView }) {
  const m = useMessages().emp;
  const t = m.positions;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <PanelCard icon={Briefcase} title={t.position}>
          <dl>
            <InfoRow label={m.card.position}>{e.position?.name ?? '—'}</InfoRow>
            <InfoRow label={m.card.department}>{e.department?.name ?? '—'}</InfoRow>
            {e.coach ? (
              <InfoRow label={t.coachCategory}>{e.coach.categoryName ?? '—'}</InfoRow>
            ) : null}
          </dl>
          <p className="mt-2 text-xs text-muted-foreground">{t.positionNote}</p>
        </PanelCard>
        <PanelCard icon={KeyRound} title={t.roles}>
          {e.rolesHidden ? (
            <p className="text-sm text-muted-foreground">{t.rolesHidden}</p>
          ) : e.roles.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.rolesEmpty}</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {e.roles.map((r) => (
                <li key={r.code}>
                  <StatusBadge label={r.name} tone="info" />
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-muted-foreground">{t.rolesNote}</p>
          <Button asChild variant="link" size="sm" className="mt-1 h-auto px-0">
            <Link to="?tab=access">{t.rolesLink}</Link>
          </Button>
        </PanelCard>
      </div>
      {e.isCoach ? <Achievements employee={e} /> : null}
    </div>
  );
}
