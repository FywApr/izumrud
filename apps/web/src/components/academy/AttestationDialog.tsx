import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { zodResolver } from '@hookform/resolvers/zod';
import { ATTESTATION_RESULTS } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { FormField } from '@/components/common/FormField';
import { SearchInput } from '@/components/common/SearchInput';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { academyApi } from '@/shared/api/academy-api';
import { employeesApi } from '@/shared/api/employees-api';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';
import { academyKeys } from './academy-utils';

const NONE = '__none__';

interface Values {
  employeeId: string;
  courseId: string;
  result: string;
  comment: string;
  attestedOn: string;
}

/** Запись ручной аттестации (только область «Сеть»): результат, комментарий, дата; запись неизменяема. */
export function AttestationDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const m = useMessages().acad;
  const t = m.attest;
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const today = todayInAlmaty();
  const schema = z.object({
    employeeId: z.string().min(1, t.employeeRequired),
    courseId: z.string(),
    result: z.enum(ATTESTATION_RESULTS, { message: t.resultRequired }),
    comment: z.string().trim().max(2000, t.commentTooLong),
    attestedOn: z
      .string()
      .min(1, t.dateRequired)
      .refine((v) => v <= today, t.dateFuture),
  });
  const form = useForm<Values>({
    resolver: zodResolver(schema) as never,
    defaultValues: { employeeId: '', courseId: NONE, result: '', comment: '', attestedOn: today },
  });
  const { errors } = form.formState;
  const employees = useQuery({
    queryKey: ['academy', 'attest-employees', search],
    queryFn: () => employeesApi.list({ search: search || undefined, pageSize: 30 }),
  });
  const courses = useQuery({
    queryKey: [...academyKeys.courses, 'options'],
    queryFn: () => academyApi.listCourses({ pageSize: 100 }),
    staleTime: 30_000,
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      academyApi.createAttestation({
        employeeId: v.employeeId,
        courseId: v.courseId === NONE ? null : v.courseId,
        result: v.result as 'PASSED' | 'FAILED',
        comment: v.comment.trim() ? v.comment.trim() : null,
        attestedOn: v.attestedOn,
      }),
    onSuccess: async () => {
      toast.success(t.saved);
      await qc.invalidateQueries({ queryKey: academyKeys.all });
      onOpenChange(false);
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => mutation.mutate(v))}
          data-testid="attest-form"
        >
          <DialogHeader>
            <DialogTitle>{t.dialogTitle}</DialogTitle>
            <DialogDescription>{t.dialogText}</DialogDescription>
          </DialogHeader>
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder={m.assign.employeesSearch}
            label={m.assign.employeesSearch}
          />
          <FormField label={t.employee} required error={errors.employeeId}>
            <Controller
              control={form.control}
              name="employeeId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger className="w-full" aria-label={t.employee}>
                    <SelectValue placeholder={t.employeePlaceholder} />
                  </SelectTrigger>
                  <SelectContent>
                    {(employees.data?.items ?? []).map((e) => (
                      <SelectItem key={e.id} value={e.id}>
                        {e.fullName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          {employees.isError ? (
            <p role="alert" className="text-xs text-destructive">
              {m.assign.employeesError}
            </p>
          ) : null}
          <FormField label={t.course}>
            <Controller
              control={form.control}
              name="courseId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger className="w-full" aria-label={t.course}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>{t.courseNone}</SelectItem>
                    {(courses.data?.items ?? []).map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label={t.result} required error={errors.result}>
            <Controller
              control={form.control}
              name="result"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger className="w-full" aria-label={t.result}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ATTESTATION_RESULTS.map((r) => (
                      <SelectItem key={r} value={r}>
                        {m.results[r]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label={t.date} required error={errors.attestedOn}>
            <ControlledDateField control={form.control} name="attestedOn" max={today} />
          </FormField>
          <FormField label={t.comment} error={errors.comment}>
            <Textarea rows={3} maxLength={2000} {...form.register('comment')} />
          </FormField>
          {mutation.error ? (
            <p role="alert" className="text-sm text-destructive">
              {actionErrorMessage(mutation.error, t.failed)}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {t.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? t.submitting : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
