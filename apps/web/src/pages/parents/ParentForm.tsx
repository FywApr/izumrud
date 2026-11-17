import { PERMISSIONS } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { FieldErrors, UseFormRegister } from 'react-hook-form';
import { Link } from 'react-router';
import { FormField } from '@/components/common/FormField';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { parentsApi } from '@/shared/api/children-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import type { ParentFormValues } from './parent-form-schema';

/**
 * Подсказка о совпадении телефона (снижение дублей). Объединение не выполняется автоматически:
 * один номер может принадлежать нескольким людям.
 */
function PhoneMatches({ phone, excludeId }: { phone: string; excludeId?: string }) {
  const m = useMessages().cp.parents;
  const { can } = useAuth();
  const digits = phone.replace(/\D/g, '');
  const matches = useQuery({
    queryKey: ['parents', 'phone-lookup', digits],
    queryFn: () => parentsApi.list({ page: 1, pageSize: 5, phone }),
    enabled: can(PERMISSIONS.PARENTS_CONTACTS_READ) && digits.length >= 10,
    staleTime: 10_000,
  });
  const items = (matches.data?.items ?? []).filter((item) => item.id !== excludeId);
  if (!items.length) return null;
  return (
    <div
      role="status"
      className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 sm:col-span-2"
      data-testid="phone-matches"
    >
      <p>{m.phoneMatches}</p>
      <ul className="mt-1 list-inside list-disc">
        {items.map((item) => (
          <li key={item.id}>
            <Link to={`/parents/${item.id}`} target="_blank" rel="noreferrer" className="underline">
              {item.fullName}
            </Link>
            {item.childrenCount ? ` · детей: ${item.childrenCount}` : ''}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface ParentFieldsProps {
  register: UseFormRegister<ParentFormValues>;
  errors: FieldErrors<ParentFormValues>;
  phoneValue: string;
  excludeId?: string;
  canEditContacts?: boolean;
}

/** Поля родителя (ParentCreateForm / ParentEditForm). */
export function ParentFields({
  register,
  errors,
  phoneValue,
  excludeId,
  canEditContacts = true,
}: ParentFieldsProps) {
  const f = useMessages().cp.parents.fields;
  const [lookupPhone, setLookupPhone] = useState('');
  const phone = register('phone');
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField label={f.lastName} error={errors.lastName} required>
        <Input autoComplete="off" {...register('lastName')} />
      </FormField>
      <FormField label={f.firstName} error={errors.firstName} required>
        <Input autoComplete="off" {...register('firstName')} />
      </FormField>
      <FormField label={f.middleName} error={errors.middleName}>
        <Input autoComplete="off" {...register('middleName')} />
      </FormField>
      {canEditContacts ? (
        <>
          <FormField label={f.phone} error={errors.phone} required>
            <Input
              type="tel"
              inputMode="tel"
              placeholder="+7 7XX XXX XX XX"
              {...phone}
              onBlur={(event) => {
                void phone.onBlur(event);
                setLookupPhone(phoneValue);
              }}
            />
          </FormField>
          <FormField label={f.whatsapp} error={errors.whatsappPhone}>
            <Input type="tel" inputMode="tel" {...register('whatsappPhone')} />
          </FormField>
          <FormField label={f.email} error={errors.email}>
            <Input type="email" {...register('email')} />
          </FormField>
          {lookupPhone ? <PhoneMatches phone={lookupPhone} excludeId={excludeId} /> : null}
        </>
      ) : null}
      <FormField label={f.notes} error={errors.notes} className="sm:col-span-2">
        <Textarea rows={3} {...register('notes')} />
      </FormField>
    </div>
  );
}
