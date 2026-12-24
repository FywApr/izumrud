import { PERMISSIONS } from '@izumrud/shared';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { useAccountingScope } from './use-accounting-scope';

interface MyGroupsToggleProps {
  value: boolean;
  onChange: (value: boolean) => void;
  className?: string;
}

/**
 * Переключатель «Мои группы / Все» (У1). Показывается только сотрудникам учёта. Если закреплений за
 * тренерами нет, объясняет, почему «Мои группы» пусты, и ведёт в настройки закреплений.
 */
export function MyGroupsToggle({ value, onChange, className }: MyGroupsToggleProps) {
  const t = useMessages().home.mine;
  const { can } = useAuth();
  const { eligible, hasAssignments } = useAccountingScope();
  if (!eligible) return null;
  const options = [
    { key: 'mine', label: t.mine, active: value },
    { key: 'all', label: t.all, active: !value },
  ];
  return (
    <div className={cn('flex flex-col gap-1', className)} data-testid="my-groups-toggle">
      <div role="group" aria-label={t.scopeLabel} className="inline-flex gap-1 self-start">
        {options.map((o) => (
          <Button
            key={o.key}
            type="button"
            size="sm"
            variant={o.active ? 'default' : 'outline'}
            aria-pressed={o.active}
            onClick={() => onChange(o.key === 'mine')}
          >
            {o.label}
          </Button>
        ))}
      </div>
      {hasAssignments === false ? (
        <p role="status" className="text-xs text-muted-foreground" data-testid="no-assignments">
          <strong className="font-medium text-foreground">{t.noAssignments}.</strong>{' '}
          {can(PERMISSIONS.TASKS_CONFIGURE) ? (
            <Link
              to="/settings/task-settings"
              className="text-primary underline-offset-2 hover:underline"
            >
              {t.settingsLinkShort}
            </Link>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
