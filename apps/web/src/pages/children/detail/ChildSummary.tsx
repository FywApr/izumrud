import type { ChildDetail } from '@izumrud/shared';
import { useMutation } from '@tanstack/react-query';
import {
  Archive,
  ArchiveRestore,
  MoreHorizontal,
  Briefcase,
  CalendarDays,
  CalendarPlus,
  FilePlus2,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  HeartPulse,
  MapPin,
  Pencil,
  ShieldCheck,
  User,
  Users,
  Wallet,
  type LucideIcon,
  UserCog,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ChildStatusBadge } from '@/components/children-parents/ChildStatusBadge';
import { IntegrationValue } from '@/components/children-parents/NotConnected';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { childrenApi } from '@/shared/api/children-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { useClientWork } from './use-client-work';
import { formatDate, formatDateTime, formatMoney } from '@/shared/lib/format';
import { ChildAvatar } from './ChildAvatar';
import { useChildMopAbilities } from './mop-hooks';
import { ArchiveDialog, StatusChangeDialog } from './ChildStatusDialogs';

function Field({
  label,
  icon: Icon,
  children,
}: {
  label: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 grid-cols-[1.25rem_minmax(6rem,8.5rem)_minmax(0,1fr)] items-center gap-x-2.5 border-b border-border/50 py-2 last:border-b-0">
      <Icon className="size-4.5 text-primary" aria-hidden />
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm font-medium break-words">{children}</dd>
    </div>
  );
}

/**
 * ИИН раскрывается только по явному действию пользователя с правом children.iin.read;
 * значение не кэшируется и скрывается автоматически.
 */
function IinField({ child }: { child: ChildDetail }) {
  const s = useMessages().cp.detail.summary;
  const [iin, setIin] = useState<string | null>(null);
  const reveal = useMutation({
    mutationFn: () => childrenApi.revealIin(child.id),
    onSuccess: (data) => {
      setIin(data.iin);
      setTimeout(() => setIin(null), 30_000);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Field label={s.iin} icon={ShieldCheck}>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-mono">{iin ?? (child.hasIin ? '••••••' : s.iinAbsent)}</span>
        {child.hasIin && child.abilities.viewIin ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => (iin ? setIin(null) : reveal.mutate())}
            disabled={reveal.isPending}
            aria-label={iin ? s.hideIin : s.showIin}
          >
            {iin ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
            {iin ? s.hideIin : s.showIin}
          </Button>
        ) : null}
      </span>
    </Field>
  );
}

/** Карточка-показатель справа от summary (как «К оплате» и «Медосмотр» в макете ТЗ). */
function SummaryStat({
  icon: Icon,
  title,
  value,
  hint,
  tone,
  onOpen,
  openLabel,
}: {
  icon: LucideIcon;
  title: string;
  value: ReactNode;
  hint?: ReactNode;
  tone: 'emerald' | 'rose' | 'slate' | 'amber';
  onOpen?: () => void;
  openLabel?: string;
}) {
  const tones = {
    emerald: {
      card: 'from-emerald-50 to-card',
      icon: 'bg-emerald-100 text-emerald-700',
      value: 'text-foreground',
    },
    rose: {
      card: 'from-rose-50 to-card',
      icon: 'bg-rose-100 text-rose-600',
      value: 'text-rose-600',
    },
    amber: {
      card: 'from-amber-50 to-card',
      icon: 'bg-amber-100 text-amber-700',
      value: 'text-amber-700',
    },
    slate: {
      card: 'from-slate-50 to-card',
      icon: 'bg-slate-100 text-slate-600',
      value: 'text-foreground',
    },
  }[tone];
  return (
    <section
      className={cn(
        'surface flex flex-col justify-between gap-3 bg-gradient-to-br p-4 sm:p-5',
        tones.card,
      )}
      aria-label={title}
    >
      <span className={cn('flex size-11 items-center justify-center rounded-xl', tones.icon)}>
        <Icon className="size-5.5" aria-hidden />
      </span>
      <div className="flex items-end justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground/80">{title}</p>
          <p className={cn('text-xl font-bold tracking-tight sm:text-2xl', tones.value)}>{value}</p>
          {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
        </div>
        {onOpen ? (
          <Button variant="ghost" size="icon-sm" onClick={onOpen} aria-label={openLabel}>
            <ChevronRight aria-hidden />
          </Button>
        ) : null}
      </div>
    </section>
  );
}

/** Действия управления карточкой (в строке заголовка страницы). */
/** Ответственный администратор (ТЗ 2.4.2) — по каждому филиалу ребёнка. */
function ResponsibleValue({ childId }: { childId: string }) {
  const work = useClientWork(childId);
  const list = work.data?.responsible ?? [];
  if (!work.data) return <>—</>;
  return <>{list.length ? list.map((r) => r.user.fullName).join(', ') : '—'}</>;
}

export function ChildActions({
  child,
  onEdit,
  onBookTrial,
  onEnroll,
}: {
  child: ChildDetail;
  onEdit?: () => void;
  onBookTrial?: () => void;
  onEnroll?: () => void;
}) {
  const m = useMessages();
  const { canBookTrial, canEnroll } = useChildMopAbilities(child);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const isArchived = child.status === 'ARCHIVED';
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={m.mop.actions.group}>
      {canBookTrial && onBookTrial ? (
        <Button onClick={onBookTrial} data-testid="child-book-trial">
          <CalendarPlus aria-hidden />
          {m.mop.actions.bookTrial}
        </Button>
      ) : null}
      {canEnroll && onEnroll ? (
        <Button onClick={onEnroll} data-testid="child-enroll">
          <FilePlus2 aria-hidden />
          {m.mop.actions.enroll}
        </Button>
      ) : null}
      {child.abilities.update && child.status !== 'ARCHIVED' && onEdit ? (
        <Button variant="outline" onClick={onEdit}>
          <Pencil aria-hidden />
          {m.cp.detail.actions.edit}
        </Button>
      ) : null}
      {child.abilities.changeStatus && child.status !== 'ARCHIVED' ? (
        <StatusChangeDialog child={child} />
      ) : null}
      {child.abilities.archive ? (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                aria-label={m.cp.detail.actions.more}
                data-testid="child-more-actions"
              >
                <MoreHorizontal aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                variant={isArchived ? 'default' : 'destructive'}
                onSelect={() => setArchiveOpen(true)}
              >
                {isArchived ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
                {isArchived ? m.cp.detail.actions.restore : m.cp.detail.actions.archive}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <ArchiveDialog child={child} open={archiveOpen} onOpenChange={setArchiveOpen} />
        </>
      ) : null}
    </div>
  );
}

/**
 * Верхний summary-блок карточки ребёнка (ТЗ 2.1.3, 2.1.4) в композиции макета ТЗ:
 * фото, ФИО, статус и ключевые параметры + показатели «К оплате» и «Медосмотр».
 * ИИН не выводится в открытом виде; сводка по услугам — по всем активным услугам.
 */
export function ChildSummary({
  child,
  onOpenTab,
}: {
  child: ChildDetail;
  onOpenTab?: (tab: string) => void;
}) {
  const m = useMessages();
  const s = m.cp.detail.summary;
  const i = child.integrations;
  const medical = child.medical;
  const medicalDate = medical.validUntil
    ? formatDate(medical.validUntil, { timeZone: 'UTC' })
    : null;

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_17rem] 2xl:grid-cols-[minmax(0,1fr)_15rem_15rem]">
      <section className="surface p-4 sm:p-5" aria-label={child.fullName}>
        <div className="flex flex-col gap-5 md:flex-row">
          <div className="flex min-w-0 items-start gap-4 md:w-[19rem] md:shrink-0 2xl:w-[21rem]">
            <ChildAvatar
              childId={child.id}
              fullName={child.fullName}
              hasPhoto={child.hasPhoto}
              version={child.updatedAt}
              canUpload={child.abilities.update && child.status !== 'ARCHIVED'}
            />
            <div className="min-w-0 space-y-2 pt-1">
              <h2 className="text-xl leading-tight font-bold tracking-tight sm:text-2xl">
                {child.fullName}
              </h2>
              <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                <span>{m.cp.detail.years(child.age)}</span>
                <span aria-hidden>•</span>
                <span className="tabular-nums">
                  {formatDate(child.birthDate, { timeZone: 'UTC' })}
                </span>
                <span aria-hidden>•</span>
                <span className="font-mono text-xs">ID {child.code}</span>
              </p>
              <ChildStatusBadge status={child.status} size="lg" />
            </div>
          </div>
          <dl className="min-w-0 flex-1 border-border/60 md:border-l md:pl-5">
            <Field label={s.branch} icon={MapPin}>
              {child.branches.map((b) => b.name).join(', ') || '—'}
            </Field>
            <Field label={s.groups} icon={Users}>
              <IntegrationValue
                value={i.groups}
                render={(g) => g.map((x) => x.name).join(', ') || '—'}
              />
            </Field>
            <Field label={s.coaches} icon={User}>
              <IntegrationValue
                value={i.coaches}
                render={(c) => c.map((x) => x.fullName).join(', ') || '—'}
              />
            </Field>
            <Field label={s.responsible} icon={UserCog}>
              <ResponsibleValue childId={child.id} />
            </Field>
            <Field label={s.startDate} icon={CalendarDays}>
              <IntegrationValue
                value={i.services}
                render={(list) => {
                  const dates = list
                    .map((x) => x.startedAt)
                    .filter(Boolean)
                    .sort();
                  return dates[0] ? formatDate(dates[0]) : '—';
                }}
              />
            </Field>
            <Field label={s.services} icon={Briefcase}>
              <IntegrationValue
                value={i.services}
                render={(list) => (list.length ? list.map((x) => x.title).join(', ') : '—')}
              />
            </Field>
            <Field label={s.nextLesson} icon={Clock}>
              <IntegrationValue
                value={i.nextLesson}
                render={(lesson) =>
                  lesson ? (
                    <span data-testid="next-lesson">
                      <span className="text-muted-foreground">
                        {lesson.kind === 'TRIAL' ? s.nextLessonTrial : s.nextLessonLesson}:{' '}
                      </span>
                      {formatDateTime(lesson.startsAt)}
                      {lesson.group ? ` · ${lesson.group.name}` : ` · ${lesson.title}`}
                      {lesson.coach ? ` · ${lesson.coach.fullName}` : ''}
                    </span>
                  ) : (
                    <span className="font-normal text-muted-foreground" data-testid="next-lesson">
                      {s.nextLessonNone}
                    </span>
                  )
                }
              />
            </Field>
            <IinField child={child} />
          </dl>
        </div>
      </section>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1 2xl:contents">
        <SummaryStat
          icon={Wallet}
          tone="emerald"
          title={s.amountDue}
          value={
            <IntegrationValue value={i.finance} render={(fin) => formatMoney(fin.amountDue)} />
          }
          hint={
            <>
              {s.account}:{' '}
              <IntegrationValue
                value={i.finance}
                render={(fin) => formatMoney(fin.accountBalance)}
              />
            </>
          }
          onOpen={onOpenTab ? () => onOpenTab('finance') : undefined}
          openLabel={m.cp.detail.tabs.finance}
        />
        <SummaryStat
          icon={HeartPulse}
          tone={
            medical.status === 'SUSPENDED'
              ? 'rose'
              : medical.status === 'EXPIRING'
                ? 'amber'
                : medical.status === 'CLEARED'
                  ? 'emerald'
                  : 'slate'
          }
          title={s.medicalCheck}
          value={m.cp.medical.short[medical.status]}
          hint={
            medical.status === 'SUSPENDED'
              ? `${s.suspendedUntil} ${
                  medical.suspendedUntil
                    ? formatDate(medical.suspendedUntil, { timeZone: 'UTC' })
                    : s.suspendedOpen
                }`
              : medical.status === 'NONE'
                ? s.uploadCertificate
                : medicalDate
                  ? `${s.validUntil} ${medicalDate}`
                  : m.cp.medical.indefinite
          }
          onOpen={
            onOpenTab && child.abilities.readDocuments ? () => onOpenTab('documents') : undefined
          }
          openLabel={m.cp.detail.tabs.documents}
        />
      </div>
    </div>
  );
}
