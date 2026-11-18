import { zodResolver } from '@hookform/resolvers/zod';
import {
  CONSENT_SOURCES,
  CONSENT_SOURCE_LABELS,
  CONSENT_TYPES,
  CONSENT_TYPE_LABELS,
  PARENT_RELATION_TYPES,
  PERMISSIONS,
  type ConsentAction,
  type ConsentSource,
  type ConsentType,
  type ParentConsents,
  type ParentDetail,
  type ParentRelationType,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2, Pencil, Plus, ShieldCheck, Users } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Link, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { ChildStatusBadge } from '@/components/children-parents/ChildStatusBadge';
import { ChildPicker, type PickedEntity } from '@/components/children-parents/EntityPicker';
import { HistoryList } from '@/components/children-parents/HistoryList';
import { IntegrationValue, NotConnectedPanel } from '@/components/children-parents/NotConnected';
import { EmptyState } from '@/components/common/EmptyState';
import { EntitySummary } from '@/components/common/EntitySummary';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { parentsApi } from '@/shared/api/children-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime, formatMoney } from '@/shared/lib/format';
import { ParentFields } from './ParentForm';
import { parentFormSchema, type ParentFormValues } from './parent-form-schema';

const TABS = ['general', 'children', 'consents', 'requests', 'payments', 'history'] as const;
type TabKey = (typeof TABS)[number];

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 py-2 sm:grid-cols-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm sm:col-span-2">{children}</dd>
    </div>
  );
}

/** ParentEditForm */
function ParentEditDialog({
  parent,
  open,
  onOpenChange,
}: {
  parent: ParentDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages();
  const queryClient = useQueryClient();
  const schema = useMemo(() => parentFormSchema(m), [m]);
  const canContacts = parent.abilities.readContacts;
  const form = useForm<ParentFormValues>({
    resolver: zodResolver(schema),
    mode: 'onChange',
    values: {
      lastName: parent.lastName,
      firstName: parent.firstName,
      middleName: parent.middleName ?? '',
      // Без права на контакты поля не редактируются; значение-заглушка проходит валидацию и не отправляется.
      phone: parent.contacts?.phone ?? '+70000000000',
      whatsappPhone: parent.contacts?.whatsappPhone ?? '',
      email: parent.contacts?.email ?? '',
      notes: parent.notes ?? '',
    },
  });
  const phoneValue = useWatch({ control: form.control, name: 'phone' });
  const mutation = useMutation({
    mutationFn: (values: ParentFormValues) => {
      const dirty = form.formState.dirtyFields;
      return parentsApi.update(parent.id, {
        ...(dirty.lastName ? { lastName: values.lastName } : {}),
        ...(dirty.firstName ? { firstName: values.firstName } : {}),
        ...(dirty.middleName ? { middleName: values.middleName } : {}),
        ...(canContacts && dirty.phone ? { phone: values.phone } : {}),
        ...(canContacts && dirty.whatsappPhone ? { whatsappPhone: values.whatsappPhone } : {}),
        ...(canContacts && dirty.email ? { email: values.email } : {}),
        ...(dirty.notes ? { notes: values.notes } : {}),
      });
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(['parents', parent.id], updated);
      void queryClient.invalidateQueries({ queryKey: ['parents'] });
      toast.success(m.cp.parents.saved);
      onOpenChange(false);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{m.cp.parents.editTitle}</DialogTitle>
        </DialogHeader>
        <form
          id="parent-edit-form"
          onSubmit={form.handleSubmit((v) => mutation.mutate(v))}
          noValidate
        >
          <ParentFields
            register={form.register}
            errors={form.formState.errors}
            phoneValue={phoneValue}
            excludeId={parent.id}
            canEditContacts={canContacts}
          />
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.cp.create.cancel}
          </Button>
          <Button
            type="submit"
            form="parent-edit-form"
            disabled={!form.formState.isValid || !form.formState.isDirty || mutation.isPending}
          >
            {m.cp.detail.comments.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LinkChildDialog({
  parent,
  open,
  onOpenChange,
}: {
  parent: ParentDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages().cp;
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<PickedEntity | null>(null);
  const [type, setType] = useState<ParentRelationType>('MOTHER');
  const mutation = useMutation({
    mutationFn: () => parentsApi.linkChild(parent.id, picked?.id ?? '', { relationshipType: type }),
    onSuccess: () => {
      toast.success(m.parents.childLinked);
      void queryClient.invalidateQueries({ queryKey: ['parents', parent.id] });
      void queryClient.invalidateQueries({ queryKey: ['children'] });
      setPicked(null);
      onOpenChange(false);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{m.parents.linkChildTitle}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <ChildPicker
            value={picked}
            onChange={setPicked}
            excludeIds={parent.children.map((c) => c.childId)}
          />
          <div className="space-y-1.5">
            <Label>{m.create.relationType}</Label>
            <Select value={type} onValueChange={(v) => setType(v as ParentRelationType)}>
              <SelectTrigger className="w-full" aria-label={m.create.relationType}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PARENT_RELATION_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {m.relation[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.create.cancel}
          </Button>
          <Button
            disabled={!picked || mutation.isPending}
            onClick={() => mutation.mutate()}
            data-testid="link-child-submit"
          >
            {m.parents.linkChild}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConsentsTab({ parent }: { parent: ParentDetail }) {
  const m = useMessages().cp.consents;
  const queryClient = useQueryClient();
  const key = ['parents', parent.id, 'consents'];
  const consents = useQuery<ParentConsents, ApiError>({
    queryKey: key,
    queryFn: () => parentsApi.consents(parent.id),
  });
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<ConsentType>('PERSONAL_DATA_PROCESSING');
  const [action, setAction] = useState<ConsentAction>('GRANTED');
  const [source, setSource] = useState<ConsentSource>('PAPER');
  const [textVersion, setTextVersion] = useState('');
  const [note, setNote] = useState('');
  const record = useMutation({
    mutationFn: () =>
      parentsApi.recordConsent(parent.id, {
        consentType: type,
        action,
        source,
        textVersion: textVersion.trim(),
        note: note.trim() || undefined,
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(key, data);
      void queryClient.invalidateQueries({ queryKey: ['parents', parent.id, 'history'] });
      toast.success(m.recorded);
      setOpen(false);
      setTextVersion('');
      setNote('');
    },
    onError: (error) => toast.error(toApiError(error).message),
  });

  if (consents.isLoading) return <LoadingSkeleton />;
  if (consents.error || !consents.data)
    return <ErrorState onRetry={() => void consents.refetch()} />;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-2">
        {consents.data.states.map((state) => (
          <Card key={state.consentType} className="surface">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <ShieldCheck className="size-4 text-primary" aria-hidden />
                {CONSENT_TYPE_LABELS[state.consentType]}
              </CardTitle>
            </CardHeader>
            <CardContent className="flex items-center justify-between gap-2 text-sm">
              <StatusBadge
                tone={
                  state.current === 'GRANTED'
                    ? 'success'
                    : state.current === 'REVOKED'
                      ? 'danger'
                      : 'neutral'
                }
                label={state.current ? m[state.current] : m.never}
              />
              {state.effectiveAt ? (
                <span className="text-xs text-muted-foreground">
                  {formatDateTime(state.effectiveAt)}
                </span>
              ) : null}
            </CardContent>
          </Card>
        ))}
      </div>
      {parent.abilities.manageConsents ? (
        <Button size="sm" onClick={() => setOpen(true)}>
          <Plus aria-hidden />
          {m.record}
        </Button>
      ) : null}
      <Card className="surface">
        <CardHeader>
          <CardTitle className="text-base">{m.history}</CardTitle>
        </CardHeader>
        <CardContent>
          {consents.data.history.length === 0 ? (
            <p className="text-sm text-muted-foreground">{m.never}</p>
          ) : (
            <ul className="divide-y">
              {consents.data.history.map((item) => (
                <li key={item.id} className="py-2 text-sm">
                  <span className="font-medium">
                    {CONSENT_TYPE_LABELS[item.consentType]}: {m[item.action]}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {formatDateTime(item.effectiveAt)} · {m.textVersion}: {item.textVersion} ·{' '}
                    {CONSENT_SOURCE_LABELS[item.source]} · {m.recordedBy}:{' '}
                    {item.recordedBy?.fullName ?? '—'}
                    {item.note ? ` · ${item.note}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{m.recordTitle}</DialogTitle>
            <DialogDescription>{m.hint}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label>{m.type}</Label>
              <Select value={type} onValueChange={(v) => setType(v as ConsentType)}>
                <SelectTrigger className="w-full" aria-label={m.type}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CONSENT_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {CONSENT_TYPE_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{m.action}</Label>
              <Select value={action} onValueChange={(v) => setAction(v as ConsentAction)}>
                <SelectTrigger className="w-full" aria-label={m.action}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="GRANTED">{m.GRANTED}</SelectItem>
                  <SelectItem value="REVOKED">{m.REVOKED}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{m.source}</Label>
              <Select value={source} onValueChange={(v) => setSource(v as ConsentSource)}>
                <SelectTrigger className="w-full" aria-label={m.source}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CONSENT_SOURCES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {CONSENT_SOURCE_LABELS[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="consent-version">{m.textVersion} *</Label>
              <Input
                id="consent-version"
                maxLength={50}
                value={textVersion}
                onChange={(e) => setTextVersion(e.target.value)}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="consent-note">{m.note}</Label>
              <Textarea
                id="consent-note"
                rows={2}
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Отмена
            </Button>
            <Button
              disabled={!textVersion.trim() || record.isPending}
              onClick={() => record.mutate()}
            >
              {m.record}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Карточка родителя (ТЗ 2.1.6). */
export function ParentDetailPage() {
  const m = useMessages();
  const p = m.cp.parents;
  const { can } = useAuth();
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const [editOpen, setEditOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const tabParam = params.get('tab');
  const tab: TabKey = TABS.includes(tabParam as TabKey) ? (tabParam as TabKey) : 'general';
  const parent = useQuery<ParentDetail, ApiError>({
    queryKey: ['parents', id],
    queryFn: () => parentsApi.get(id),
  });

  if (parent.isLoading) return <LoadingSkeleton variant="page" />;
  if (parent.error || !parent.data) {
    const notFound = parent.error?.status === 404;
    return (
      <ErrorState
        title={notFound ? m.common.notFoundTitle : undefined}
        description={notFound ? 'Родитель не найден или недоступен в вашей области.' : undefined}
        onRetry={notFound ? undefined : () => void parent.refetch()}
      />
    );
  }
  const data = parent.data;
  const visibleTabs = TABS.filter((key) => key !== 'history' || data.abilities.readHistory);

  return (
    <div className="space-y-5">
      <PageHeader
        title={p.detailTitle}
        actions={
          <>
            {data.abilities.update ? (
              <Button onClick={() => setEditOpen(true)}>
                <Pencil aria-hidden />
                {m.cp.detail.actions.edit}
              </Button>
            ) : null}
            {can(PERMISSIONS.CHILDREN_UPDATE) ? (
              <Button variant="outline" onClick={() => setLinkOpen(true)}>
                <Link2 aria-hidden />
                {p.linkChild}
              </Button>
            ) : null}
          </>
        }
      />
      <EntitySummary
        title={data.fullName}
        subtitle={[data.organization.name, data.homeBranch?.name].filter(Boolean).join(' · ')}
        fields={[
          { label: p.fields.phone, value: data.contacts ? data.contacts.phone : p.contactsHidden },
          {
            label: p.fields.whatsapp,
            value: data.contacts ? (data.contacts.whatsappPhone ?? '—') : '—',
          },
          { label: p.fields.email, value: data.contacts ? (data.contacts.email ?? '—') : '—' },
          { label: p.columns.childrenCount, value: data.childrenCount },
          {
            label: p.columns.familyDebt,
            value: <IntegrationValue value={data.familyDebt} render={(d) => formatMoney(d.debt)} />,
          },
        ]}
      />
      <ParentEditDialog parent={data} open={editOpen} onOpenChange={setEditOpen} />
      <LinkChildDialog parent={data} open={linkOpen} onOpenChange={setLinkOpen} />

      <Tabs
        value={tab}
        onValueChange={(value) =>
          setParams(
            (current) => {
              const next = new URLSearchParams(current);
              if (value === 'general') next.delete('tab');
              else next.set('tab', value);
              return next;
            },
            { replace: true },
          )
        }
      >
        <div className="surface overflow-x-auto px-2 sm:px-3">
          <TabsList variant="line" className="h-13 w-max gap-0">
            {visibleTabs.map((key) => (
              <TabsTrigger
                key={key}
                value={key}
                className="h-12 px-3 text-[15px] font-medium text-muted-foreground after:!bottom-0 after:!h-[3px] after:rounded-full after:!bg-primary data-active:text-primary sm:px-4"
              >
                {p.tabs[key]}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="general" className="mt-1">
          <Card className="surface">
            <CardContent className="pt-6">
              <dl className="divide-y">
                <Row label={p.columns.name}>{data.fullName}</Row>
                <Row label={p.fields.branch}>{data.homeBranch?.name ?? '—'}</Row>
                <Row label={p.fields.notes}>{data.notes ?? '—'}</Row>
                <Row label={p.portal}>{data.hasPortalAccount ? p.portalLinked : p.portalNone}</Row>
                <Row label={m.cp.detail.general.created}>{formatDateTime(data.createdAt)}</Row>
                <Row label={m.cp.detail.general.updated}>{formatDateTime(data.updatedAt)}</Row>
              </dl>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="children" className="mt-1">
          {data.children.length === 0 ? (
            <EmptyState icon={Users} title={p.childrenEmpty} />
          ) : (
            <ul className="grid gap-3 md:grid-cols-2" data-testid="parent-children">
              {data.children.map((child) => (
                <li key={child.relationId} className="surface space-y-1 p-4">
                  <Link
                    to={`/children/${child.childId}`}
                    className="font-medium hover:text-primary hover:underline"
                  >
                    {child.fullName}
                  </Link>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <ChildStatusBadge status={child.status} />
                    <span className="font-mono">{child.code}</span>
                    <span>{formatDate(child.birthDate, { timeZone: 'UTC' })}</span>
                    <span>· {m.cp.relation[child.relationshipType]}</span>
                    {child.isPrimaryContact ? (
                      <StatusBadge tone="success" label={m.cp.detail.parents.primary} />
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
        <TabsContent value="consents" className="mt-1">
          <ConsentsTab parent={data} />
        </TabsContent>
        <TabsContent value="requests" className="mt-1">
          <NotConnectedPanel module="enrollments" text={m.cp.notConnected.requestsText} />
        </TabsContent>
        <TabsContent value="payments" className="mt-1">
          <NotConnectedPanel module="finance" text={m.cp.notConnected.paymentsText} />
        </TabsContent>
        {data.abilities.readHistory ? (
          <TabsContent value="history" className="mt-1">
            <HistoryList
              queryKey={['parents', data.id, 'history', data.updatedAt]}
              load={(page) => parentsApi.history(data.id, page)}
            />
          </TabsContent>
        ) : null}
      </Tabs>
    </div>
  );
}
