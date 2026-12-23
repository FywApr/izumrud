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

interface DiscountFieldsProps {
  value: DiscountInput;
  onChange: (value: DiscountInput) => void;
  childId: string | null;
  category: TariffCategory | null;
}

/**
 * Скидка и обязательные поля по её виду (ТЗ 2.1.11). Ставки и ограничения проверяет сервер;
 * здесь — только подсказки, чтобы не отправлять заведомо неполные данные.
 */
export function DiscountFields({ value, onChange, childId, category }: DiscountFieldsProps) {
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
  const set = (patch: Partial<DiscountInput>) => onChange({ ...value, ...patch });

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label>{m.form.discount}</Label>
        <Select
          value={value.type}
          onValueChange={(type) => onChange({ type: type as DiscountType })}
        >
          <SelectTrigger className="w-full" aria-label={m.form.discount}>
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
            onChange={(e) => set({ percent: e.target.value.replace(',', '.') })}
          />
        </div>
      ) : null}
      {rule.requiresValidUntil ? (
        <div className="space-y-1.5">
          <Label htmlFor="discount-until">{m.discountFields.validUntil}</Label>
          <DateField
            clearable
            id="discount-until"
            value={value.validUntil ?? ''}
            onChange={(v) => set({ validUntil: v || undefined })}
          />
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
              <SelectTrigger className="w-full" aria-label={m.discountFields.relative}>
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
            onChange={(e) => set({ reason: e.target.value })}
          />
        </div>
      ) : null}
    </div>
  );
}
