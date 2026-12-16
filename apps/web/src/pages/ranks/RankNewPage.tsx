import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/common/PageHeader';
import { useMessages } from '@/shared/i18n';
import { RankDraftEditor } from './RankDraftEditor';

export function RankNewPage() {
  const m = useMessages().ranks;
  return (
    <div className="space-y-5">
      <Link
        to="/ranks"
        className="inline-flex items-center gap-1 text-sm text-primary underline-offset-2 hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {m.back}
      </Link>
      <PageHeader title={m.createTitle} />
      <RankDraftEditor />
    </div>
  );
}
