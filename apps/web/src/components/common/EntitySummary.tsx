import type { ReactNode } from 'react';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';
import { initials } from '@/shared/lib/format';

export interface SummaryField {
  label: string;
  value: ReactNode;
}

interface EntitySummaryProps {
  title: string;
  subtitle?: ReactNode;
  status?: ReactNode;
  /**
   * Ключевые поля summary-блока. НЕ передавайте сюда чувствительные данные (ИИН,
   * медицинские сведения): ТЗ 2.1.3 требует показывать их только по отдельному праву.
   */
  fields?: SummaryField[];
  actions?: ReactNode;
  avatarText?: string;
  className?: string;
}

/** Верхний summary-блок карточки сущности (ТЗ 2.1.3): ключевая информация, статус, действия. */
export function EntitySummary({
  title,
  subtitle,
  status,
  fields = [],
  actions,
  avatarText,
  className,
}: EntitySummaryProps) {
  return (
    <section className={cn('surface p-4 sm:p-5', className)} aria-label={title}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <Avatar className="size-16 shrink-0 rounded-2xl">
            <AvatarFallback className="rounded-2xl bg-accent text-xl font-semibold text-accent-foreground">
              {avatarText ?? initials(title)}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-xl font-bold tracking-tight sm:text-2xl">{title}</h2>
              {status}
            </div>
            {subtitle ? (
              <div className="truncate text-sm text-muted-foreground">{subtitle}</div>
            ) : null}
          </div>
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {fields.length > 0 ? (
        <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 border-t pt-4 sm:grid-cols-2 lg:grid-cols-3">
          {fields.map((field) => (
            <div key={field.label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{field.label}</dt>
              <dd className="mt-0.5 text-sm font-medium break-words">{field.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}
