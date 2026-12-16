import type { RankDocumentKind, RankDocumentRef } from '@izumrud/shared';
import { Download, ExternalLink, Printer } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { ranksApi } from '@/shared/api/ranks-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { saveBlob } from '@/shared/lib/files';

type Mode = 'open' | 'print' | 'download';

/** Печать PDF через скрытый iframe; если браузер не даёт печатать — открываем во вкладке. */
function printBlob(blob: Blob) {
  const url = URL.createObjectURL(blob);
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  frame.src = url;
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      window.open(url, '_blank', 'noopener');
    }
  };
  document.body.appendChild(frame);
  setTimeout(() => {
    frame.remove();
    URL.revokeObjectURL(url);
  }, 120_000);
}

interface Props {
  applicationId: string;
  itemId: string;
  kind: RankDocumentKind;
  doc: RankDocumentRef | null;
}

/** Документ позиции: открыть, напечатать, скачать PDF (файл отдаётся только через API). */
export function RankDocumentLinks({ applicationId, itemId, kind, doc }: Props) {
  const m = useMessages().ranks.review;
  const [busy, setBusy] = useState<Mode | null>(null);
  const label = kind === 'application' ? m.docApplication : m.docPetition;
  const run = async (mode: Mode) => {
    if (!doc) return;
    setBusy(mode);
    try {
      const blob = await ranksApi.documentBlob(applicationId, itemId, kind, mode !== 'download');
      if (mode === 'download') saveBlob(blob, doc.fileName);
      else if (mode === 'print') printBlob(blob);
      else {
        const url = URL.createObjectURL(blob);
        if (!window.open(url, '_blank', 'noopener')) toast.error(m.popupBlocked);
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
    } catch (e) {
      toast.error(`${m.docError}: ${toApiError(e).message}`);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="min-w-28 font-medium">{label}</span>
      {doc ? (
        <>
          {!doc.isOfficialTemplate ? <StatusBadge tone="warning" label={m.docSample} /> : null}
          {(
            [
              ['open', m.docOpen, ExternalLink],
              ['print', m.docPrint, Printer],
              ['download', m.docDownload, Download],
            ] as const
          ).map(([mode, text, Icon]) => (
            <Button
              key={mode}
              type="button"
              size="sm"
              variant="outline"
              disabled={busy !== null}
              aria-label={`${text}: ${label}`}
              onClick={() => void run(mode)}
            >
              <Icon aria-hidden />
              {text}
            </Button>
          ))}
        </>
      ) : (
        <span className="text-muted-foreground">{m.docNone}</span>
      )}
    </div>
  );
}
