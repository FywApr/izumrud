import { MonthField } from '@/components/common/MonthField';
import { DateField } from '@/components/common/DateField';
import {
  COACH_CATEGORY_PRICED_CATEGORIES,
  PERMISSIONS,
  PRICE_SCOPE_LABELS,
  PRICE_SCOPES,
  TARIFF_CATEGORIES,
  TARIFF_CATEGORY_LABELS,
  TRAINING_LEVEL_LABELS,
  TRAINING_LEVELS,
  VOUCHER_CATEGORIES,
  type PriceScope,
  type TariffCategory,
  type TariffDetail,
  type TrainingLevel,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { todayAlmaty } from '@/components/enrollments/schedule';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import { accessBranchesApi } from '@/shared/api/children-api';
import { catalogApi, tariffsApi, type PriceVersionInput } from '@/shared/api/enrollments-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { isValidFutureMonthStart, nextMonthStart } from './price-date';

const NONE = '__none__';
const MONEY = /^\d{1,12}(\.\d{1,2})?$/;

function Field({
  label,
  htmlFor,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`space-y-1.5 ${className ?? ''}`}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

function numberOrNull(value: string): number | null {
  const n = Number(value);
  return value.trim() === '' || !Number.isInteger(n) ? null : n;
}

/** Область: сеть / город / филиалы (ТЗ 2.2.1). Города — из карточек филиалов. */
function ScopeFields({
  scope,
  city,
  branchIds,
  onChange,
  label,
}: {
  scope: PriceScope;
  city: string;
  branchIds: string[];
  onChange: (patch: { scope?: PriceScope; city?: string; branchIds?: string[] }) => void;
  label: string;
}) {
  const m = useMessages().en.tariffForm;
  const cities = useQuery({ queryKey: ['tariff-cities'], queryFn: tariffsApi.cities });
  const branches = useQuery({
    queryKey: ['access-branches', PERMISSIONS.TARIFFS_READ],
    queryFn: () => accessBranchesApi.list(PERMISSIONS.TARIFFS_READ),
  });
  return (
    <div className="space-y-3">
      <Field label={label}>
        <Select value={scope} onValueChange={(v) => onChange({ scope: v as PriceScope })}>
          <SelectTrigger className="w-full" aria-label={label}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PRICE_SCOPES.map((s) => (
              <SelectItem
                key={s}
                value={s}
                disabled={s === 'CITY' && (cities.data?.length ?? 0) === 0}
              >
                {PRICE_SCOPE_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {scope === 'CITY' ? (
        <Field label={m.city}>
          <Select value={city} onValueChange={(v) => onChange({ city: v })}>
            <SelectTrigger className="w-full" aria-label={m.city}>
              <SelectValue placeholder={m.noCities} />
            </SelectTrigger>
            <SelectContent>
              {(cities.data ?? []).map((c) => (
                <SelectItem key={c} value={c}>
                  {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      ) : null}
      {scope === 'BRANCHES' ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{m.branches}</legend>
          {(branches.data ?? []).map((b) => (
            <label key={b.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={branchIds.includes(b.id)}
                onCheckedChange={(checked) =>
                  onChange({
                    branchIds: checked
                      ? [...branchIds, b.id]
                      : branchIds.filter((id) => id !== b.id),
                  })
                }
              />
              {b.name}
            </label>
          ))}
        </fieldset>
      ) : null}
    </div>
  );
}

/** Создание и изменение тарифа (ТЗ 2.2.1). Цена задаётся только при создании; далее — версиями. */
export function TariffFormDialog({
  open,
  onOpenChange,
  tariff,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tariff?: TariffDetail;
}) {
  const m = useMessages().en;
  const f = m.tariffForm;
  const queryClient = useQueryClient();
  const directions = useQuery({ queryKey: ['directions'], queryFn: () => catalogApi.directions() });
  const [name, setName] = useState(tariff?.name ?? '');
  const [category, setCategory] = useState<TariffCategory>(tariff?.category ?? 'GROUP');
  const [directionId, setDirectionId] = useState(tariff?.direction?.id ?? NONE);
  const [level, setLevel] = useState<string>(tariff?.level ?? NONE);
  const [perWeek, setPerWeek] = useState(tariff?.lessonsPerWeek?.toString() ?? '');
  const [perMonth, setPerMonth] = useState(tariff?.lessonsPerMonth?.toString() ?? '');
  const [duration, setDuration] = useState(tariff?.lessonDurationMinutes?.toString() ?? '60');
  const [territory, setTerritory] = useState<{
    scope: PriceScope;
    city: string;
    branchIds: string[];
  }>({
    scope: tariff?.territory ?? 'NETWORK',
    city: tariff?.territoryCity ?? '',
    branchIds: tariff?.territoryBranches.map((b) => b.id) ?? [],
  });
  const [amount, setAmount] = useState('');
  const [surcharge, setSurcharge] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(todayAlmaty());
  // ТЗ 2.2.3: цена индивидуального/дополнительного занятия — по категории тренера.
  const [byCategory, setByCategory] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  const categoryAllowed = COACH_CATEGORY_PRICED_CATEGORIES.includes(category);
  const priceByCategory = !tariff && categoryAllowed && byCategory;
  const categories = useQuery({
    queryKey: ['coach-categories'],
    queryFn: () => tariffsApi.coachCategories(),
    enabled: priceByCategory,
  });

  const fields = {
    directionId: directionId === NONE ? null : directionId,
    level: level === NONE ? null : (level as TrainingLevel),
    lessonsPerWeek: numberOrNull(perWeek),
    lessonsPerMonth: numberOrNull(perMonth),
    lessonDurationMinutes: numberOrNull(duration),
    territory: territory.scope,
    ...(territory.scope === 'CITY' ? { territoryCity: territory.city } : {}),
    ...(territory.scope === 'BRANCHES' ? { territoryBranchIds: territory.branchIds } : {}),
  };
  const mutation = useMutation({
    mutationFn: () =>
      tariff
        ? tariffsApi.update(tariff.id, { name: name.trim(), ...fields })
        : tariffsApi.create({
            name: name.trim(),
            category,
            ...fields,
            ...(priceByCategory ? { priceByCoachCategory: true } : {}),
            price: {
              amount,
              ...(category === 'VOUCHER_WITH_SURCHARGE' ? { surchargeAmount: surcharge } : {}),
              effectiveFrom,
              scope: 'NETWORK',
              ...(priceByCategory ? { coachCategoryId: categoryId } : {}),
            },
          }),
    onSuccess: (saved) => {
      queryClient.setQueryData(['tariffs', saved.id], saved);
      void queryClient.invalidateQueries({ queryKey: ['tariffs'] });
      toast.success(tariff ? m.tariffs.updated : m.tariffs.created);
      onOpenChange(false);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  const priceValid =
    tariff !== undefined ||
    (MONEY.test(amount) && (category !== 'VOUCHER_WITH_SURCHARGE' || MONEY.test(surcharge)));
  const valid = name.trim() && priceValid && (!priceByCategory || categoryId);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{tariff ? f.editTitle : f.createTitle}</DialogTitle>
          <DialogDescription>{m.tariffs.historyText}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={f.name} htmlFor="tariff-name" className="sm:col-span-2">
            <Input
              id="tariff-name"
              maxLength={200}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label={f.category}>
            <Select
              value={category}
              disabled={Boolean(tariff)}
              onValueChange={(v) => setCategory(v as TariffCategory)}
            >
              <SelectTrigger className="w-full" aria-label={f.category}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {/* Ваучер — тип оплаты, а не категория: новые тарифы в ваучерных категориях не создаются. */}
                {TARIFF_CATEGORIES.filter(
                  (c) => Boolean(tariff) || !VOUCHER_CATEGORIES.includes(c),
                ).map((c) => (
                  <SelectItem key={c} value={c}>
                    {TARIFF_CATEGORY_LABELS[c]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={f.direction}>
            <Select value={directionId} onValueChange={setDirectionId}>
              <SelectTrigger className="w-full" aria-label={f.direction}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{m.common.any}</SelectItem>
                {(directions.data ?? []).map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {d.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={f.level}>
            <Select value={level} onValueChange={setLevel}>
              <SelectTrigger className="w-full" aria-label={f.level}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{m.common.any}</SelectItem>
                {TRAINING_LEVELS.map((l) => (
                  <SelectItem key={l} value={l}>
                    {TRAINING_LEVEL_LABELS[l]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={f.perWeek} htmlFor="tariff-week">
            <Input
              id="tariff-week"
              inputMode="numeric"
              value={perWeek}
              onChange={(e) => setPerWeek(e.target.value)}
            />
          </Field>
          <Field label={f.perMonth} htmlFor="tariff-month">
            <Input
              id="tariff-month"
              inputMode="numeric"
              value={perMonth}
              onChange={(e) => setPerMonth(e.target.value)}
            />
          </Field>
          <Field label={f.duration} htmlFor="tariff-duration">
            <Input
              id="tariff-duration"
              inputMode="numeric"
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
            />
          </Field>
          {tariff?.validityDays ? (
            <div className="space-y-1.5" data-testid="legacy-validity">
              <Label>{m.cf.validityLegacy}</Label>
              <p className="flex h-9 items-center text-sm text-muted-foreground">
                {m.common.days(tariff.validityDays)}
              </p>
            </div>
          ) : null}
          <div className="sm:col-span-2">
            <ScopeFields
              label={f.territory}
              scope={territory.scope}
              city={territory.city}
              branchIds={territory.branchIds}
              onChange={(patch) => setTerritory((t) => ({ ...t, ...patch }))}
            />
          </div>
          {!tariff ? (
            <>
              <Field label={f.price} htmlFor="tariff-price">
                <Input
                  id="tariff-price"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(',', '.'))}
                />
              </Field>
              <Field label={f.effectiveFrom} htmlFor="tariff-from">
                <DateField
                  clearable
                  id="tariff-from"
                  value={effectiveFrom}
                  onChange={setEffectiveFrom}
                />
              </Field>
              {category === 'VOUCHER_WITH_SURCHARGE' ? (
                <Field label={f.surcharge} htmlFor="tariff-surcharge">
                  <Input
                    id="tariff-surcharge"
                    inputMode="decimal"
                    value={surcharge}
                    onChange={(e) => setSurcharge(e.target.value.replace(',', '.'))}
                  />
                </Field>
              ) : null}
              {categoryAllowed ? (
                <div className="space-y-2 sm:col-span-2">
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={byCategory}
                      onCheckedChange={(c) => setByCategory(c === true)}
                    />
                    {m.v2.priceByCategory}
                  </label>
                  <p className="text-xs text-muted-foreground">{m.v2.priceByCategoryHint}</p>
                  {byCategory ? (
                    <CategorySelect
                      value={categoryId}
                      onChange={setCategoryId}
                      items={categories.data ?? []}
                    />
                  ) : null}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button disabled={!valid || mutation.isPending} onClick={() => mutation.mutate()}>
            {m.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CategorySelect({
  value,
  onChange,
  items,
}: {
  value: string;
  onChange: (v: string) => void;
  items: { id: string; name: string }[];
}) {
  const m = useMessages().en;
  return (
    <div className="space-y-1.5">
      <Label>{m.v2.coachCategory}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="w-full" aria-label={m.v2.coachCategory}>
          <SelectValue placeholder="—" />
        </SelectTrigger>
        <SelectContent>
          {items.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {c.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Новая версия цены (ТЗ 2.2.1): с даты начала, для сети / города / филиалов. */
export function PriceVersionDialog({
  open,
  onOpenChange,
  tariff,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tariff: TariffDetail;
}) {
  const m = useMessages().en;
  const f = m.tariffForm;
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState('');
  const [surcharge, setSurcharge] = useState('');
  // Замечания 30.11.2026, 1.2: только 1-е число месяца; по умолчанию — 1-е число следующего месяца.
  const [effectiveFrom, setEffectiveFrom] = useState(nextMonthStart(todayAlmaty()));
  const [scope, setScope] = useState<{ scope: PriceScope; city: string; branchIds: string[] }>({
    scope: 'NETWORK',
    city: '',
    branchIds: [],
  });
  const [comment, setComment] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const categories = useQuery({
    queryKey: ['coach-categories'],
    queryFn: () => tariffsApi.coachCategories(),
    enabled: tariff.priceByCoachCategory,
  });
  const voucher = tariff.category === 'VOUCHER_WITH_SURCHARGE';
  const body: PriceVersionInput = {
    ...(tariff.priceByCoachCategory ? { coachCategoryId: categoryId } : {}),
    amount,
    ...(voucher ? { surchargeAmount: surcharge } : {}),
    effectiveFrom,
    scope: scope.scope,
    ...(scope.scope === 'CITY' ? { city: scope.city } : {}),
    ...(scope.scope === 'BRANCHES' ? { branchIds: scope.branchIds } : {}),
    ...(comment.trim() ? { comment: comment.trim() } : {}),
  };
  const mutation = useMutation({
    mutationFn: () => tariffsApi.addPriceVersion(tariff.id, body),
    onSuccess: (saved) => {
      queryClient.setQueryData(['tariffs', saved.id], saved);
      void queryClient.invalidateQueries({ queryKey: ['tariffs'] });
      toast.success(m.tariffs.versionAdded);
      onOpenChange(false);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  const valid =
    MONEY.test(amount) &&
    (!voucher || MONEY.test(surcharge)) &&
    isValidFutureMonthStart(effectiveFrom, todayAlmaty()) &&
    (!tariff.priceByCoachCategory || categoryId);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {m.tariffs.addVersion}: {tariff.name}
          </DialogTitle>
          <DialogDescription>{m.quote.priceFixed}</DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <Field label={f.price} htmlFor="version-amount">
            <Input
              id="version-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(',', '.'))}
            />
          </Field>
          <Field label={m.cf.priceMonth} htmlFor="version-from">
            <MonthField
              id="version-from"
              label={m.cf.priceMonth}
              min={nextMonthStart(todayAlmaty()).slice(0, 7)}
              value={effectiveFrom.slice(0, 7)}
              invalid={!isValidFutureMonthStart(effectiveFrom, todayAlmaty())}
              onChange={(v) => setEffectiveFrom(v ? `${v}-01` : '')}
            />
            <p
              id="version-from-hint"
              className={
                isValidFutureMonthStart(effectiveFrom, todayAlmaty())
                  ? 'text-xs text-muted-foreground'
                  : 'text-xs text-destructive'
              }
              data-testid="version-from-hint"
            >
              {isValidFutureMonthStart(effectiveFrom, todayAlmaty())
                ? `${f.effectiveFrom}: ${formatDate(effectiveFrom, { timeZone: 'UTC' })}. ${m.cf.priceFirstOfMonth}`
                : m.cf.priceFirstOfMonthError}
            </p>
          </Field>
          {voucher ? (
            <Field label={f.surcharge} htmlFor="version-surcharge">
              <Input
                id="version-surcharge"
                inputMode="decimal"
                value={surcharge}
                onChange={(e) => setSurcharge(e.target.value.replace(',', '.'))}
              />
            </Field>
          ) : null}
          {tariff.priceByCoachCategory ? (
            <div className="sm:col-span-2">
              <CategorySelect
                value={categoryId}
                onChange={setCategoryId}
                items={categories.data ?? []}
              />
            </div>
          ) : null}
          <div className="sm:col-span-2">
            <ScopeFields
              label={f.scope}
              scope={scope.scope}
              city={scope.city}
              branchIds={scope.branchIds}
              onChange={(patch) => setScope((s) => ({ ...s, ...patch }))}
            />
          </div>
          {/* Изменение цены задним числом — отдельный поток раздела «Массовый перерасчёт»
              (модуль «Финансы», право tariffs.price.retroactive); здесь не реализуется. */}
          <p
            className="rounded-lg bg-muted/60 p-2 text-xs text-muted-foreground sm:col-span-2"
            data-testid="retroactive-note"
          >
            <span className="font-medium">{m.cf.priceRetroTitle}.</span> {m.cf.priceRetroText}
          </p>
          <Field label={f.versionComment} htmlFor="version-comment" className="sm:col-span-2">
            <Textarea
              id="version-comment"
              rows={2}
              maxLength={500}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button disabled={!valid || mutation.isPending} onClick={() => mutation.mutate()}>
            {m.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
