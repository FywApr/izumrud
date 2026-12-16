import type { PayrollExportKind } from '@izumrud/shared';
import { useMutation } from '@tanstack/react-query';
import { FileSpreadsheet } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { downloadBlob } from '@/shared/api/care-api';
import { toApiError } from '@/shared/api/errors';
import { payrollPayoutsApi, type PayrollExportQuery } from '@/shared/api/payroll-payouts-api';
import { useMessages } from '@/shared/i18n';

/**
 * Excel-выгрузка (ТЗ 2.3.16): файл запрашивается авторизованным клиентом (Bearer), а не открытой ссылкой;
 * сервер применяет те же фильтры, область и сокрытие сумм, что и список.
 */
export function ExportButton({
  month,
  kind,
  query,
  label,
  ariaLabel,
  variant = 'outline',
  disabled,
}: {
  month: string;
  kind: PayrollExportKind;
  query: PayrollExportQuery;
  label: string;
  ariaLabel?: string;
  variant?: 'outline' | 'default';
  disabled?: boolean;
}) {
  const m = useMessages().payPay.reports;
  const run = useMutation({
    mutationFn: () => payrollPayoutsApi.exportFile(month, kind, query),
    onSuccess: (f) => {
      downloadBlob(f.blob, f.fileName);
      toast.success(m.downloaded);
    },
    onError: (e) => toast.error(m.failed, { description: toApiError(e).message }),
  });
  return (
    <Button
      size="sm"
      variant={variant}
      aria-label={ariaLabel}
      disabled={disabled || run.isPending}
      onClick={() => run.mutate()}
    >
      <FileSpreadsheet className="size-4" aria-hidden />
      {run.isPending ? m.downloading : label}
    </Button>
  );
}
