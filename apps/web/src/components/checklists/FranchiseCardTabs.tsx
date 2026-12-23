import { PERMISSIONS } from '@izumrud/shared';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { AuditSummaryPanel } from './AuditSummaryPanel';
import { FindingsRegistry } from './FindingsRegistry';
import { useLocalFilters } from './list-filters';
import { RunsPanel } from './RunsPanel';
import { StandardsRegistry } from './StandardsRegistry';

/**
 * Вкладка «Стандарты» карточки франчайзи: реестр стандартов бренда только для чтения. Стандарты — сетевой ресурс
 * головного офиса и не принадлежат организации; данные аудитов организации — во вкладке «Аудиты».
 */
export function FranchiseStandardsTab() {
  const t = useMessages().cl.card;
  const filters = useLocalFilters();
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t.standardsNote}</p>
      <StandardsRegistry filters={filters} readOnly />
    </div>
  );
}

/** Вкладка «Аудиты» карточки франчайзи: факты, аудиты и нарушения организации (фильтр по организации). */
export function FranchiseAuditsTab({ organizationId }: { organizationId: string }) {
  const t = useMessages().cl.card;
  const { can } = useAuth();
  const runFilters = useLocalFilters();
  const findingFilters = useLocalFilters();
  return (
    <div className="space-y-6">
      {can(PERMISSIONS.AUDITS_READ) ? (
        <>
          <AuditSummaryPanel organizationId={organizationId} />
          <section className="space-y-3" aria-labelledby="card-audits">
            <h2 id="card-audits" className="text-base font-semibold">
              {t.auditsTitle}
            </h2>
            <RunsPanel kind="AUDIT" filters={runFilters} organizationId={organizationId} />
          </section>
          <section className="space-y-3" aria-labelledby="card-findings">
            <h2 id="card-findings" className="text-base font-semibold">
              {t.findingsTitle}
            </h2>
            <FindingsRegistry filters={findingFilters} organizationId={organizationId} />
          </section>
        </>
      ) : null}
    </div>
  );
}
