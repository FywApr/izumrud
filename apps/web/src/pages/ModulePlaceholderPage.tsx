import { Hammer } from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { PageHeader } from '@/components/common/PageHeader';
import { PLANNED_MODULES, type ModuleKey } from '@/shared/config/navigation';
import { useMessages } from '@/shared/i18n';

/**
 * Состояние «Модуль готовится»: без фиктивных данных, статистики и неработающих кнопок.
 * Перечень функций — из ТЗ (docs/requirements), только для информирования пользователя.
 */
export function ModulePlaceholderPage({ module }: { module: ModuleKey }) {
  const m = useMessages();
  const info = PLANNED_MODULES[module];
  return (
    <div className="space-y-6">
      <PageHeader title={m.nav[module]} description={`${m.modules.tzReference} ${info.tz}`} />
      <EmptyState
        icon={Hammer}
        title={m.modules.preparingTitle}
        description={m.modules.preparingText}
      >
        <ul className="mt-2 w-full max-w-lg space-y-2 text-left text-sm">
          {info.items.map((item) => (
            <li key={item} className="flex gap-2 rounded-lg bg-muted/60 px-3 py-2">
              <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </EmptyState>
    </div>
  );
}
