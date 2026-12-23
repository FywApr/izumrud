import { PERMISSIONS } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArrowLeft, Copy, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { academyKeys, canEditCourse } from '@/components/academy/academy-utils';
import { AssignDialog } from '@/components/academy/AssignDialog';
import { CourseEditor } from '@/components/academy/CourseEditor';
import { CourseReadOnly } from '@/components/academy/CourseReadOnly';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { Button } from '@/components/ui/button';
import { academyApi } from '@/shared/api/academy-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

const TONE = { DRAFT: 'warning', PUBLISHED: 'success', ARCHIVED: 'neutral' } as const;

/** Курс: черновик редактируется, опубликованный — только просмотр; правка опубликованного — через копию. */
export function CoursePage() {
  const { id = '' } = useParams<{ id: string }>();
  const all = useMessages().acad;
  const t = all.course;
  const { can, canNetwork } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [assigning, setAssigning] = useState(false);
  const query = useQuery({
    queryKey: academyKeys.course(id),
    queryFn: () => academyApi.getCourse(id),
  });
  const copy = useMutation({
    mutationFn: () => academyApi.copyCourse(id),
    onSuccess: async (c) => {
      toast.success(t.copied);
      await qc.invalidateQueries({ queryKey: academyKeys.courses });
      void navigate(`/academy/courses/${c.id}`);
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.copyFailed)),
  });
  const archive = useMutation({
    mutationFn: () => academyApi.archiveCourse(id),
    onSuccess: async (c) => {
      toast.success(t.archived);
      qc.setQueryData(academyKeys.course(id), c);
      await qc.invalidateQueries({ queryKey: academyKeys.courses });
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.archiveFailed)),
  });
  const back = (
    <Button asChild variant="ghost" size="sm" className="-ml-2">
      <Link to="/academy?tab=courses">
        <ArrowLeft aria-hidden />
        {t.back}
      </Link>
    </Button>
  );
  if (query.isLoading) return <LoadingSkeleton variant="page" />;
  if (query.isError || !query.data) {
    return (
      <div className="space-y-4">
        {back}
        <ErrorState title={t.loadError} error={query.error} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  const c = query.data;
  const editable = canEditCourse(
    c.scope,
    can(PERMISSIONS.ACADEMY_MANAGE),
    canNetwork(PERMISSIONS.ACADEMY_MANAGE),
  );
  return (
    <div className="space-y-5">
      {back}
      <PageHeader
        title={c.title}
        description={t.summaryItems(c.itemsCount)}
        actions={
          <>
            {c.status === 'PUBLISHED' && can(PERMISSIONS.ACADEMY_ASSIGN) ? (
              <Button type="button" onClick={() => setAssigning(true)} data-testid="course-assign">
                <UserPlus aria-hidden />
                {t.assign}
              </Button>
            ) : null}
            {editable && c.status !== 'DRAFT' ? (
              <Button
                type="button"
                variant="outline"
                disabled={copy.isPending}
                onClick={() => copy.mutate()}
                data-testid="course-copy"
              >
                <Copy aria-hidden />
                {t.copy}
              </Button>
            ) : null}
            {editable && c.status === 'PUBLISHED' ? (
              <ConfirmDialog
                trigger={
                  <Button type="button" variant="outline" disabled={archive.isPending}>
                    <Archive aria-hidden />
                    {t.archive}
                  </Button>
                }
                title={t.archiveTitle}
                description={t.archiveText}
                destructive
                onConfirm={() => archive.mutateAsync().catch(() => undefined)}
              />
            ) : null}
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge label={all.courseStatus[c.status]} tone={TONE[c.status]} />
        <StatusBadge label={all.scope[c.scope]} tone="neutral" />
      </div>
      {!editable && c.scope === 'NETWORK' ? (
        <p className="text-sm text-muted-foreground">{t.networkReadonly}</p>
      ) : null}
      {c.status === 'PUBLISHED' ? (
        <p className="text-sm text-muted-foreground">{t.publishedNote}</p>
      ) : null}
      {c.status === 'ARCHIVED' ? (
        <p className="text-sm text-muted-foreground">{t.archivedNote}</p>
      ) : null}
      {c.status === 'DRAFT' && editable ? (
        <CourseEditor key={`${c.id}-${c.createdAt}`} course={c} />
      ) : (
        <CourseReadOnly course={c} />
      )}
      {assigning ? <AssignDialog courseId={c.id} onOpenChange={setAssigning} /> : null}
    </div>
  );
}
