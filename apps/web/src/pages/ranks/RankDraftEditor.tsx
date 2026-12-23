import { DateField } from '@/components/common/DateField';
import { PERMISSIONS } from '@izumrud/shared';
import type { RankApplicationDetail, RankChildOption } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { FormField } from '@/components/common/FormField';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { accessBranchesApi } from '@/shared/api/children-api';
import { toApiError } from '@/shared/api/errors';
import { ranksApi, type RankItemInput } from '@/shared/api/ranks-api';
import { useMessages } from '@/shared/i18n';
import { RankChildPicker } from './RankChildPicker';
import { RankSubmitDialog } from './RankSubmitDialog';
import { incompleteItems, rankDate, type DraftItem } from './rank-logic';
import { useCoachLink } from './use-coach-link';

function fromDetail(detail?: RankApplicationDetail): DraftItem[] {
  return (detail?.items ?? []).map((i) => ({
    childId: i.childId,
    childName: i.childFullName,
    childCode: i.childCode,
    birthDate: i.birthDate,
    competitionName: i.competitionName ?? '',
    competitionDate: i.competitionDate?.slice(0, 10) ?? '',
    result: i.result ?? '',
    requestedRank: i.requestedRank ?? '',
    notes: i.notes ?? '',
  }));
}

function toInputs(items: DraftItem[]): RankItemInput[] {
  const opt = (v: string) => (v.trim() ? v.trim() : undefined);
  return items.map((i) => ({
    childId: i.childId,
    competitionName: opt(i.competitionName),
    competitionDate: opt(i.competitionDate),
    result: opt(i.result),
    requestedRank: opt(i.requestedRank),
    notes: opt(i.notes),
  }));
}

interface Props {
  /** Существующий черновик; без него — создание новой заявки. */
  detail?: RankApplicationDetail;
}

/** Создание и правка черновика заявки тренером (ТЗ 2.3.6). */
export function RankDraftEditor({ detail }: Props) {
  const m = useMessages().ranks;
  const f = m.form;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const requestKey = useRef(crypto.randomUUID());
  const [items, setItems] = useState<DraftItem[]>(() => fromDetail(detail));
  const [note, setNote] = useState(detail?.note ?? '');
  const [branchId, setBranchId] = useState(detail?.branchId ?? '');
  const [showErrors, setShowErrors] = useState(false);
  const [submitOpen, setSubmitOpen] = useState(false);
  const branches = useQuery({
    queryKey: ['access-branches', PERMISSIONS.RANKS_APPLICATIONS_CREATE],
    queryFn: () => accessBranchesApi.list(PERMISSIONS.RANKS_APPLICATIONS_CREATE),
    enabled: !detail,
  });
  const branchOptions = branches.data ?? [];
  const effectiveBranch = branchId || (branchOptions.length === 1 ? branchOptions[0]!.id : '');

  const coachLink = useCoachLink();
  const incomplete = incompleteItems(items);
  const selectedIds = new Set(items.map((i) => i.childId));
  const patch = (childId: string, change: Partial<DraftItem>) =>
    setItems((prev) => prev.map((i) => (i.childId === childId ? { ...i, ...change } : i)));
  const addChild = (child: RankChildOption) =>
    setItems((prev) =>
      prev.some((i) => i.childId === child.id)
        ? prev
        : [
            ...prev,
            {
              childId: child.id,
              childName: child.fullName,
              childCode: child.code,
              birthDate: child.birthDate,
              competitionName: '',
              competitionDate: '',
              result: '',
              requestedRank: '',
              notes: '',
            },
          ],
    );

  const save = useMutation({
    mutationFn: async () => {
      if (detail) {
        return ranksApi.update(detail.id, { note, items: toInputs(items) });
      }
      return ranksApi.create({
        branchId: effectiveBranch || undefined,
        note: note.trim() || undefined,
        items: toInputs(items),
        requestKey: requestKey.current,
      });
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['ranks'] });
      queryClient.setQueryData(['ranks', 'detail', saved.id], saved);
    },
  });
  const submit = useMutation({
    mutationFn: async () => {
      const saved = await save.mutateAsync();
      return ranksApi.submit(saved.id);
    },
    onSuccess: (done) => {
      toast.success(f.submitted);
      void queryClient.invalidateQueries({ queryKey: ['ranks'] });
      queryClient.setQueryData(['ranks', 'detail', done.id], done);
      setSubmitOpen(false);
      void navigate(`/ranks/${done.id}`, { replace: true });
    },
  });

  const saveDraft = () => {
    if (!detail && !effectiveBranch) {
      setShowErrors(true);
      return;
    }
    save.mutate(undefined, {
      onSuccess: (saved) => {
        toast.success(f.saved);
        if (!detail) void navigate(`/ranks/${saved.id}`, { replace: true });
      },
    });
  };
  const requestSubmit = () => {
    setShowErrors(true);
    if ((!detail && !effectiveBranch) || items.length === 0 || incomplete.size > 0) return;
    setSubmitOpen(true);
  };
  const error = save.error ?? submit.error;
  const busy = save.isPending || submit.isPending;

  return (
    <div className="space-y-5">
      {detail?.returnCount && detail.events.some((e) => e.action === 'returned') ? (
        <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          {f.returnedHint}
          {(() => {
            const last = detail.events.find((e) => e.action === 'returned');
            return last?.reason ? `: ${last.reason}` : '';
          })()}
        </p>
      ) : null}
      {!detail ? (
        <FormField
          label={f.branch}
          required
          error={showErrors && !effectiveBranch ? f.needBranch : undefined}
          className="max-w-md"
        >
          <Select value={effectiveBranch} onValueChange={setBranchId}>
            <SelectTrigger className="w-full" aria-label={f.branch}>
              <SelectValue placeholder={f.branchPlaceholder} />
            </SelectTrigger>
            <SelectContent>
              {branchOptions.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      ) : null}
      <RankChildPicker selectedIds={selectedIds} onAdd={addChild} />

      <section className="space-y-3" aria-label={f.children}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold" aria-live="polite">
            {f.selectedCount(items.length)}
          </h2>
          {items.length > 0 ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setItems([])}>
              {f.clear}
            </Button>
          ) : null}
        </div>
        {items.length === 0 ? (
          <p
            className={`text-sm ${showErrors ? 'font-medium text-destructive' : 'text-muted-foreground'}`}
            role={showErrors ? 'alert' : undefined}
          >
            {showErrors ? f.needItems : f.noItems}
          </p>
        ) : (
          <ul className="space-y-3">
            {items.map((item) => {
              const invalid = showErrors && incomplete.has(item.childId);
              const err = (v: string) => (invalid && !v.trim() ? f.needFields : undefined);
              return (
                <li key={item.childId} className="surface space-y-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium break-words">{item.childName}</p>
                      <p className="text-xs text-muted-foreground">
                        {item.childCode} · {f.birthDate}:{' '}
                        <span data-testid="rank-birth-date">{rankDate(item.birthDate)}</span>
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={f.remove(item.childName)}
                      onClick={() =>
                        setItems((prev) => prev.filter((i) => i.childId !== item.childId))
                      }
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    <FormField label={f.competition} required error={err(item.competitionName)}>
                      <Input
                        maxLength={300}
                        value={item.competitionName}
                        onChange={(e) => patch(item.childId, { competitionName: e.target.value })}
                      />
                    </FormField>
                    <FormField label={f.competitionDate}>
                      <DateField
                        clearable
                        value={item.competitionDate}
                        onChange={(v) => patch(item.childId, { competitionDate: v })}
                      />
                    </FormField>
                    <FormField label={f.result} required error={err(item.result)}>
                      <Input
                        maxLength={300}
                        value={item.result}
                        onChange={(e) => patch(item.childId, { result: e.target.value })}
                      />
                    </FormField>
                    <FormField label={f.requestedRank} required error={err(item.requestedRank)}>
                      <Input
                        maxLength={100}
                        value={item.requestedRank}
                        onChange={(e) => patch(item.childId, { requestedRank: e.target.value })}
                      />
                    </FormField>
                    <FormField label={f.notes} description={f.notesHint} className="md:col-span-2">
                      <Textarea
                        rows={2}
                        maxLength={2000}
                        value={item.notes}
                        onChange={(e) => patch(item.childId, { notes: e.target.value })}
                      />
                    </FormField>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <FormField label={f.note} className="max-w-2xl">
        <Textarea
          rows={2}
          maxLength={2000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </FormField>

      {error && !submitOpen ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {toApiError(error).message}
        </p>
      ) : null}
      {coachLink.blocked ? (
        <p role="note" id="rank-not-linked" className="text-sm text-muted-foreground">
          {coachLink.message ? `${coachLink.message}. ` : ''}
          {f.notLinkedHint}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy || coachLink.blocked}
          aria-describedby={coachLink.blocked ? 'rank-not-linked' : undefined}
          onClick={saveDraft}
        >
          {f.saveDraft}
        </Button>
        <Button
          type="button"
          disabled={busy || coachLink.blocked}
          aria-describedby={coachLink.blocked ? 'rank-not-linked' : undefined}
          onClick={requestSubmit}
        >
          {f.submit}
        </Button>
      </div>
      <RankSubmitDialog
        open={submitOpen}
        pending={busy}
        error={submit.error ? toApiError(submit.error).message : null}
        onOpenChange={setSubmitOpen}
        onConfirm={() => submit.mutate()}
      />
    </div>
  );
}
