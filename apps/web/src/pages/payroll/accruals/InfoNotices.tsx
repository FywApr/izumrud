import type { PayrollPeriodView } from '@izumrud/shared';
import { Info } from 'lucide-react';
import { useMessages } from '@/shared/i18n';

/** Информационные предупреждения запуска (не блокируют утверждение), простыми словами. */
export function InfoNotices({ period }: { period: PayrollPeriodView }) {
  const t = useMessages().home.warnings;
  const warnings = (period.currentRun?.warnings ?? []).filter((w) => w.severity === 'INFO');
  const counts = new Map<string, number>();
  for (const w of warnings) {
    if (w.code in t) counts.set(w.code, (counts.get(w.code) ?? 0) + 1);
  }
  if (counts.size === 0) return null;
  return (
    <ul
      className="space-y-1 rounded-xl border border-sky-300/60 bg-sky-50/60 p-3 text-sm"
      data-testid="payroll-info-notices"
      aria-label="Информация по расчёту"
    >
      {[...counts].map(([code, n]) => (
        <li key={code} className="flex items-start gap-2 break-words">
          <Info className="mt-0.5 size-4 shrink-0 text-sky-700" aria-hidden />
          <span>
            {t[code as keyof typeof t]}
            {n > 1 ? ` (сотрудников: ${n})` : ''}
          </span>
        </li>
      ))}
    </ul>
  );
}
