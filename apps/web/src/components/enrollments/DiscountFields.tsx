import { DateField } from '@/components/common/DateField';
import {
  DISCOUNT_RULES,
  DISCOUNT_TYPE_LABELS,
  DISCOUNT_TYPES,
  PERMISSIONS,
  VOUCHER_CATEGORIES,
  type DiscountInput,
  type DiscountType,
  type TariffCategory,
} from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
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
import { discountMissing, type DiscountServerErrors } from './discount';
import { childrenApi, parentsApi } from '@/shared/api/children-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

/** Дети тех же родителей (для семейной скидки, ТЗ 2.1.11). */
function useRelatives(childId: string | null) {
  return useQuery({
    queryKey: ['children', childId, 'relatives'],
    enabled: Boolean(childId),
    queryFn: async () => {
      const links = await childrenApi.parents(childId as string);
      const result = new Map<string, string>();
      for (const link of links) {
        const parent = await parentsApi.get(link.parentId);
        for (const c of parent.children)
          if (c.childId !== childId) result.set(c.childId, c.fullName);
      }
      return [...result].map(([id, fullName]) => ({ id, fullName }));
    },
  });
}

function FieldError({ id, children }: { id: string; children: string }) {
  return (
    <p id={id} className="text-xs text-destructive">
      {children}
    </p>
  );
}

interface DiscountFieldsProps {
  value: DiscountInput;
  onChange: (value: DiscountInput) => void;
  childId: string | null;
  category: TariffCategory | null;
  /** Ошибки сервера по полям `discount.*` (400 VALIDATION_ERROR). */
  serverErrors?: DiscountServerErrors;
}

/**
 * Скидка и обязательные поля по её виду (ТЗ 2.1.11). Ставки и ограничения проверяет сервер;
 * здесь — только подсказки, чтобы не отправлять заведомо неполные данные.
 */
export function DiscountFields({
  value,
  onChange,
  childId,
  category,
  serverErrors = {},
}: DiscountFieldsProps) {
  const m = useMessages().en;
  const { can } = useAuth();
  const rule = DISCOUNT_RULES[value.type];
  const relatives = useRelatives(rule.requiresRelative ? childId : null);
  const voucher = category !== null && VOUCHER_CATEGORIES.includes(category);
  const types = DISCOUNT_TYPES.filter(
    (t) =>
      (!DISCOUNT_RULES[t].special || can(PERMISSIONS.SERVICES_DISCOUNT_SPECIAL)) &&
      (!voucher || t === 'NONE'),
  );
  const missing = discountMissing(value);
  const err = (f: ReturnType<typeof discountMissing>[number]) =>
    missing.includes(f) || Boolean(serverErrors[f]);
  const text = (f: ReturnType<typeof discountMissing>[number], fallback: string) =>
    missing.includes(f) ? fallback : (serverErrors[f] ?? fallback);
  const typeError = serverErrors.type ?? serverErrors.basisId;
  const set = (patch: Partial<DiscountInput>) => onChange({ ...value, ...patch });

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label>{m.form.discount}</Label>
        <Select
          value={value.type}
          onValueChange={(type) => onChange({ type: type as DiscountType })}
        >
          <SelectTrigger
            className="w-full"
            aria-label={m.form.discount}
            aria-invalid={typeError ? true : undefined}
            aria-describedby={typeError ? 'discount-type-error' : undefined}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {types.map((t) => (
              <SelectItem key={t} value={t}>
                {DISCOUNT_TYPE_LABELS[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {typeError ? <FieldError id="discount-type-error">{typeError}</FieldError> : null}
        {rule.fixedPercent ? (
          <p className="text-xs text-muted-foreground">
            {m.discountFields.fixed(rule.fixedPercent)}
            {rule.firstSaleOnly ? ` · ${m.discountFields.firstSaleOnly}` : ''}
            {rule.durationMonths
              ? ` · ${m.form.duration.toLowerCase()} ${rule.durationMonths.min}${rule.durationMonths.max !== rule.durationMonths.min ? `–${rule.durationMonths.max}` : ''} мес.`
              : ''}
          </p>
        ) : null}
        {rule.autoValidMonths ? (
          <p className="text-xs text-muted-foreground">{m.discountFields.autoValid}</p>
        ) : null}
      </div>
      {rule.requiresPercent ? (
        <div className="space-y-1.5">
          <Label htmlFor="discount-percent">{m.discountFields.percent}</Label>
          <Input
            id="discount-percent"
            inputMode="decimal"
            placeholder="10"
            value={value.percent ?? ''}
            aria-invalid={err('percent') || undefined}
            aria-describedby={err('percent') ? 'discount-percent-error' : undefined}
            onChange={(e) => set({ percent: e.target.value.replace(',', '.') })}
          />
          {err('percent') ? (
            <FieldError id="discount-percent-error">
              {text('percent', m.discountFields.errPercent)}
            </FieldError>
          ) : null}
        </div>
      ) : null}
      {rule.requiresValidUntil ? (
        <div className="space-y-1.5">
          <Label htmlFor="discount-until">{m.discountFields.validUntil}</Label>
          <DateField
            clearable
            id="discount-until"
            value={value.validUntil ?? ''}
            aria-invalid={err('validUntil') || undefined}
            aria-describedby={err('validUntil') ? 'discount-until-error' : undefined}
            onChange={(v) => set({ validUntil: v || undefined })}
          />
          {err('validUntil') ? (
            <FieldError id="discount-until-error">
              {text('validUntil', m.discountFields.errValidUntil)}
            </FieldError>
          ) : null}
        </div>
      ) : null}
      {rule.requiresRelative ? (
        <div className="space-y-1.5">
          <Label>{m.discountFields.relative}</Label>
          {relatives.data && relatives.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">{m.discountFields.relativeEmpty}</p>
          ) : (
            <Select
              value={value.relativeChildId ?? ''}
              onValueChange={(relativeChildId) => set({ relativeChildId })}
            >
              <SelectTrigger
                className="w-full"
                aria-label={m.discountFields.relative}
                aria-invalid={err('relativeChildId') || undefined}
                aria-describedby={err('relativeChildId') ? 'discount-relative-error' : undefined}
              >
                <SelectValue placeholder="—" />
              </SelectTrigger>
              <SelectContent>
                {(relatives.data ?? []).map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.fullName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {err('relativeChildId') && !(relatives.data && relatives.data.length === 0) ? (
            <FieldError id="discount-relative-error">
              {text('relativeChildId', m.discountFields.errRelative)}
            </FieldError>
          ) : null}
        </div>
      ) : null}
      {rule.requiresReason ? (
        <div className="space-y-1.5">
          <Label htmlFor="discount-reason">
            {m.discountFields.reason}
            {rule.special ? ` · ${m.discountFields.specialHint}` : ''}
          </Label>
          <Textarea
            id="discount-reason"
            rows={2}
            maxLength={500}
            value={value.reason ?? ''}
            aria-invalid={err('reason') || undefined}
            aria-describedby={err('reason') ? 'discount-reason-error' : undefined}
            onChange={(e) => set({ reason: e.target.value })}
          />
          {err('reason') ? (
            <FieldError id="discount-reason-error">
              {text('reason', m.discountFields.errReason)}
            </FieldError>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
