import { PERMISSIONS } from '@izumrud/shared';
import { useSearchParams } from 'react-router';
import { PageHeader } from '@/components/common/PageHeader';
import { ResponsiveTabsList, type SectionItem } from '@/components/common/ResponsiveTabs';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { ApplicationsTab } from './ApplicationsTab';
import { OrganizationsTab, type ListFilters } from './OrganizationsTab';
import { RoyaltyRegistry } from '@/components/franchise/royalty/RoyaltyRegistry';
import { LaunchOverview } from '@/components/franchise/launch/LaunchOverview';
import { NetworkControlTab } from '@/components/franchise/network/NetworkControlTab';
import { PackagesTab } from './PackagesTab';
import { ReportsSection } from '@/components/franchise/reports/ReportsSection';

type Tab =
  'network' | 'organizations' | 'applications' | 'packages' | 'royalty' | 'reports' | 'launch';

/**
 * «Франчайзинговая сеть» (ТЗ 2.5.9, 2.5.13): реестр франчайзи, заявки на подключение и пакеты франшизы.
 * Раздел виден по правам franchise.*; область данных (сеть/своя организация) проверяет сервер.
 * Фильтры и страница хранятся в URL.
 */
export function FranchisePage() {
  const m = useMessages().fr;
  const { can, canNetwork } = useAuth();
  const [params, setParams] = useSearchParams();

  const items: (SectionItem & { value: Tab })[] = [];
  if (can(PERMISSIONS.FRANCHISE_READ))
    items.push({ value: 'organizations', label: m.tabs.organizations });
  if (can(PERMISSIONS.FRANCHISE_REGISTRATIONS_READ))
    items.push({ value: 'applications', label: m.tabs.applications });
  // Пакеты — функция головного офиса: скрываем для пользователей без права в области «Сеть» (сервер проверяет сам).
  const showPackages = can(PERMISSIONS.FRANCHISE_READ) && canNetwork(PERMISSIONS.FRANCHISE_READ);
  if (showPackages) items.push({ value: 'packages', label: m.tabs.packages });

  if (can(PERMISSIONS.ROYALTY_READ)) items.push({ value: 'royalty', label: m.tabs.royalty });
  // Сетевой реестр отчётности — вид головного офиса; франчайзи видит отчётность в своей карточке.
  const showReports =
    can(PERMISSIONS.FRANCHISE_REPORTS_READ) && canNetwork(PERMISSIONS.FRANCHISE_REPORTS_READ);
  if (showReports) items.push({ value: 'reports', label: m.tabs.reports });
  // Сводка запусков — вид головного офиса; франчайзи работает со своим путём в карточке организации.
  const showLaunch =
    can(PERMISSIONS.FRANCHISE_LAUNCH_READ) && canNetwork(PERMISSIONS.FRANCHISE_LAUNCH_READ);
  if (showLaunch) items.push({ value: 'launch', label: m.tabs.launch });

  // Контроль сети — только область «Сеть» (сервер проверяет сам).
  const showNetwork = canNetwork(PERMISSIONS.FRANCHISE_NETWORK_READ);
  if (showNetwork) items.push({ value: 'network', label: m.tabs.network });

  const requested = params.get('tab');
  const tab = (items.find((i) => i.value === requested) ?? items[0])?.value;

  const filters: ListFilters = {
    search: params.get('search') ?? '',
    status: params.get('status') ?? '',
    page: Math.max(1, Number(params.get('page') ?? 1) || 1),
    pageSize: Math.min(100, Math.max(1, Number(params.get('pageSize') ?? 20) || 20)),
    set: (patch) => {
      const next = new URLSearchParams(params);
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === '' || v === '__all__') next.delete(k);
        else next.set(k, v);
      }
      if (!('page' in patch)) next.delete('page');
      setParams(next, { replace: true });
    },
  };

  return (
    <div className="space-y-5">
      <PageHeader title={m.title} description={m.subtitle} />
      {tab ? (
        <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
          <ResponsiveTabsList
            items={items}
            value={tab}
            onValueChange={(v) => setParams({ tab: v }, { replace: true })}
            label={m.sectionsLabel}
          />
          {can(PERMISSIONS.FRANCHISE_READ) ? (
            <TabsContent value="organizations" className="pt-4">
              <OrganizationsTab filters={filters} />
            </TabsContent>
          ) : null}
          {can(PERMISSIONS.FRANCHISE_REGISTRATIONS_READ) ? (
            <TabsContent value="applications" className="pt-4">
              <ApplicationsTab filters={filters} />
            </TabsContent>
          ) : null}
          {showPackages ? (
            <TabsContent value="packages" className="pt-4">
              <PackagesTab />
            </TabsContent>
          ) : null}
          {can(PERMISSIONS.ROYALTY_READ) ? (
            <TabsContent value="royalty" className="pt-4">
              <RoyaltyRegistry />
            </TabsContent>
          ) : null}
          {showReports ? (
            <TabsContent value="reports" className="pt-4">
              <ReportsSection />
            </TabsContent>
          ) : null}
          {showNetwork ? (
            <TabsContent value="network" className="pt-4">
              <NetworkControlTab />
            </TabsContent>
          ) : null}
          {showLaunch ? (
            <TabsContent value="launch" className="pt-4">
              <LaunchOverview />
            </TabsContent>
          ) : null}
        </Tabs>
      ) : null}
    </div>
  );
}
