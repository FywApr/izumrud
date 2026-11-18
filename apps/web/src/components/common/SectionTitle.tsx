import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/** Заголовок секции карточки/формы с иконкой в изумрудной плашке (как в макетах ТЗ). */
export function SectionTitle({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <h2 className="flex items-center gap-2.5 text-base font-semibold">
      <span className="flex size-9 items-center justify-center rounded-xl bg-accent text-primary">
        <Icon className="size-4.5" aria-hidden />
      </span>
      {children}
    </h2>
  );
}
