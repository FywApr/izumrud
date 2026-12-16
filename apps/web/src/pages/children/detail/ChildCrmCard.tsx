import type { ChildDetail } from '@izumrud/shared';
import { Headset } from 'lucide-react';
import { CrmActionButtons } from '@/components/crm/CrmActionButtons';
import { CrmEventHistory } from '@/components/crm/CrmEventHistory';
import { CrmStatusIndicator } from '@/components/crm/CrmStatusIndicator';
import { useMessages } from '@/shared/i18n';
import { PanelCard } from './ChildSidePanel';

/** «Коммуникации (CRM)» в карточке ребёнка (ТЗ 2.4.2, 2.4.5): индикатор, действия, история. */
export function ChildCrmCard({ child }: { child: ChildDetail }) {
  const m = useMessages().crm.child;
  if (!child.abilities.manageClientWork) return null;
  return (
    <PanelCard icon={Headset} title={m.title}>
      <div className="space-y-4" data-testid="child-crm-card">
        <CrmStatusIndicator organizationId={child.organization.id} />
        <CrmActionButtons
          childId={child.id}
          parents={child.parents.map((p) => ({ id: p.parentId, fullName: p.fullName }))}
          disabled={child.status === 'ARCHIVED'}
          organizationId={child.organization.id}
        />
        <CrmEventHistory childId={child.id} />
      </div>
    </PanelCard>
  );
}
