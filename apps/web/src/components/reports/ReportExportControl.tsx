import { PERMISSIONS } from '@izumrud/shared';
import { Download, FileSpreadsheet, Loader2 } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { useReportExport, type ExportSource } from './use-report-export';

/**
 * Кнопка «Выгрузить в Excel» с ходом фоновой выгрузки. `getSource` возвращает источник выгрузки на момент
 * нажатия (запрос конструктора / базовый отчёт / шаблон).
 */
export function ReportExportControl({
  getSource,
  disabled,
}: {
  getSource: () => ExportSource | null;
  disabled?: boolean;
}) {
  const m = useMessages();
  const t = m.rep.export;
  const { can } = useAuth();
  const exp = useReportExport();
  if (!can(PERMISSIONS.ANALYTICS_REPORTS_EXPORT)) return null;
  const cur = exp.current;
  const running = cur?.status === 'QUEUED' || cur?.status === 'RUNNING';

  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="outline"
        disabled={disabled || exp.isStarting || running}
        onClick={() => {
          const source = getSource();
          if (source) exp.start(source);
        }}
      >
        {exp.isStarting ? (
          <Loader2 className="animate-spin" aria-hidden />
        ) : (
          <FileSpreadsheet aria-hidden />
        )}
        {exp.isStarting ? t.working : t.button}
      </Button>
      {exp.error ? (
        <p role="alert" className="text-sm text-destructive">
          {exp.error}
        </p>
      ) : null}
      {cur ? (
        <div
          role="status"
          aria-live="polite"
          aria-label={t.progressLabel}
          className="max-w-md space-y-2 rounded-xl border bg-card p-3 text-sm"
        >
          <p className="font-medium">{running ? t.queuedTitle : cur.title}</p>
          <p className="text-muted-foreground">
            {t[`status${cur.status}` as const]}
            {cur.rowCount !== null ? ` · ${t.rows}: ${cur.rowCount}` : ''}
          </p>
          {running ? (
            <div
              role="progressbar"
              aria-label={t.progressLabel}
              className="h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <div className="h-full w-1/3 animate-pulse rounded-full bg-primary" />
            </div>
          ) : null}
          {cur.status === 'FAILED' ? (
            <p role="alert" className="text-destructive">
              {t.failed}
              {cur.error ? `: ${cur.error}` : ''}
            </p>
          ) : null}
          {cur.status === 'DONE' && cur.downloadable ? (
            <Button
              type="button"
              size="sm"
              disabled={exp.isDownloading}
              onClick={() => exp.download(cur.id)}
            >
              <Download aria-hidden />
              {t.download}
            </Button>
          ) : null}
          <p>
            <Link
              to="/reports?tab=exports"
              className="text-primary underline-offset-4 hover:underline"
            >
              {t.openList}
            </Link>
          </p>
        </div>
      ) : null}
    </div>
  );
}
