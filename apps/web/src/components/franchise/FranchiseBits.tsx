import {
  FRANCHISE_REGISTRATION_STATUS_LABELS,
  FRANCHISE_STATUS_LABELS,
  ROYALTY_MODEL_LABELS,
  type FranchisePackageVersionView,
  type FranchiseRegistrationStatus,
  type FranchiseStatus,
} from '@izumrud/shared';
import type { ReactNode } from 'react';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatMoney } from '@/shared/lib/format';
import { useFeatureLabels } from './franchise-queries';
import { FRANCHISE_STATUS_TONE, REGISTRATION_STATUS_TONE, percentText } from './franchise-utils';

export function FranchiseStatusBadge({ status }: { status: FranchiseStatus }) {
  return (
    <StatusBadge label={FRANCHISE_STATUS_LABELS[status]} tone={FRANCHISE_STATUS_TONE[status]} />
  );
}

export function RegistrationStatusBadge({ status }: { status: FranchiseRegistrationStatus }) {
  return (
    <StatusBadge
      label={FRANCHISE_REGISTRATION_STATUS_LABELS[status]}
      tone={REGISTRATION_STATUS_TONE[status]}
    />
  );
}

/** Пара «подпись — значение» для карточек и сводок. */
export function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 py-2 text-sm sm:grid-cols-[11rem_1fr] sm:gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** Параметры роялти версии: суммы и проценты — строки API, форматируются без float-арифметики. */
export function RoyaltySummary({ version }: { version: FranchisePackageVersionView }) {
  const m = useMessages().fr.card.contract;
  return (
    <dl className="divide-y">
      <InfoRow label={m.royalty}>{ROYALTY_MODEL_LABELS[version.royaltyModel]}</InfoRow>
      {version.fixedAmount ? (
        <InfoRow label={m.fixedAmount}>{formatMoney(version.fixedAmount)}</InfoRow>
      ) : null}
      {version.percent ? <InfoRow label={m.percent}>{percentText(version.percent)}</InfoRow> : null}
      {version.royaltyStartDate ? (
        <InfoRow label={m.royaltyStart}>{formatDate(version.royaltyStartDate)}</InfoRow>
      ) : null}
      {version.paymentTermDays !== null ? (
        <InfoRow label={m.paymentTerm}>{m.days(version.paymentTermDays)}</InfoRow>
      ) : null}
      {version.comment ? <InfoRow label={m.comment}>{version.comment}</InfoRow> : null}
    </dl>
  );
}

export function FeatureChips({ features }: { features: readonly string[] }) {
  const m = useMessages().fr.card.contract;
  const label = useFeatureLabels();
  if (features.length === 0) return <p className="text-sm text-muted-foreground">{m.noFeatures}</p>;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={m.features}>
      {features.map((f) => (
        <li
          key={f}
          className="rounded-md bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground"
        >
          {label(f)}
        </li>
      ))}
    </ul>
  );
}
