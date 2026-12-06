import {
  MAX_DURATION_MONTHS,
  PERMISSIONS,
  TARIFF_CATEGORY_LABELS,
  TRAINING_LEVEL_LABELS,
  VOUCHER_CATEGORIES,
  type DiscountInput,
  type QuoteRequest,
  type ServicePaymentType,
} from '@izumrud/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { ChildPicker, type PickedEntity } from '@/components/children-parents/EntityPicker';
import { PageHeader } from '@/components/common/PageHeader';
import { ChildTimePicker } from '@/components/enrollments/ChildTimePicker';
import { DiscountFields } from '@/components/enrollments/DiscountFields';
import { PriceBreakdown } from '@/components/enrollments/PriceBreakdown';
import { SlotPicker } from '@/components/enrollments/SlotPicker';
import { TariffCategoryBadge } from '@/components/enrollments/badges';
import {
  EMPTY_CHILD_TIME,
  resolveChildTimes,
  type ChildTimeState,
} from '@/components/enrollments/child-time';
import { discountComplete } from '@/components/enrollments/discount';
import { todayAlmaty } from '@/components/enrollments/schedule';
import { EnrollmentPayableSummary } from '@/components/finance/EnrollmentPayableSummary';
import { TrialOffsetBlock } from '@/components/finance/TrialOffsetBlock';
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
import { formatDate, formatMoney } from '@/shared/lib/format';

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

function TariffOption({
  tariff: t,
  selected,
  onSelect,
}: {
  tariff: {
    id: string;
    name: string;
    category: import('@izumrud/shared').TariffCategory;
    lessonsPerWeek: number | null;
    lessonDurationMinutes: number | null;
    level: import('@izumrud/shared').TrainingLevel | null;
    legacy: boolean;
    compatible: boolean;
    incompatibilityReason: string | null;
  };
  selected: boolean;
  onSelect: () => void;
}) {
  const m = useMessages().en;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={!t.compatible}
      onClick={onSelect}
      title={t.incompatibilityReason ?? undefined}
      className={cn(
        'flex min-h-16 min-w-0 flex-col items-start gap-1 rounded-xl border p-3 text-left text-sm transition-colors',
        selected
          ? 'border-primary bg-accent/50 ring-2 ring-primary/30'
          : 'border-border bg-card hover:border-primary/50',
        !t.compatible && 'cursor-not-allowed opacity-60 hover:border-border',
      )}
    >
      <span className="flex w-full items-start justify-between gap-2">
        <span className="min-w-0 font-semibold break-words">{t.name}</span>
        <span className="flex shrink-0 flex-wrap items-center gap-1">
          {t.legacy ? (
            <span className="rounded-lg bg-muted px-2 py-1 text-xs text-muted-foreground">
              {m.cf.legacyTariff}
            </span>
          ) : null}
          <TariffCategoryBadge category={t.category} />
        </span>
      </span>
      <span className="text-xs text-muted-foreground">
        {[
          t.lessonsPerWeek ? m.common.perWeek(t.lessonsPerWeek) : null,
          t.lessonDurationMinutes ? m.common.minutes(t.lessonDurationMinutes) : null,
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
}

/**
 * «Оформить абонемент» (ТЗ 2.1.7; замечания 30.11.2026, 1.3): каскад филиал → тренер → группа →
 * дни занятий → тариф (только подходящие по дням), тип оплаты, время ребёнка, скидка, длительность
 * в календарных месяцах и дата начала. Стоимость и тип продажи рассчитывает сервер; при
 * сохранении все условия проверяются повторно.
 */
export function EnrollmentCreatePage() {
  const { can } = useAuth();
  const m = useMessages().en;
  const cf = m.cf;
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
  const [voucherTouched, setVoucherTouched] = useState(false);
  const [paymentType, setPaymentType] = useState<ServicePaymentType>('REGULAR');
  const [surchargeOptionId, setSurchargeOptionId] = useState('');
  const [childTime, setChildTime] = useState<ChildTimeState>(EMPTY_CHILD_TIME);
  const [showIncompatible, setShowIncompatible] = useState(false);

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

  const sortedSlotIds = [...slotIds].sort();
  const options = useQuery({
    queryKey: ['enrollment-options', effectiveBranch, coachId, groupId, sortedSlotIds],
    queryFn: () =>
      enrollmentsApi.options({
        branchId: effectiveBranch,
        coachId: coachId === ALL_COACHES ? undefined : coachId,
        groupId: groupId && groupId !== NO_GROUP ? groupId : undefined,
        slotIds: groupId && groupId !== NO_GROUP ? sortedSlotIds : undefined,
      }),
    enabled: Boolean(effectiveBranch),
    placeholderData: keepPreviousData,
  });
  const group = options.data?.groups.find((g) => g.id === groupId) ?? null;
  // Тариф выбирается после дней; несовместимый с текущими днями тариф не сохраняется.
  const tariff = (() => {
    const found = options.data?.tariffs.find((t) => t.id === tariffId) ?? null;
    return found && found.compatible ? found : null;
  })();
  const tariffsReady =
    groupId === NO_GROUP || (Boolean(group) && slotIds.length > 0 && !options.isPlaceholderData);
  const compatibleTariffs = (options.data?.tariffs ?? []).filter((t) => t.compatible);
  const incompatibleTariffs = (options.data?.tariffs ?? []).filter((t) => !t.compatible);
  const surchargeOptions = options.data?.surchargeOptions ?? [];
  const isGroupTariff = tariff?.category === 'GROUP';
  const effectivePaymentType: ServicePaymentType = isGroupTariff ? paymentType : 'REGULAR';
  const legacyVoucher = tariff !== null && VOUCHER_CATEGORIES.includes(tariff.category);
  const voucher = effectivePaymentType !== 'REGULAR' || legacyVoucher;
  const needsSurcharge = effectivePaymentType === 'VOUCHER_WITH_SURCHARGE';
  const effectiveCoach = coachId === ALL_COACHES ? (group?.coach.id ?? '') : coachId;
  const selectedSlots = (group?.slots ?? []).filter((x) => slotIds.includes(x.id));
  const childTimes =
    groupId === NO_GROUP
      ? []
      : resolveChildTimes(selectedSlots, tariff?.lessonDurationMinutes ?? null, childTime);

  const ready =
    Boolean(selectedChild && effectiveBranch && tariff && startDate) &&
    (!needsSurcharge || Boolean(surchargeOptionId)) &&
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
          tariffId: tariff?.id ?? tariffId,
          slotIds: groupId === NO_GROUP ? [] : slotIds,
          ...(childTimes.length ? { childTimes } : {}),
          startDate,
          durationMonths,
          discount,
          ...(isGroupTariff ? { paymentType: effectivePaymentType } : {}),
          ...(needsSurcharge ? { surchargeOptionId } : {}),
        }
      : null;

  const quote = useQuery({
    queryKey: ['enrollment-quote', request],
    queryFn: () => enrollmentsApi.quote(request as QuoteRequest),
    enabled: request !== null,
    retry: false,
    placeholderData: keepPreviousData,
  });

  const [created, setCreated] = useState<{
    serviceId: string;
    childId: string;
    offer: boolean;
  } | null>(null);
  // Замечания 30.11 (1.5): зачёт оплаты пробного показывается отдельной строкой до оформления.
  const trialCandidate = useQuery({
    queryKey: ['finance', 'trial-candidate', selectedChild?.id],
    queryFn: () => financeApi.trialCandidate(selectedChild!.id),
    enabled:
      !!selectedChild &&
      (can(PERMISSIONS.SERVICES_ENROLL) || can(PERMISSIONS.FINANCE_PAYMENTS_CREATE)),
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
      const finance = can(PERMISSIONS.FINANCE_READ);
      if (finance) {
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
      // Замечания 30.11 (1.1, 1.5): итог оформления — «К оплате» и зачёт оплаты пробного.
      if (finance) setCreated({ serviceId: service.id, childId: service.childId, offer });
      else void navigate(`/children/${service.childId}?tab=services`);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });

  const resetFrom = (level: 'branch' | 'coach' | 'group') => {
    if (level === 'branch') setCoachId(ALL_COACHES);
    if (level !== 'group') setGroupId('');
    setSlotIds([]); // ТЗ 2.1.7: при смене группы выбранные дни сбрасываются
    setTariffId(''); // тариф подбирается заново по дням
    setChildTime(EMPTY_CHILD_TIME);
  };
  const changeSlots = (next: string[]) => {
    setSlotIds(next);
    setTariffId(''); // Замечания 1.3: смена дней сбрасывает тариф
    setChildTime(EMPTY_CHILD_TIME);
  };
  const chooseTariff = (id: string) => {
    setTariffId(id);
    setChildTime(EMPTY_CHILD_TIME);
    setSurchargeOptionId('');
    setPaymentType('REGULAR');
  };

  const canSubmit =
    request !== null &&
    quote.isSuccess &&
    !quote.isFetching &&
    (!voucher || voucherNumber.trim()) &&
    !create.isPending;
  const voucherMissing = voucher && !voucherNumber.trim();
  const showVoucherError = voucherMissing && voucherTouched;
  const surchargeMissing = needsSurcharge && !surchargeOptionId;
  const missingLabels = [
    voucherMissing ? cf.submitMissingVoucher : null,
    surchargeMissing ? cf.submitMissingSurcharge : null,
  ].filter((v): v is string => v !== null);
  const blockedReason =
    !canSubmit && !create.isPending && request !== null && missingLabels.length > 0
      ? `${cf.submitBlockedTitle} ${missingLabels.join(', ')}`
      : null;
  const quoteError = quote.isError ? toApiError(quote.error).message : null;

  if (created)
    return (
      <div className="space-y-5">
        <PageHeader title={cf.createdTitle} description={cf.createdHint} />
        <div className="grid max-w-2xl gap-4" data-testid="enrollment-created">
          <EnrollmentPayableSummary serviceId={created.serviceId} />
          <TrialOffsetBlock childId={created.childId} serviceId={created.serviceId} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void navigate(`/children/${created.childId}?tab=services`)}>
              {cf.openChild}
            </Button>
            {created.offer ? (
              <Button
                variant="outline"
                onClick={() => void navigate(`/children/${created.childId}?tab=finance&offset=1`)}
              >
                {cf.openOffset}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    );

  const trial = trialCandidate.data;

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

          <Step n={2} title={cf.stepBranchCoachGroup}>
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

          <Step
            n={3}
            title={m.form.days}
            hint={groupId === NO_GROUP ? m.form.daysNoGroup : m.form.daysHint(null)}
          >
            {group && groupId !== NO_GROUP ? (
              <div className="space-y-2">
                <SlotPicker
                  label={m.form.days}
                  slots={group.slots}
                  value={slotIds}
                  onChange={changeSlots}
                  required={null}
                  durationMinutes={null}
                />
                <p className="text-xs text-muted-foreground" aria-live="polite">
                  {cf.daysCount(slotIds.length)}
                </p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {groupId === NO_GROUP ? m.form.daysNoGroup : m.form.selectGroup}
              </p>
            )}
          </Step>

          <Step
            n={4}
            title={m.form.tariff}
            hint={tariffsReady ? cf.tariffsOnlyCompatible : undefined}
          >
            {!tariffsReady ? (
              <p className="text-sm text-muted-foreground">
                {options.isPlaceholderData && slotIds.length > 0
                  ? m.common.loading
                  : cf.selectDaysFirst}
              </p>
            ) : options.isError ? (
              <p
                className="flex flex-wrap items-center gap-2 text-sm text-destructive"
                role="alert"
              >
                {cf.tariffsLoadError}
                <Button variant="outline" size="sm" onClick={() => void options.refetch()}>
                  {cf.retry}
                </Button>
              </p>
            ) : options.data && options.data.tariffs.length === 0 ? (
              <p className="text-sm text-muted-foreground">{m.form.noTariffs}</p>
            ) : (
              <div className="space-y-3">
                {compatibleTariffs.length === 0 && options.data ? (
                  <p className="text-sm text-muted-foreground" data-testid="no-compatible-tariffs">
                    {cf.noCompatibleTariffs}
                  </p>
                ) : null}
                <div
                  className="grid gap-2 sm:grid-cols-2"
                  role="radiogroup"
                  aria-label={m.form.tariff}
                >
                  {compatibleTariffs.map((t) => (
                    <TariffOption
                      key={t.id}
                      tariff={t}
                      selected={t.id === tariffId}
                      onSelect={() => chooseTariff(t.id)}
                    />
                  ))}
                  {showIncompatible
                    ? incompatibleTariffs.map((t) => (
                        <TariffOption key={t.id} tariff={t} selected={false} onSelect={() => {}} />
                      ))
                    : null}
                </div>
                {incompatibleTariffs.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span data-testid="incompatible-count">
                      {cf.tariffsHiddenCount(incompatibleTariffs.length)}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-expanded={showIncompatible}
                      onClick={() => setShowIncompatible((v) => !v)}
                    >
                      {showIncompatible ? cf.tariffsHideIncompatible : cf.tariffsShowIncompatible}
                    </Button>
                  </div>
                ) : null}
                {isGroupTariff ? (
                  <fieldset className="space-y-2" data-testid="payment-type">
                    <legend className="text-sm font-medium">{cf.paymentType}</legend>
                    <div
                      className="flex flex-wrap gap-2"
                      role="radiogroup"
                      aria-label={cf.paymentType}
                    >
                      {(['REGULAR', 'VOUCHER', 'VOUCHER_WITH_SURCHARGE'] as const).map((type) => (
                        <button
                          key={type}
                          type="button"
                          role="radio"
                          aria-checked={paymentType === type}
                          onClick={() => {
                            setPaymentType(type);
                            setVoucherTouched(false);
                            setSurchargeOptionId('');
                          }}
                          className={cn(
                            'h-10 rounded-full border px-4 text-sm font-medium whitespace-nowrap transition-colors',
                            paymentType === type
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-border bg-card hover:border-primary/50',
                          )}
                        >
                          {cf.paymentTypes[type]}
                        </button>
                      ))}
                    </div>
                    <p className="text-xs text-muted-foreground">{cf.paymentTypeHint}</p>
                    {needsSurcharge ? (
                      <div className="space-y-1.5">
                        <Label htmlFor="surcharge-option">{cf.surchargeOption}</Label>
                        <Select value={surchargeOptionId} onValueChange={setSurchargeOptionId}>
                          <SelectTrigger
                            id="surcharge-option"
                            className="w-full sm:w-80"
                            aria-label={cf.surchargeOption}
                          >
                            <SelectValue placeholder={cf.surchargePlaceholder} />
                          </SelectTrigger>
                          <SelectContent>
                            {surchargeOptions.map((o) => (
                              <SelectItem key={o.id} value={o.id}>
                                {o.name} · {formatMoney(o.amount)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground">
                          {surchargeOptions.length > 0 ? (
                            cf.surchargeFromDictionary
                          ) : can(PERMISSIONS.TARIFFS_MANAGE) ? (
                            <>
                              {cf.surchargeEmptyBefore}{' '}
                              <Link to="/enrollments/tariffs" className="text-primary underline">
                                «{cf.surchargeEmptyLink}»
                              </Link>
                            </>
                          ) : (
                            cf.surchargeEmptyNoAccess
                          )}
                        </p>
                      </div>
                    ) : null}
                    {voucher ? (
                      <div className="space-y-1.5">
                        <Label htmlFor="voucher-number">
                          {cf.voucherNumber}
                          <span className="text-destructive" aria-hidden>
                            {' '}
                            *
                          </span>
                        </Label>
                        <Input
                          id="voucher-number"
                          maxLength={64}
                          required
                          aria-required="true"
                          aria-invalid={showVoucherError}
                          aria-describedby={showVoucherError ? 'voucher-number-error' : undefined}
                          value={voucherNumber}
                          onChange={(e) => setVoucherNumber(e.target.value)}
                          onBlur={() => setVoucherTouched(true)}
                        />
                        {showVoucherError ? (
                          <p id="voucher-number-error" className="text-xs text-destructive">
                            {cf.voucherNumberRequired}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </fieldset>
                ) : null}
                {!isGroupTariff && voucher ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="voucher-number">
                      {cf.voucherNumber}
                      <span className="text-destructive" aria-hidden>
                        {' '}
                        *
                      </span>
                    </Label>
                    <Input
                      id="voucher-number"
                      maxLength={64}
                      required
                      aria-required="true"
                      aria-invalid={showVoucherError}
                      aria-describedby={showVoucherError ? 'voucher-number-error' : undefined}
                      value={voucherNumber}
                      onChange={(e) => setVoucherNumber(e.target.value)}
                      onBlur={() => setVoucherTouched(true)}
                    />
                    {showVoucherError ? (
                      <p id="voucher-number-error" className="text-xs text-destructive">
                        {cf.voucherNumberRequired}
                      </p>
                    ) : null}
                  </div>
                ) : null}
                {tariff && groupId !== NO_GROUP ? (
                  <ChildTimePicker
                    slots={selectedSlots}
                    tariffDuration={tariff.lessonDurationMinutes}
                    value={childTime}
                    onChange={setChildTime}
                  />
                ) : null}
              </div>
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
                  <Label>{cf.durationCalendar}</Label>
                  <Select
                    value={String(durationMonths)}
                    onValueChange={(v) => setDurationMonths(Number(v))}
                  >
                    <SelectTrigger className="w-full" aria-label={cf.durationCalendar}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Array.from({ length: MAX_DURATION_MONTHS }, (_, i) => i + 1).map((n) => (
                        <SelectItem key={n} value={String(n)}>
                          {m.common.calendarMonths(n)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground" data-testid="end-of-period">
                    {cf.endOfPeriod}:{' '}
                    {request && quote.data ? (
                      <span className="font-medium text-foreground">
                        {formatDate(quote.data.plannedEndDate, { timeZone: 'UTC' })}
                      </span>
                    ) : (
                      cf.endOfPeriodHint
                    )}
                  </p>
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
          {trial ? (
            <div
              className="rounded-xl border border-border bg-card px-4 py-3 text-sm"
              data-testid="trial-offset-preview"
            >
              <p className="font-medium">{cf.trialPreview(formatMoney(trial.amount))}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {trial.late
                  ? cf.trialPreviewLate
                  : cf.trialPreviewHint(formatDate(trial.windowEnd))}
              </p>
            </div>
          ) : null}
          <Button
            className="h-12 w-full text-base"
            disabled={!canSubmit}
            aria-describedby={blockedReason ? 'submit-blocked' : undefined}
            onClick={() => create.mutate()}
            data-testid="enrollment-submit"
          >
            {create.isPending ? m.form.submitting : m.form.submit}
          </Button>
          {blockedReason ? (
            <p id="submit-blocked" role="status" className="text-xs text-destructive">
              {blockedReason}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">{m.quote.serverNote}</p>
        </aside>
      </div>
    </div>
  );
}
