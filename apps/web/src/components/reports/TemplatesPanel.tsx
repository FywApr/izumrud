import type { ReportCatalog, ReportTemplateView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, FolderOpen, Play } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import { reportsApi } from '@/shared/api/reports-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { fill } from './report-utils';

interface Props {
  catalog: ReportCatalog | undefined;
  canManage: boolean;
  editingId: string | null;
  onOpen: (template: ReportTemplateView) => void;
  onRun: (template: ReportTemplateView) => void;
  onArchived: (id: string) => void;
}

/** «Мои шаблоны»: личные шаблоны конструктора — открыть, запустить, архивировать. */
export function TemplatesPanel({
  catalog,
  canManage,
  editingId,
  onOpen,
  onRun,
  onArchived,
}: Props) {
  const m = useMessages();
  const t = m.rep.templates;
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: ['reports', 'templates'],
    queryFn: () => reportsApi.templates(),
  });
  const archive = useMutation({
    mutationFn: (id: string) => reportsApi.archiveTemplate(id),
    onSuccess: (_, id) => {
      toast.success(t.archived);
      onArchived(id);
      void queryClient.invalidateQueries({ queryKey: ['reports', 'templates'] });
    },
    onError: (e) => toast.error(toApiError(e).message),
  });

  if (list.isLoading) return <LoadingSkeleton variant="table" />;
  if (list.isError) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  const items = list.data ?? [];
  if (items.length === 0) return <EmptyState title={t.empty} description={t.emptyText} />;
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label={t.title}>
      {items.map((tpl) => (
        <li
          key={tpl.id}
          aria-current={editingId === tpl.id ? 'true' : undefined}
          className="surface flex flex-col gap-3 p-4"
        >
          <div className="min-w-0 space-y-1">
            <h3 className="truncate text-base font-semibold" title={tpl.name}>
              {tpl.name}
            </h3>
            <p className="text-sm text-muted-foreground">
              {catalog?.datasets.find((d) => d.key === tpl.dataset)?.label ?? tpl.dataset}
            </p>
            {tpl.description ? (
              <p className="text-sm break-words" data-testid="template-description">
                {tpl.description}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {fill(t.version, { n: tpl.version })} ·{' '}
              {fill(t.updatedAt, { date: formatDateTime(tpl.updatedAt) })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => onOpen(tpl)}
              aria-label={`${t.open}: ${tpl.name}`}
            >
              <FolderOpen aria-hidden />
              {t.open}
            </Button>
            <Button size="sm" onClick={() => onRun(tpl)} aria-label={`${t.run}: ${tpl.name}`}>
              <Play aria-hidden />
              {t.run}
            </Button>
            {canManage ? (
              <ConfirmDialog
                destructive
                title={t.archiveTitle}
                description={fill(t.archiveText, { name: tpl.name })}
                confirmLabel={t.archive}
                onConfirm={() => archive.mutateAsync(tpl.id).catch(() => undefined)}
                trigger={
                  <Button size="sm" variant="ghost" aria-label={`${t.archive}: ${tpl.name}`}>
                    <Archive aria-hidden />
                    {t.archive}
                  </Button>
                }
              />
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
