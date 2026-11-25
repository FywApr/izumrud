import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { notificationsApi } from '@/shared/api/care-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';

/**
 * Внутренние уведомления сотрудника (ТЗ 2.1.28, 2.1.29): сроки медицинских допусков, задачи,
 * эскалации. Обновляются раз в минуту.
 */
export function NotificationsBell() {
  const m = useMessages().care;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const count = useQuery({
    queryKey: ['notifications', 'count'],
    queryFn: notificationsApi.unreadCount,
    refetchInterval: 60_000,
    retry: false,
  });
  const list = useQuery({
    queryKey: ['notifications', 'list'],
    queryFn: () => notificationsApi.list(),
    retry: false,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  const read = useMutation({ mutationFn: notificationsApi.read, onSuccess: refresh });
  const readAll = useMutation({ mutationFn: notificationsApi.readAll, onSuccess: refresh });
  const unread = count.data?.count ?? 0;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={`${m.notifications.open}${unread ? `: ${unread}` : ''}`}
        >
          <Bell aria-hidden />
          {unread ? (
            <span className="absolute -top-0.5 -right-0.5 flex min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[11px] font-bold text-white">
              {unread > 99 ? '99+' : unread}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(24rem,calc(100vw-2rem))] p-0">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <span className="font-semibold">{m.notifications.title}</span>
          {unread ? (
            <Button size="sm" variant="ghost" onClick={() => readAll.mutate()}>
              {m.notifications.readAll}
            </Button>
          ) : null}
        </div>
        <ul className="max-h-96 divide-y overflow-y-auto">
          {(list.data ?? []).length === 0 ? (
            <li className="px-4 py-6 text-center text-sm text-muted-foreground">
              {m.notifications.empty}
            </li>
          ) : (
            (list.data ?? []).slice(0, 30).map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  className={cn(
                    'w-full px-4 py-3 text-left text-sm hover:bg-accent/40',
                    !n.readAt && 'bg-accent/20',
                  )}
                  onClick={() => {
                    if (!n.readAt) read.mutate(n.id);
                    if (n.link) void navigate(n.link);
                  }}
                >
                  <span className={cn('block', !n.readAt && 'font-semibold')}>{n.title}</span>
                  <span className="block text-xs text-muted-foreground">{n.body}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    {formatDateTime(n.createdAt)}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
        <div className="border-t px-4 py-2 text-right">
          <Link to="/tasks" className="text-sm text-primary hover:underline">
            {m.tasks.allTasks}
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
