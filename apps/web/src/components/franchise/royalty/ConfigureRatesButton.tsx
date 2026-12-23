import { PERMISSIONS, type FranchisePackageView } from '@izumrud/shared';
import { Settings2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { franchiseApi } from '@/shared/api/franchise-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { actionErrorMessage } from '../franchise-utils';
import { VersionsDialog } from '../PackageDialogs';

/**
 * «Ставка не задана» (RATES_MISSING): переход к редактору версий пакета организации, чтобы создать версию со ставкой.
 * Показывается только при праве управления пакетами; сервер проверяет право сам.
 */
export function ConfigureRatesButton({
  organizationId,
  label,
}: {
  organizationId: string;
  label?: string;
}) {
  const t = useMessages().fg.batch;
  const { can } = useAuth();
  const [pkg, setPkg] = useState<FranchisePackageView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!can(PERMISSIONS.FRANCHISE_PACKAGES_MANAGE)) return null;
  const open = async () => {
    setBusy(true);
    setError(null);
    try {
      const assignment = await franchiseApi.organizationPackage(organizationId);
      const packageId = assignment.current?.packageVersion.packageId;
      const packages = await franchiseApi.listPackages();
      const found = packages.find((p) => p.id === packageId);
      if (!found) throw new Error('package-not-found');
      setPkg(found);
    } catch (e) {
      setError(actionErrorMessage(e, t.failed));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={busy}
        aria-label={label}
        onClick={() => void open()}
        data-testid="configure-rates"
      >
        <Settings2 aria-hidden />
        {t.ratesMissingAction}
      </Button>
      {error ? (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      ) : null}
      {pkg ? <VersionsDialog pkg={pkg} onOpenChange={(o) => !o && setPkg(null)} /> : null}
    </>
  );
}
