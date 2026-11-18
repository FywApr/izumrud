import { zodResolver } from '@hookform/resolvers/zod';
import {
  PARENT_RELATION_TYPES,
  type ConflictCandidate,
  type ParentRelationType,
} from '@izumrud/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, UserRound } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { flushSync } from 'react-dom';
import { toast } from 'sonner';
import { DuplicateDialog } from '@/components/children-parents/DuplicateDialog';
import { UnsavedChangesGuard } from '@/components/children-parents/UnsavedChangesGuard';
import { PageHeader } from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import { SectionTitle } from '@/components/common/SectionTitle';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { accessBranchesApi, childrenApi, parentsApi } from '@/shared/api/children-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { ParentFields } from './ParentForm';
import { EMPTY_PARENT, parentFormSchema, type ParentFormValues } from './parent-form-schema';

/** Создание родителя (ParentCreateForm). С параметром ?linkChild= — сразу привязка к ребёнку. */
export function ParentCreatePage() {
  const m = useMessages();
  const p = m.cp.parents;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const linkChildId = params.get('linkChild');
  const schema = useMemo(() => parentFormSchema(m), [m]);
  const form = useForm<ParentFormValues>({
    resolver: zodResolver(schema),
    defaultValues: EMPTY_PARENT,
    mode: 'onChange',
  });
  const { register, handleSubmit, formState, control } = form;
  const phoneValue = useWatch({ control, name: 'phone' });
  const [selectedBranchId, setBranchId] = useState('');
  const [relationType, setRelationType] = useState<ParentRelationType>('MOTHER');
  const [duplicates, setDuplicates] = useState<ConflictCandidate[] | null>(null);
  const [saved, setSaved] = useState(false);

  const branches = useQuery({
    queryKey: ['access-branches', 'parents.create'],
    queryFn: () => accessBranchesApi.list('parents.create'),
  });
  const linkedChild = useQuery({
    queryKey: ['children', linkChildId],
    queryFn: () => childrenApi.get(linkChildId ?? ''),
    enabled: !!linkChildId,
  });
  // Для привязки к ребёнку родитель регистрируется в филиале ребёнка.
  const preferredBranch =
    linkedChild.data?.branches[0]?.id ??
    (branches.data?.length === 1 ? branches.data[0]?.id : undefined);
  const branchId = linkChildId
    ? (preferredBranch ?? '')
    : selectedBranchId || preferredBranch || '';

  async function submit(values: ParentFormValues, confirmDuplicate = false) {
    try {
      const parent = await parentsApi.create({
        branchId,
        confirmDuplicate: confirmDuplicate || undefined,
        lastName: values.lastName,
        firstName: values.firstName,
        middleName: values.middleName || undefined,
        phone: values.phone,
        whatsappPhone: values.whatsappPhone || undefined,
        email: values.email || undefined,
        notes: values.notes || undefined,
      });
      if (linkChildId) {
        await childrenApi.linkParent(linkChildId, parent.id, { relationshipType: relationType });
        void queryClient.invalidateQueries({ queryKey: ['children', linkChildId] });
      }
      // Сразу применяем флаг, иначе защита от потери изменений заблокирует переход в карточку.
      flushSync(() => setSaved(true));
      void queryClient.invalidateQueries({ queryKey: ['parents'] });
      toast.success(p.created);
      navigate(linkChildId ? `/children/${linkChildId}?tab=parents` : `/parents/${parent.id}`, {
        replace: true,
      });
    } catch (error) {
      const apiError = toApiError(error);
      if (apiError.code === 'POSSIBLE_DUPLICATE' && apiError.conflicts?.length) {
        setDuplicates(apiError.conflicts);
        return;
      }
      for (const issue of apiError.details ?? [])
        form.setError(issue.field as keyof ParentFormValues, {
          message: issue.messages.join('. '),
        });
      toast.error(apiError.message);
    }
  }

  return (
    <form
      onSubmit={handleSubmit((values) => submit(values))}
      noValidate
      className="mx-auto max-w-4xl space-y-5"
    >
      <UnsavedChangesGuard when={formState.isDirty && !saved} />
      <PageHeader
        title={p.createTitle}
        description={
          linkedChild.data ? `${m.cp.parents.linkChild}: ${linkedChild.data.fullName}` : undefined
        }
      />
      <Card className="surface">
        <CardHeader>
          <SectionTitle icon={UserRound}>{p.fields.sectionTitle}</SectionTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <ParentFields register={register} errors={formState.errors} phoneValue={phoneValue} />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>{p.fields.branch} *</Label>
              <Select value={branchId} onValueChange={setBranchId} disabled={!!linkChildId}>
                <SelectTrigger className="w-full" aria-label={p.fields.branch}>
                  <SelectValue placeholder="—" />
                </SelectTrigger>
                <SelectContent>
                  {(linkedChild.data?.branches ?? branches.data ?? []).map((branch) => (
                    <SelectItem key={branch.id} value={branch.id}>
                      {branch.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {linkChildId ? (
              <div className="space-y-1.5">
                <Label>{m.cp.create.relationType}</Label>
                <Select
                  value={relationType}
                  onValueChange={(v) => setRelationType(v as ParentRelationType)}
                >
                  <SelectTrigger className="w-full" aria-label={m.cp.create.relationType}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PARENT_RELATION_TYPES.map((type) => (
                      <SelectItem key={type} value={type}>
                        {m.cp.relation[type]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
          </div>
        </CardContent>
      </Card>
      <div className="flex justify-end gap-2">
        <Button asChild variant="outline">
          <Link to={linkChildId ? `/children/${linkChildId}?tab=parents` : '/parents'}>
            {m.cp.create.cancel}
          </Link>
        </Button>
        <Button
          type="submit"
          disabled={!formState.isValid || !branchId || formState.isSubmitting}
          data-testid="parent-submit"
        >
          {formState.isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {m.cp.create.submit}
        </Button>
      </div>
      <DuplicateDialog
        open={duplicates !== null}
        candidates={duplicates ?? []}
        hrefFor={(candidate) => `/parents/${candidate.id}`}
        pending={formState.isSubmitting}
        onCancel={() => setDuplicates(null)}
        onConfirm={() => {
          setDuplicates(null);
          void handleSubmit((values) => submit(values, true))();
        }}
      />
    </form>
  );
}
