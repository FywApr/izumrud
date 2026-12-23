import { PERMISSIONS } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { royaltyApi } from '@/shared/api/royalty-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { ConfigureRatesButton } from './ConfigureRatesButton';
import { monthLabel, monthToApi, previousMonth, royaltyKeys } from './royalty-utils';

/**
 * Предупреждение «ставки роялти не заданы»: по предварительному расчёту (preview) за последний закрытый месяц
 * сервер вернул причину пропуска RATES_MISSING. Отдельного признака в API нет — используется существующий preview.
 * Ссылка на настройку — только при праве управления пакетами (ConfigureRatesButton).
 */
export function RatesMissingBanner({
  organizationId,
  organizationName,
}: {
  organizationId: string;
  organizationName: string;
}) {
  const t = useMessages().fg.ratesMissing;
  const { can } = useAuth();
  const allowed = can(PERMISSIONS.ROYALTY_CALCULATE);
  const month = previousMonth();
  const query = useQuery({
    queryKey: [...royaltyKeys.all, 'rates-banner', organizationId, month],
    queryFn: () => royaltyApi.preview({ organizationId, month: monthToApi(month) }),
    enabled: allowed,
    retry: false,
  });
  if (!allowed || query.data?.skipped?.reason !== 'RATES_MISSING') return null;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
      data-testid="rates-missing-banner"
    >
      <p className="flex min-w-0 items-start gap-2">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span className="min-w-0">
          <strong>{t.bannerTitle}</strong> {t.bannerText(monthLabel(month))} {t.hint}
        </span>
      </p>
      <ConfigureRatesButton
        organizationId={organizationId}
        label={`${t.action}: ${organizationName}`}
      />
    </div>
  );
}
