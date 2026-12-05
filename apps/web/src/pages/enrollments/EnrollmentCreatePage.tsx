import {
  MAX_DURATION_MONTHS,
  PERMISSIONS,
  TARIFF_CATEGORY_LABELS,
  TRAINING_LEVEL_LABELS,
  VOUCHER_CATEGORIES,
  type DiscountInput,
  type QuoteRequest,
} from '@izumrud/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { ChildPicker, type PickedEntity } from '@/components/children-parents/EntityPicker';
import { PageHeader } from '@/components/common/PageHeader';
import { DiscountFields } from '@/components/enrollments/DiscountFields';
import { PriceBreakdown } from '@/components/enrollments/PriceBreakdown';
import { SlotPicker } from '@/components/enrollments/SlotPicker';
import { TariffCategoryBadge } from '@/components/enrollments/badges';
import { discountComplete } from '@/components/enrollments/discount';
import { todayAlmaty } from '@/components/enrollments/schedule';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { accessBranchesApi, childrenApi } from '@/shared/api/children-api';
import { financeApi } from '@/shared/api/finance-api';
import { useAuth } from '@/shared/auth/auth-context';
import { enrollmentsApi } from '@/shared/api/enrollments-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';

/** Значение «без группы» для индивидуальных занятий и постановки программ. */
const NO_GROUP = '__none__';
const ALL_COACHES = '__all__';

function Step({
  n,
  title,
  children,
  hint,
}: {
  n: number;
  title: string;
  children: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <section className="surface p-4 sm:p-5" aria-label={title}>
      <h2 className="mb-3 flex items-center gap-2.5 text-base font-semibold">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
          {n}
        </span>
        {title}
      </h2>
      {children}
      {hint ? <p className="mt-2 text-xs text-muted-foreground">{hint}</p> : null}
    </section>
  );
}

/**
 * «Оформить абонемент» (ТЗ 2.1.7): каскад филиал → тренер → группа → тариф → дни, скидка,
 * длительность и дата начала. Стоимость и тип продажи рассчитывает сервер; при сохранении все
 * условия проверяются повторно.
 */
export function EnrollmentCreatePage() {
  const { can } = useAuth();
  const m = useMessages().en;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const presetChildId = params.get('childId');

  const [child, setChild] = useState<PickedEntity | null>(null);
  const [branchId, setBranchId] = useState('');
  const [coachId, setCoachId] = useState(ALL_COACHES);
  const [groupId, setGroupId] = useState('');
  const [tariffId, setTariffId] = useState('');
  const [slotIds, setSlotIds] = useState<string[]>([]);
  const [discount, setDiscount] = useState<DiscountInput>({ type: 'NONE' });
  const [durationMonths, setDurationMonths] = useState(1);
  const [startDate, setStartDate] = useState(todayAlmaty());
  const [comment, setComment] = useState('');
  const [voucherNumber, setVoucherNumber] = useState('');

  // Ребёнок из карточки — без повторного ввода; филиал по умолчанию — филиал ребёнка.
  const preset = useQuery({
    queryKey: ['children', presetChildId],
    queryFn: () => childrenApi.get(presetChildId as string),
    enabled: Boolean(presetChildId),
  });
  const presetChild = preset.data ?? null;
  const selectedChild =
    child ??
    (presetChild
      ? { id: presetChild.id, label: presetChild.fullName, description: presetChild.code }
      : null);

  const branches = useQuery({
    queryKey: ['access-branches', PERMISSIONS.SERVICES_ENROLL],
    queryFn: () => accessBranchesApi.list(PERMISSIONS.SERVICES_ENROLL),
  });
  const effectiveBranch =
    branchId ||
    (presetChild && !child
      ? (presetChild.branches.find((b) => branches.data?.some((x) => x.id === b.id))?.id ?? '')
      : '') ||
    (branches.data?.length === 1 ? branches.data[0]!.id : '');

  const options = useQuery({
    queryKey: ['enrollment-options', effectiveBranch, coachId, groupId],
    queryFn: () =>
      enrollmentsApi.options({
        branchId: effectiveBranch,
        coachId: coachId === ALL_COACHES ? undefined : coachId,
        groupId: groupId && groupId !== NO_GROUP ? groupId : undefined,
      }),
    enabled: Boolean(effectiveBranch),
    placeholderData: keepPreviousData,
  });
  const group = options.data?.groups.find((g) => g.id === groupId) ?? null;
  const tariff = options.data?.tariffs.find((t) => t.id === tariffId) ?? null;
  const voucher = tariff !== null && VOUCHER_CATEGORIES.includes(tariff.category);
  const effectiveCoach = coachId === ALL_COACHES ? (group?.coach.id ?? '') : coachId;

  const ready =
    Boolean(selectedChild && effectiveBranch && tariffId && startDate) &&
    (groupId === NO_GROUP ? Boolean(effectiveCoach) : Boolean(group)) &&
    (groupId === NO_GROUP ||
      (slotIds.length > 0 &&
        (tariff?.lessonsPerWeek === null ||
          tariff?.lessonsPerWeek === undefined ||
          slotIds.length === tariff.lessonsPerWeek))) &&
    discountComplete(discount);

  // Ключ запроса сравнивается TanStack Query по значению — мемоизация не нужна.
  const request: QuoteRequest | null =
    ready && selectedChild
      ? {
          childId: selectedChild.id,
          branchId: effectiveBranch,
          ...(groupId && groupId !== NO_GROUP ? { groupId } : {}),
          ...(effectiveCoach ? { coachId: effectiveCoach } : {}),
          tariffId,
          slotIds: groupId === NO_GROUP ? [] : slotIds,
          startDate,
          durationMonths,
          discount,
        }
      : null;

  const quote = useQuery({
    queryKey: ['enrollment-quote', request],
    queryFn: () => enrollmentsApi.quote(request as QuoteRequest),
    enabled: request !== null,
    retry: false,
    placeholderData: keepPreviousData,
  });

  const create = useMutation({
    mutationFn: () =>
      enrollmentsApi.create({
        ...(request as QuoteRequest),
        ...(voucherNumber.trim() ? { voucherApplicationNumber: voucherNumber.trim() } : {}),
        ...(comment.trim() ? { comment: comment.trim() } : {}),
      }),
    onSuccess: async (service) => {
      toast.success(m.form.success);
      void queryClient.invalidateQueries({ queryKey: ['children'] });
      void queryClient.invalidateQueries({ queryKey: ['child-services'] });
      // ТЗ 2.2.11: начисление по новой услуге формируется сразу (идемпотентно), и при остатке на
      // лицевом счёте сотруднику предлагается зачесть его — только с явным подтверждением.
      let offer = false;
      if (can(PERMISSIONS.FINANCE_READ)) {
        try {
          await financeApi.accrueService(service.id);
          const account = await financeApi.account(service.childId);
          offer =
            account.available !== '0.00' &&
            account.openCharges.length > 0 &&
            can(PERMISSIONS.FINANCE_PAYMENTS_REALLOCATE);
        } catch {
          offer = false;
        }
      }
      void navigate(`/children/${service.childId}?tab=${offer ? 'finance&offset=1' : 'services'}`);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });

  const resetFrom = (level: 'branch' | 'coach' | 'group') => {
    if (level === 'branch') setCoachId(ALL_COACHES);
    if (level !== 'group') setGroupId('');
    setSlotIds([]); // ТЗ 2.1.7: при смене группы выбранные дни сбрасываются
    if (level !== 'group') setTariffId('');
  };

  const canSubmit =
    request !== null &&
    quote.isSuccess &&
    !quote.isFetching &&
    (!voucher || voucherNumber.trim()) &&
    !create.isPending;
  const quoteError = quote.isError ? toApiError(quote.error).message : null;

  return (
    <div className="space-y-5">
      <PageHeader title={m.form.title} description={m.form.subtitle} />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0 space-y-4">
          <Step n={1} title={m.form.child}>
            {selectedChild && (child || presetChild) ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/40 bg-accent/40 px-3 py-2">
                <span className="min-w-0 text-sm">
                  <span className="block font-semibold">{selectedChild.label}</span>
                  <span className="block text-xs text-muted-foreground">
                    {selectedChild.description}
                  </span>
                </span>
                {!presetChildId ? (
                  <Button variant="ghost" size="sm" onClick={() => setChild(null)}>
                    {m.form.changeChild}
                  </Button>
                ) : null}
              </div>
            ) : (
              <ChildPicker value={child} onChange={setChild} />
            )}
          </Step>

          <Step n={2} title={`${m.form.branch} · ${m.form.coach} · ${m.form.group}`}>
            <div className="grid gap-3 md:grid-cols-3">
              <div className="space-y-1.5">
                <Label>{m.form.branch}</Label>
                <Select
                  value={effectiveBranch}
                  onValueChange={(v) => {
                    setBranchId(v);
                    resetFrom('branch');
                  }}
                >
                  <SelectTrigger className="w-full" aria-label={m.form.branch}>
                    <SelectValue placeholder={m.form.selectBranch} />
                  </SelectTrigger>
                  <SelectContent>
                    {(branches.data ?? []).map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>{m.form.coach}</Label>
                <Select
                  value={coachId}
                  disabled={!effectiveBranch}
                  onValueChange={(v) => {
                    setCoachId(v);
                    resetFrom('coach');
                  }}
                >
                  <SelectTrigger className="w-full" aria-label={m.form.coach}>
                    <SelectValue placeholder={m.form.selectCoach} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_COACHES}>{m.form.anyCoach}</SelectItem>
                    {(options.data?.coaches ?? []).map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.fullName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>{m.form.group}</Label>
                <Select
                  value={groupId}
                  disabled={!effectiveBranch}
                  onValueChange={(v) => {
                    setGroupId(v);
                    resetFrom('group');
                  }}
                >
                  <SelectTrigger className="w-full" aria-label={m.form.group}>
                    <SelectValue placeholder={m.form.selectGroup} />
                  </SelectTrigger>
                  <SelectContent>
                    {(options.data?.groups ?? []).map((g) => (
                      <SelectItem key={g.id} value={g.id}>
                        {g.name}
                      </SelectItem>
                    ))}
                    {coachId !== ALL_COACHES ? (
                      <SelectItem value={NO_GROUP}>{m.form.groupLess}</SelectItem>
                    ) : null}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {group ? (
              <p className="mt-3 text-xs text-muted-foreground">
                {group.direction.name} · {TRAINING_LEVEL_LABELS[group.level]} ·{' '}
                {group.coach.fullName} · {group.hall.name} ·{' '}
                {m.form.capacity(group.activeServices, group.capacity)}
              </p>
            ) : effectiveBranch && options.data && options.data.groups.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">{m.form.noGroups}</p>
            ) : null}
          </Step>

          <Step n={3} title={m.form.tariff}>
            {options.data && options.data.tariffs.length === 0 ? (
              <p className="text-sm text-muted-foreground">{m.form.noTariffs}</p>
            ) : (
              <div
                className="grid gap-2 sm:grid-cols-2"
                role="radiogroup"
                aria-label={m.form.tariff}
              >
                {(options.data?.tariffs ?? []).map((t) => {
                  const selected = t.id === tariffId;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={!t.compatible}
                      onClick={() => setTariffId(t.id)}
                      title={t.incompatibilityReason ?? undefined}
                      className={cn(
                        'flex min-h-16 flex-col items-start gap-1 rounded-xl border p-3 text-left text-sm transition-colors',
                        selected
                          ? 'border-primary bg-accent/50 ring-2 ring-primary/30'
                          : 'border-border bg-card hover:border-primary/50',
                        !t.compatible && 'cursor-not-allowed opacity-50 hover:border-border',
                      )}
                    >
                      <span className="flex w-full items-start justify-between gap-2">
                        <span className="font-semibold">{t.name}</span>
                        <TariffCategoryBadge category={t.category} />
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {[
                          t.lessonsPerWeek ? m.common.perWeek(t.lessonsPerWeek) : null,
                          t.lessonDurationMinutes
                            ? m.common.minutes(t.lessonDurationMinutes)
                            : null,
                          t.level ? TRAINING_LEVEL_LABELS[t.level] : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || TARIFF_CATEGORY_LABELS[t.category]}
                      </span>
                      {!t.compatible && t.incompatibilityReason ? (
                        <span className="text-xs text-amber-700">
                          {m.form.incompatible}: {t.incompatibilityReason}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </Step>

          <Step
            n={4}
            title={m.form.days}
            hint={
              groupId === NO_GROUP
                ? m.form.daysNoGroup
                : m.form.daysHint(tariff?.lessonsPerWeek ?? null)
            }
          >
            {group && groupId !== NO_GROUP ? (
              <SlotPicker
                label={m.form.days}
                slots={group.slots}
                value={slotIds}
                onChange={setSlotIds}
                required={tariff?.lessonsPerWeek ?? null}
                durationMinutes={tariff?.lessonDurationMinutes ?? null}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                {groupId === NO_GROUP ? m.form.daysNoGroup : m.form.selectGroup}
              </p>
            )}
          </Step>

          <Step n={5} title={`${m.form.discount} · ${m.form.duration} · ${m.form.startDate}`}>
            <div className="grid gap-4 md:grid-cols-2">
              <DiscountFields
                value={discount}
                onChange={setDiscount}
                childId={selectedChild?.id ?? null}
                category={tariff?.category ?? null}
              />
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label>{m.form.duration}</Label>
                  <Select
                    value={String(durationMonths)}
                    onValueChange={(v) => setDurationMonths(Number(v))}
                  >
                    <SelectTrigger className="w-full" aria-label={m.form.duration}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Array.from({ length: MAX_DURATION_MONTHS }, (_, i) => i + 1).map((n) => (
                        <SelectItem key={n} value={String(n)}>
                          {m.common.months(n)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="start-date">{m.form.startDate}</Label>
                  <Input
                    id="start-date"
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                </div>
                {voucher ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="voucher-number">
                      {m.form.voucherNumber}
                      <span className="text-destructive" aria-hidden>
                        {' '}
                        *
                      </span>
                    </Label>
                    <Input
                      id="voucher-number"
                      maxLength={64}
                      value={voucherNumber}
                      onChange={(e) => setVoucherNumber(e.target.value)}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          </Step>

          <Step n={6} title={m.form.comment}>
            <Textarea
              aria-label={m.form.comment}
              rows={3}
              maxLength={2000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </Step>
        </div>

        <aside className="space-y-4 xl:sticky xl:top-24 xl:self-start">
          <PriceBreakdown
            quote={request ? quote.data : null}
            loading={quote.isFetching}
            error={quoteError}
          />
          <Button
            className="h-12 w-full text-base"
            disabled={!canSubmit}
            onClick={() => create.mutate()}
            data-testid="enrollment-submit"
          >
            {create.isPending ? m.form.submitting : m.form.submit}
          </Button>
          <p className="text-xs text-muted-foreground">{m.quote.serverNote}</p>
        </aside>
      </div>
    </div>
  );
}
