import type { EmployeeDetailView } from '@izumrud/shared';
import { Contact, UserRound } from 'lucide-react';
import { PanelCard } from '@/pages/children/detail/ChildSidePanel';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { InfoRow } from './shared';
import { UTC } from './constants';

export function MainTab({ employee: e }: { employee: EmployeeDetailView }) {
  const m = useMessages().emp;
  const t = m.main;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <PanelCard icon={UserRound} title={t.personal}>
        <dl className="divide-y divide-border/60">
          <InfoRow label={t.fullName}>{e.fullName}</InfoRow>
          <InfoRow label={m.card.personnelNumber}>{e.personnelNumber}</InfoRow>
          <InfoRow label={t.birthDate}>{formatDate(e.birthDate, UTC)}</InfoRow>
          <InfoRow label={t.workFormat}>{e.workFormat ? m.workFormat[e.workFormat] : '—'}</InfoRow>
          <InfoRow label={t.status}>{m.status[e.status]}</InfoRow>
          <InfoRow label={m.card.hiredOn}>{formatDate(e.hiredOn, UTC)}</InfoRow>
          {e.status === 'DISMISSED' ? (
            <>
              <InfoRow label={m.card.dismissedOn}>{formatDate(e.dismissedOn, UTC)}</InfoRow>
              <InfoRow label={t.dismissalReason}>
                {e.dismissalReasonHidden ? t.dismissalReasonHidden : (e.dismissalReason ?? '—')}
              </InfoRow>
            </>
          ) : null}
        </dl>
      </PanelCard>
      <PanelCard icon={Contact} title={t.contacts}>
        {e.contactsHidden ? (
          <p className="text-sm text-muted-foreground">{m.list.contactsHiddenLong}</p>
        ) : (
          <dl className="divide-y divide-border/60">
            <InfoRow label={m.card.phone}>{e.phone ?? '—'}</InfoRow>
            <InfoRow label={m.card.email}>{e.email ?? '—'}</InfoRow>
          </dl>
        )}
        <dl className="mt-3 divide-y divide-border/60 border-t border-border/60 pt-2">
          <InfoRow label={t.created}>{formatDateTime(e.createdAt)}</InfoRow>
          <InfoRow label={t.updated}>{formatDateTime(e.updatedAt)}</InfoRow>
        </dl>
      </PanelCard>
    </div>
  );
}
