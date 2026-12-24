import { AWAITING_STATUS_LABELS, PERMISSIONS, type AwaitingStatus } from '@izumrud/shared';
import { Banknote } from 'lucide-react';
import { useState } from 'react';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';
import { awaitingOf, awaitingTone } from './accept-payment';
import { AddPaymentDialog } from './AddPaymentDialog';

/**
 * Бейдж «Без оплаты» и ярлык «Принять оплату» в строке услуги. Скрыт, если статус не пришёл
 * (нет права finance.read) или услуга оплачена; кнопка — только при праве принимать оплату.
 */
export function ServicePayStatus({
  service,
  child,
  serviceLabel,
}: {
  service: {
    unpaid?: boolean;
    awaitingStatus?: AwaitingStatus | null;
    payableAmount?: string | null;
  };
  child: { id: string; fullName: string };
  serviceLabel: string;
}) {
  const m = useMessages().sp.badge;
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const status = awaitingOf(service);
  if (!status) return null;
  const amount = service.payableAmount ?? null;
  return (
    <>
      <span className="inline-flex flex-wrap items-center gap-2" data-testid="service-pay-status">
        <StatusBadge label={AWAITING_STATUS_LABELS[status]} tone={awaitingTone(status)} />
        {amount ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            {m.due(formatMoney(amount))}
          </span>
        ) : null}
        {can(PERMISSIONS.FINANCE_PAYMENTS_CREATE) ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setOpen(true)}
            aria-label={m.payAria(serviceLabel)}
            data-testid="service-pay"
          >
            <Banknote className="size-3.5" aria-hidden />
            {m.pay}
          </Button>
        ) : null}
      </span>
      {open ? (
        <AddPaymentDialog
          open
          onOpenChange={(o) => !o && setOpen(false)}
          child={child}
          {...(amount ? { presetAmount: amount } : {})}
        />
      ) : null}
    </>
  );
}
