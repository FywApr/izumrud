import type { ChildDetail } from '@izumrud/shared';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { CreateTaskDialog } from '@/components/care/CreateTaskDialog';
import { TaskList } from '@/components/care/TaskList';
import { ErrorState } from '@/components/common/ErrorState';
import { Button } from '@/components/ui/button';
import { useMessages } from '@/shared/i18n';

/** Задачи ребёнка и запросы в отдел учёта (ТЗ 2.1.29) с переходом в общий реестр. */
export function ChildTasksTab({ child }: { child: ChildDetail }) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  if (!child.abilities.readTasks && !child.abilities.createTasks)
    return (
      <ErrorState
        variant="forbidden"
        title={m.common.forbiddenTitle}
        description={m.common.forbiddenText}
      />
    );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap justify-end gap-2">
        <Button asChild variant="outline">
          <Link to="/tasks">{m.care.tasks.allTasks}</Link>
        </Button>
        {child.abilities.createTasks && child.status !== 'ARCHIVED' ? (
          <Button onClick={() => setOpen(true)}>
            <Plus aria-hidden />
            {m.care.tasks.create}
          </Button>
        ) : null}
      </div>
      <TaskList base={{ childId: child.id }} />
      {open ? <CreateTaskDialog child={child} open onOpenChange={setOpen} /> : null}
    </div>
  );
}
