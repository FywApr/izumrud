import type { ReactNode } from 'react';
import { ScrollRegion } from '@/components/common/ScrollRegion';

/**
 * Таблица с горизонтальной прокруткой внутри блока: заголовки переносятся по словам, числа — нет,
 * первый столбец закреплён при прокрутке, на краях видно затемнение и подсказка.
 */
export function ScrollTable({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ScrollRegion label={label}>
      <table
        data-slot="table"
        className="w-full caption-bottom text-sm [&_td]:align-middle [&_td]:whitespace-normal [&_th]:max-w-40 [&_th]:py-2 [&_th]:align-bottom [&_th]:leading-tight [&_th]:whitespace-normal [&_tr>:first-child]:sticky [&_tr>:first-child]:left-0 [&_tr>:first-child]:z-10 [&_tr>:first-child]:min-w-32 [&_tr>:first-child]:bg-card"
      >
        {children}
      </table>
    </ScrollRegion>
  );
}
