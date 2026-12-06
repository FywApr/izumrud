import type { ServiceDetail, ServiceListItem } from '@izumrud/shared';
import { useQueries } from '@tanstack/react-query';
import { Ticket } from 'lucide-react';
import { StatusBadge } from '@/components/common/StatusBadge';
import { servicesApi } from '@/shared/api/enrollments-api';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatMoney } from '@/shared/lib/format';

type VoucherInfo = NonNullable<ServiceDetail['voucherInfo']>;

/** Реквизиты ваучера одной услуги (Замечания 30.11.2026, 1.6): номер заявки, тип, дата, доплата. */
export function VoucherInfoList({ info }: { info: VoucherInfo }) {
  const cf = useMessages().en.cf;
  const item = (label: string, value: string) => (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium break-words">{value}</dd>
    </div>
  );
  return (
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="voucher-info">
      {item(cf.voucherApplication, info.applicationNumber ?? '—')}
      {item(cf.voucherType, cf.paymentTypes[info.paymentType] ?? info.paymentType)}
      {item(cf.voucherCreatedAt, formatDate(info.createdAt))}
      {info.paymentType === 'VOUCHER_WITH_SURCHARGE'
        ? item(
            cf.voucherSurcharge,
            `${formatMoney(info.surchargeAmount)}${info.surchargeOptionName ? ` · ${info.surchargeOptionName}` : ''}`,
          )
        : null}
      {item(cf.voucherFunding, formatMoney(info.fundingAmount))}
    </dl>
  );
}

/**
 * Блок «Информация по ваучеру» вкладки «Услуги» карточки ребёнка: по каждой ваучерной услуге —
 * номер заявки, тип, дата оформления и сумма доплаты. Не показывается, если ваучерных услуг нет.
 */
export function ChildVoucherInfo({ services }: { services: ServiceListItem[] }) {
  const cf = useMessages().en.cf;
  const voucherServices = services.filter((s) => s.paymentType !== 'REGULAR');
  const details = useQueries({
    queries: voucherServices.map((s) => ({
      queryKey: ['services', s.id],
      queryFn: () => servicesApi.get(s.id),
    })),
  });
  if (voucherServices.length === 0) return null;
  return (
    <section className="surface space-y-3 p-4 sm:p-5" aria-label={cf.voucherInfo}>
      <h3 className="flex items-center gap-2 text-base font-semibold">
        <Ticket className="size-4 text-primary" aria-hidden />
        {cf.voucherInfo}
      </h3>
      <ul className="space-y-3">
        {voucherServices.map((s, i) => {
          const q = details[i];
          return (
            <li key={s.id} className="space-y-2 rounded-xl border border-border/70 p-3">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                {s.tariff.name}
                <StatusBadge label={cf.paymentTypes[s.paymentType] ?? s.paymentType} tone="info" />
              </p>
              {q?.data?.voucherInfo ? (
                <VoucherInfoList info={q.data.voucherInfo} />
              ) : q?.isError ? (
                <p className="text-sm text-destructive" role="alert">
                  {cf.tariffsLoadError}
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">…</p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
