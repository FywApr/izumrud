import {
  CHANGE_REQUEST_STATUS_LABELS,
  SALE_TYPE_LABELS,
  SERVICE_STATUS_LABELS,
  TARIFF_CATEGORY_LABELS,
  type ChangeRequestStatus,
  type SaleType,
  type ServiceStatus,
  type TariffCategory,
} from '@izumrud/shared';
import { Sparkles } from 'lucide-react';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import { cn } from '@/lib/utils';

const CATEGORY_STYLES: Record<TariffCategory, string> = {
  GROUP: 'bg-violet-100 text-violet-800',
  INDIVIDUAL: 'bg-pink-100 text-pink-800',
  ADDITIONAL: 'bg-sky-100 text-sky-800',
  PROGRAM_STAGING: 'bg-fuchsia-100 text-fuchsia-800',
  TRIAL: 'bg-emerald-100 text-emerald-800',
  SINGLE: 'bg-cyan-100 text-cyan-800',
  VOUCHER: 'bg-amber-100 text-amber-800',
  VOUCHER_WITH_SURCHARGE: 'bg-orange-100 text-orange-800',
};

export function TariffCategoryBadge({
  category,
  className,
}: {
  category: TariffCategory;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-lg px-2.5 py-1 text-xs font-medium whitespace-nowrap',
        CATEGORY_STYLES[category],
        className,
      )}
    >
      {TARIFF_CATEGORY_LABELS[category]}
    </span>
  );
}

const SALE_TONES: Record<SaleType, StatusTone> = {
  FIRST_SALE: 'success',
  RENEWAL: 'info',
  RETURNING_CLIENT: 'warning',
};

/** Тип продажи — read-only бейдж, определяется сервером (ТЗ 2.1.10). */
export function SaleTypeBadge({ saleType }: { saleType: SaleType | null }) {
  if (!saleType) return <StatusBadge label="Не классифицируется" tone="neutral" />;
  return (
    <span className="inline-flex items-center gap-1">
      <Sparkles className="size-3.5 text-primary" aria-hidden />
      <StatusBadge label={SALE_TYPE_LABELS[saleType]} tone={SALE_TONES[saleType]} />
    </span>
  );
}

export function ServiceStatusBadge({ status }: { status: ServiceStatus }) {
  return (
    <StatusBadge
      label={SERVICE_STATUS_LABELS[status]}
      tone={status === 'ACTIVE' ? 'success' : 'neutral'}
    />
  );
}

const REQUEST_TONES: Record<ChangeRequestStatus, StatusTone> = {
  CREATED: 'info',
  CHECKED: 'info',
  APPROVED: 'warning',
  EXECUTED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
};

export function ChangeRequestBadge({ status }: { status: ChangeRequestStatus }) {
  return <StatusBadge label={CHANGE_REQUEST_STATUS_LABELS[status]} tone={REQUEST_TONES[status]} />;
}
