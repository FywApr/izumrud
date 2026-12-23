import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { FieldError } from 'react-hook-form';
import { FormField } from '@/components/common/FormField';
import { SearchInput } from '@/components/common/SearchInput';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { checklistsApi } from '@/shared/api/checklists-api';
import { useMessages } from '@/shared/i18n';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';

/**
 * Выбор исполнителя назначения: поиск по ФИО (debounce) на сервере и список кандидатов
 * `GET /checklists/employee-candidates`. Возвращает `userId` учётной записи.
 */
export function EmployeeCandidatePicker({
  organizationId,
  value,
  onChange,
  error,
}: {
  organizationId: string;
  value: string;
  onChange: (userId: string) => void;
  error?: FieldError;
}) {
  const t = useMessages().cl.assignments;
  const [q, setQ] = useState('');
  const [selectedName, setSelectedName] = useState('');
  const query = useQuery({
    queryKey: ['checklists', 'employee-candidates', organizationId, q],
    queryFn: () => checklistsApi.employeeCandidates({ organizationId, q: q || undefined }),
    enabled: Boolean(organizationId),
    retry: false,
  });
  const items = query.data ?? [];
  const options =
    value && !items.some((c) => c.userId === value)
      ? [{ userId: value, name: selectedName, position: null }, ...items]
      : items;
  return (
    <FormField
      label={t.targetEmployee}
      required
      error={
        error ?? (query.error ? actionErrorMessage(query.error, t.listUnavailable) : undefined)
      }
    >
      <div className="space-y-2">
        <SearchInput value={q} onChange={setQ} label={t.employeeSearch} />
        <Select
          value={value}
          onValueChange={(v) => {
            setSelectedName(items.find((c) => c.userId === v)?.name ?? '');
            onChange(v);
          }}
          disabled={query.isLoading || Boolean(query.error)}
        >
          <SelectTrigger className="w-full" aria-label={t.targetEmployee}>
            <SelectValue placeholder={query.isLoading ? t.loading : t.choose} />
          </SelectTrigger>
          <SelectContent>
            {options.map((c) => (
              <SelectItem key={c.userId} value={c.userId}>
                {c.name}
                {c.position ? ` · ${c.position}` : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {query.data && items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.employeeNone}</p>
        ) : null}
      </div>
    </FormField>
  );
}
