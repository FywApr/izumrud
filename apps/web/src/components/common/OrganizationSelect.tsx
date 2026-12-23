import { FilterSelect } from '@/components/common/FilterSelect';
import type { OrganizationScope } from '@/components/common/use-organization-scope';
import { useMessages } from '@/shared/i18n';

interface OrganizationSelectProps {
  scope: Pick<OrganizationScope, 'organizations' | 'organizationId' | 'setOrganizationId'>;
  /** Дополнительное действие при смене организации (например, сброс фильтра филиала). */
  onChange?: (organizationId: string) => void;
  className?: string;
}

/** Выбор организации; при одной (или ни одной) организации ничего не отображает. */
export function OrganizationSelect({ scope, onChange, className }: OrganizationSelectProps) {
  const m = useMessages();
  if (scope.organizations.length < 2) return null;
  return (
    <FilterSelect
      label={m.common.organization}
      className={className}
      value={scope.organizationId}
      onChange={(id) => {
        scope.setOrganizationId(id);
        onChange?.(id);
      }}
      options={scope.organizations.map((o) => ({ value: o.id, label: o.name }))}
    />
  );
}
