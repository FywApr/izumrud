import type { ChildDetail } from '@izumrud/shared';
import { useMutation } from '@tanstack/react-query';
import { Eye, EyeOff } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ChildStatusBadge } from '@/components/children-parents/ChildStatusBadge';
import { IntegrationValue } from '@/components/children-parents/NotConnected';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { childrenApi } from '@/shared/api/children-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime, formatMoney } from '@/shared/lib/format';
import { ChildAvatar } from './ChildAvatar';
import { ArchiveDialog, StatusChangeDialog } from './ChildStatusDialogs';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium break-words">{children}</dd>
    </div>
  );
}

/**
 * ИИН раскрывается только по явному действию пользователя с правом children.iin.read;
 * значение не кэшируется и скрывается автоматически.
 */
function IinField({ child }: { child: ChildDetail }) {
  const s = useMessages().cp.detail.summary;
  const [iin, setIin] = useState<string | null>(null);
  const reveal = useMutation({
    mutationFn: () => childrenApi.revealIin(child.id),
    onSuccess: (data) => {
      setIin(data.iin);
      setTimeout(() => setIin(null), 30_000);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Field label={s.iin}>
      <span className="inline-flex items-center gap-2">
        <span className="font-mono">{iin ?? (child.hasIin ? '••••••••••••' : s.iinAbsent)}</span>
        {child.hasIin && child.abilities.viewIin ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => (iin ? setIin(null) : reveal.mutate())}
            disabled={reveal.isPending}
            aria-label={iin ? s.hideIin : s.showIin}
          >
            {iin ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
            {iin ? s.hideIin : s.showIin}
          </Button>
        ) : null}
      </span>
    </Field>
  );
}

/** Верхний summary-блок карточки ребёнка (ТЗ 2.1.3, 2.1.4): сводка по всем услугам, без ИИН в открытом виде. */
export function ChildSummary({ child, onEdit }: { child: ChildDetail; onEdit?: () => void }) {
  const m = useMessages();
  const s = m.cp.detail.summary;
  const i = child.integrations;
  const medicalTone =
    child.medical.status === 'VALID'
      ? 'success'
      : child.medical.status === 'EXPIRED'
        ? 'danger'
        : 'neutral';

  return (
    <section className="rounded-xl border bg-card p-4 sm:p-5" aria-label={child.fullName}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-4">
          <ChildAvatar
            childId={child.id}
            fullName={child.fullName}
            hasPhoto={child.hasPhoto}
            version={child.updatedAt}
          />
          <div className="min-w-0 space-y-1.5">
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{child.fullName}</h1>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <ChildStatusBadge status={child.status} />
              <span>{m.cp.detail.years(child.age)}</span>
              <span className="font-mono text-xs">{child.code}</span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {child.abilities.update && child.status !== 'ARCHIVED' && onEdit ? (
            <Button size="sm" onClick={onEdit}>
              {m.cp.detail.actions.edit}
            </Button>
          ) : null}
          {child.abilities.changeStatus && child.status !== 'ARCHIVED' ? (
            <StatusChangeDialog child={child} />
          ) : null}
          {child.abilities.archive ? <ArchiveDialog child={child} /> : null}
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 border-t pt-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={s.branches}>{child.branches.map((b) => b.name).join(', ') || '—'}</Field>
        <Field label={s.groups}>
          <IntegrationValue
            value={i.groups}
            render={(g) => g.map((x) => x.name).join(', ') || '—'}
          />
        </Field>
        <Field label={s.coaches}>
          <IntegrationValue
            value={i.coaches}
            render={(c) => c.map((x) => x.fullName).join(', ') || '—'}
          />
        </Field>
        <Field label={s.services}>
          <IntegrationValue
            value={i.services}
            render={(list) => (list.length ? list.map((x) => x.title).join(', ') : '—')}
          />
        </Field>
        <Field label={s.startDate}>
          <IntegrationValue
            value={i.services}
            render={(list) => {
              const dates = list
                .map((x) => x.startedAt)
                .filter(Boolean)
                .sort();
              return dates[0] ? formatDate(dates[0]) : '—';
            }}
          />
        </Field>
        <Field label={s.medical}>
          <StatusBadge
            tone={medicalTone}
            label={
              child.medical.status === 'VALID' && child.medical.validUntil
                ? `${m.cp.medical.VALID} ${m.cp.medical.until} ${formatDate(child.medical.validUntil, { timeZone: 'UTC' })}`
                : m.cp.medical[child.medical.status]
            }
          />
        </Field>
        <Field label={s.amountDue}>
          <IntegrationValue value={i.finance} render={(fin) => formatMoney(fin.amountDue)} />
        </Field>
        <Field label={s.account}>
          <IntegrationValue value={i.finance} render={(fin) => formatMoney(fin.accountBalance)} />
        </Field>
        <Field label={s.nextLesson}>
          <IntegrationValue
            value={i.nextLesson}
            render={(lesson) =>
              lesson ? `${formatDateTime(lesson.startsAt)} · ${lesson.title}` : '—'
            }
          />
        </Field>
        <IinField child={child} />
      </dl>
    </section>
  );
}
