import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { zodResolver } from '@hookform/resolvers/zod';
import type { RankItemView } from '@izumrud/shared';
import { useMutation } from '@tanstack/react-query';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { FormField } from '@/components/common/FormField';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { toApiError } from '@/shared/api/errors';
import type { RankDecisionInput } from '@/shared/api/ranks-api';
import { decisionSchema, toDecisionInput, type DecisionValues } from './rank-logic';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';

interface Props {
  item: RankItemView;
  onSubmit: (input: RankDecisionInput) => Promise<unknown>;
}

export function RankDecisionForm({ item, onSubmit }: Props) {
  const m = useMessages().ranks.decision;
  const form = useForm<DecisionValues>({
    resolver: zodResolver(decisionSchema(m)),
    defaultValues: {
      outcome: 'RANK_ASSIGNED',
      assignedRank: item.requestedRank ?? '',
      decidedOn: todayInAlmaty(),
      comment: '',
    },
  });
  const outcome = useWatch({ control: form.control, name: 'outcome' });
  const mutation = useMutation({ mutationFn: onSubmit });
  const errors = form.formState.errors;
  return (
    <form
      className="space-y-3 rounded-xl border bg-muted/30 p-3"
      aria-label={`${m.title}: ${item.childFullName}`}
      noValidate
      onSubmit={form.handleSubmit((v) => mutation.mutate(toDecisionInput(v)))}
    >
      <h4 className="text-sm font-semibold">{m.title}</h4>
      <p className="text-xs text-muted-foreground">{m.hint}</p>
      <Controller
        control={form.control}
        name="outcome"
        render={({ field }) => (
          <RadioGroup
            value={field.value}
            onValueChange={field.onChange}
            aria-label={m.outcome}
            className="flex flex-wrap gap-4"
          >
            <Label className="flex items-center gap-2 font-normal">
              <RadioGroupItem value="RANK_ASSIGNED" />
              {m.assigned}
            </Label>
            <Label className="flex items-center gap-2 font-normal">
              <RadioGroupItem value="REJECTED" />
              {m.rejected}
            </Label>
          </RadioGroup>
        )}
      />
      {outcome === 'RANK_ASSIGNED' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label={m.assignedRank} required error={errors.assignedRank?.message}>
            <Input maxLength={100} {...form.register('assignedRank')} />
          </FormField>
          <FormField label={m.decidedOn} required error={errors.decidedOn?.message}>
            <ControlledDateField control={form.control} name="decidedOn" />
          </FormField>
        </div>
      ) : (
        <FormField label={m.comment} required error={errors.comment?.message}>
          <Textarea rows={2} maxLength={1000} {...form.register('comment')} />
        </FormField>
      )}
      {mutation.isError ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {toApiError(mutation.error).message}
        </p>
      ) : null}
      <Button type="submit" size="sm" disabled={mutation.isPending}>
        {m.submit}
      </Button>
    </form>
  );
}
