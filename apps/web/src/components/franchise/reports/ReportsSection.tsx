import { PERMISSIONS } from '@izumrud/shared';
import { useSearchParams } from 'react-router';
import { ResponsiveTabsList, type SectionItem } from '@/components/common/ResponsiveTabs';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { ReportSettings } from './ReportSettings';
import { ReportTypesAdmin } from './ReportTypesAdmin';
import { ReportsRegistry } from './ReportsRegistry';

type Sec = 'reports' | 'types' | 'settings';

/**
 * Вкладка «Отчётность» сети (вид головного офиса): реестр отчётов, типы отчётов и сроки/SLA.
 * Подразделы типов и настроек видны только при разрешении в области «Сеть» (сервер проверяет сам).
 */
export function ReportsSection() {
  const t = useMessages().frr;
  const { canNetwork } = useAuth();
  const [params, setParams] = useSearchParams();
  const items: (SectionItem & { value: Sec })[] = [{ value: 'reports', label: t.sections.reports }];
  if (canNetwork(PERMISSIONS.FRANCHISE_REPORTS_READ)) {
    items.push({ value: 'types', label: t.sections.types });
    items.push({ value: 'settings', label: t.sections.settings });
  }
  const sec = items.find((i) => i.value === params.get('rsec'))?.value ?? 'reports';
  const setSec = (v: string) => {
    const next = new URLSearchParams();
    next.set('tab', 'reports');
    if (v !== 'reports') next.set('rsec', v);
    setParams(next, { replace: true });
  };
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t.subtitleHq}</p>
      <Tabs value={sec} onValueChange={setSec}>
        {items.length > 1 ? (
          <ResponsiveTabsList
            items={items}
            value={sec}
            onValueChange={setSec}
            label={t.sections.label}
          />
        ) : null}
        <TabsContent value="reports" className="pt-4">
          <ReportsRegistry />
        </TabsContent>
        {items.length > 1 ? (
          <>
            <TabsContent value="types" className="pt-4">
              <ReportTypesAdmin />
            </TabsContent>
            <TabsContent value="settings" className="pt-4">
              <ReportSettings />
            </TabsContent>
          </>
        ) : null}
      </Tabs>
    </div>
  );
}
