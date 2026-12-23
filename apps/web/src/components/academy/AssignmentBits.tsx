import type { AcademyAssignmentView } from '@izumrud/shared';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { academyApi } from '@/shared/api/academy-api';
import { useMessages } from '@/shared/i18n';
import { saveBlob } from '@/shared/lib/files';
import { progressPercent } from './academy-utils';

/** Индикатор прогресса по материалам: текст и полоса (aria progressbar). */
export function AssignmentProgress({
  a,
}: {
  a: Pick<AcademyAssignmentView, 'itemsCompleted' | 'itemsTotal' | 'courseTitle'>;
}) {
  const t = useMessages().acad.mine;
  const pct = progressPercent(a);
  return (
    <div className="min-w-32 space-y-1">
      <div
        role="progressbar"
        aria-label={t.progressLabel(a.courseTitle)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
      <p className="text-xs text-muted-foreground">{t.progress(a.itemsCompleted, a.itemsTotal)}</p>
    </div>
  );
}

/** Скачивание PDF сертификата через API (только для завершённого назначения). */
export function CertificateButton({
  id,
  label,
  text,
}: {
  id: string;
  label: string;
  text: string;
}) {
  const t = useMessages().acad.mine;
  async function download() {
    try {
      saveBlob(await academyApi.certificatePdf(id), `certificate-${id}.pdf`);
    } catch {
      toast.error(t.certificateFailed);
    }
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => void download()}
      aria-label={label}
    >
      <Download aria-hidden />
      {text}
    </Button>
  );
}
