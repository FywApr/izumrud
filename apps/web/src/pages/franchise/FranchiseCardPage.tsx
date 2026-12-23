import {
  BRANCH_STATUS_LABELS,
  FRANCHISE_LEGAL_FORM_LABELS,
  FRANCHISE_STATUS_LABELS,
  PERMISSIONS,
  type BranchListItem,
  type FranchiseProfileView,
  type FranchiseStatusHistoryView,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ImagePlus, Pencil, PlugZap, Repeat } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Link, useParams, useSearchParams } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { SectionSelect, type SectionItem } from '@/components/common/ResponsiveTabs';
import { StatusBadge } from '@/components/common/StatusBadge';
import {
  AssignPackageDialog,
  ProfileEditDialog,
  StatusDialog,
} from '@/components/franchise/CardDialogs';
import {
  FeatureChips,
  FranchiseStatusBadge,
  InfoRow,
  RoyaltySummary,
} from '@/components/franchise/FranchiseBits';
import { franchiseKeys } from '@/components/franchise/franchise-queries';
import { FulfillmentTab } from '@/components/franchise/fulfillment/FulfillmentTab';
import {
  FranchiseAuditsTab,
  FranchiseStandardsTab,
} from '@/components/checklists/FranchiseCardTabs';
import { FranchiseAcademyTab } from '@/components/academy/FranchiseAcademyTab';
import { AppealsTab } from '@/components/franchise/network/AppealsTab';
import { OverviewTab as NetworkOverviewTab } from '@/components/franchise/network/OverviewTab';
import { RecommendationsTab } from '@/components/franchise/network/RecommendationsTab';
import { TerritoryTab } from '@/components/franchise/network/TerritoryTab';
import { LaunchTab } from '@/components/franchise/launch/LaunchTab';
import { RoyaltyRegistry } from '@/components/franchise/royalty/RoyaltyRegistry';
import { ReportsRegistry } from '@/components/franchise/reports/ReportsRegistry';
import {
  RestrictionBanner,
  RestrictionPanel,
} from '@/components/franchise/reports/RestrictionPanel';
import { LegalDetailsPanel, OrganizationDocumentsPanel } from '@/components/franchise/LegalDetails';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { branchesApi } from '@/shared/api/branches-api';
import { franchiseApi } from '@/shared/api/franchise-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime, initials } from '@/shared/lib/format';

const TABS = [
  'overview',
  'legal',
  'contract',
  'finance',
  'reports',
  'launch',
  'fulfillment',
  'standards',
  'audits',
  'academy',
  'recommendations',
  'appeals',
  'territory',
  'branches',
  'history',
] as const;
type Tab = (typeof TABS)[number];

/** Группировка 15 вкладок карточки в 4 раздела. Идентификаторы вкладок (`?tab=`) не меняются. */
const SECTIONS = [
  { id: 'profile', tabs: ['overview', 'legal', 'branches', 'territory', 'history'] },
  { id: 'contractMoney', tabs: ['contract', 'finance', 'launch', 'fulfillment'] },
  { id: 'control', tabs: ['reports', 'standards', 'audits'] },
  { id: 'peopleLearning', tabs: ['academy', 'recommendations', 'appeals'] },
] as const satisfies readonly { id: string; tabs: readonly Tab[] }[];
type SectionId = (typeof SECTIONS)[number]['id'];

function Panel({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="surface space-y-2 p-4 sm:p-5" aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** Логотип приватный: загружается через API с авторизацией в blob (публичных ссылок нет). */
function useLogoUrl(p: FranchiseProfileView): string | null {
  const [url, setUrl] = useState<string | null>(null);
  const version = p.updatedAt;
  useEffect(() => {
    if (!p.hasLogo) return;
    let revoked = false;
    let created: string | null = null;
    void franchiseApi
      .downloadLogo(p.organizationId)
      .then((blob) => {
        if (revoked) return;
        created = URL.createObjectURL(blob);
        setUrl(created);
      })
      .catch(() => setUrl(null));
    return () => {
      revoked = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [p.hasLogo, p.organizationId, version]);
  return p.hasLogo ? url : null;
}

const LOGO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function LogoUpload({ p }: { p: FranchiseProfileView }) {
  const t = useMessages().fr.card.logo;
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: (f: File) => franchiseApi.uploadLogo(p.organizationId, f),
    onSuccess: (saved) => {
      toast.success(t.uploaded);
      qc.setQueryData(franchiseKeys.organization(p.organizationId), saved);
      void qc.invalidateQueries({ queryKey: franchiseKeys.organizations });
    },
    onError: (e) => setError(actionErrorMessage(e, t.uploadFailed)),
    onSettled: () => {
      if (input.current) input.current.value = '';
    },
  });
  const onChange = (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (!LOGO_TYPES.includes(f.type)) return setError(t.type);
    if (f.size > 20 * 1024 * 1024) return setError(t.tooLarge);
    mutation.mutate(f);
  };
  const label = p.hasLogo ? t.replace : t.upload;
  return (
    <div className="space-y-1">
      <input
        ref={input}
        type="file"
        accept={LOGO_TYPES.join(',')}
        className="sr-only"
        id="franchise-logo-input"
        aria-label={label}
        data-testid="logo-input"
        onChange={(e) => onChange(e.target.files?.[0])}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={mutation.isPending}
        onClick={() => input.current?.click()}
        title={t.hint}
      >
        <ImagePlus aria-hidden />
        {mutation.isPending ? t.uploading : label}
      </Button>
      {error ? (
        <p role="alert" className="text-xs font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Summary({ p, canProfile }: { p: FranchiseProfileView; canProfile: boolean }) {
  const logoUrl = useLogoUrl(p);
  const m = useMessages().fr.card;
  const h = m.header;
  const pkg = p.currentPackage;
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const fields: [string, ReactNode][] = [
    [h.city, p.city ?? '—'],
    [h.address, p.address ?? '—'],
    [h.legalName, p.legalName],
    [h.bin, p.bin],
    [h.phone, p.phone ?? '—'],
    [h.workingHours, p.workingHours ?? '—'],
    [h.halls, <span className="tabular-nums">{p.hallsCount}</span>],
    [h.branches, <span className="tabular-nums">{p.branchesCount}</span>],
    [h.responsible, p.responsibleAdminName ?? '—'],
    [
      h.contract,
      h.contractNumberDate(p.contractNumber, p.contractDate ? formatDate(p.contractDate) : null),
    ],
    [
      h.package,
      pkg ? `${pkg.packageVersion.packageName} · v${pkg.packageVersion.version}` : h.noPackage,
    ],
  ];
  // На узком экране показываем первые поля, остальные раскрываются кнопкой «Ещё».
  const MOBILE_VISIBLE = 4;
  return (
    <section
      className="surface space-y-4 p-4 sm:p-5"
      aria-label={m.summaryLabel}
      data-testid="franchise-summary"
    >
      <div className="flex items-start gap-3">
        <Avatar className="size-12">
          {logoUrl ? <AvatarImage src={logoUrl} alt={m.logo.alt(p.organizationName)} /> : null}
          <AvatarFallback aria-hidden>{initials(p.organizationName)}</AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="text-lg font-semibold break-words">{p.organizationName}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <FranchiseStatusBadge status={p.status} />
            <StatusBadge label={FRANCHISE_LEGAL_FORM_LABELS[p.legalForm]} tone="info" />
          </div>
        </div>
        {canProfile ? <LogoUpload p={p} /> : null}
      </div>
      <dl id={detailsId} className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        {fields.map(([label, value], i) => (
          <div
            key={label}
            className={cn('min-w-0', i >= MOBILE_VISIBLE && !expanded && 'hidden sm:block')}
          >
            <dt className="text-[11px] text-muted-foreground">{label}</dt>
            <dd className="text-sm font-medium break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ml-2 sm:hidden"
        aria-expanded={expanded}
        aria-controls={detailsId}
        onClick={() => setExpanded((v) => !v)}
      >
        {expanded ? h.less : h.more}
      </Button>
    </section>
  );
}

function LegalTab({ p, onEdit }: { p: FranchiseProfileView; onEdit?: () => void }) {
  const m = useMessages().fr;
  const t = m.card.legal;
  const f = m.wizard.fields;
  return (
    <div className="space-y-4">
      <Panel
        title={t.title}
        actions={
          onEdit ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onEdit}
              data-testid="legal-edit"
            >
              <Pencil aria-hidden />
              {m.card.edit}
            </Button>
          ) : null
        }
      >
        <dl className="divide-y">
          <InfoRow label={f.legalForm}>{FRANCHISE_LEGAL_FORM_LABELS[p.legalForm]}</InfoRow>
          <InfoRow label={f.legalName}>{p.legalName}</InfoRow>
          <InfoRow label={f.bin}>{p.bin}</InfoRow>
          <InfoRow label={f.city}>{p.city ?? '—'}</InfoRow>
          <InfoRow label={f.legalAddress}>{p.address ?? '—'}</InfoRow>
          <InfoRow label={f.phone}>{p.phone ?? '—'}</InfoRow>
          <InfoRow label={t.workingHours}>{p.workingHours ?? '—'}</InfoRow>
          <InfoRow label={t.responsible}>{p.responsibleAdminName ?? t.responsibleNone}</InfoRow>
          <InfoRow label={t.territory}>{p.territory ?? '—'}</InfoRow>
          <InfoRow label={t.exclusive}>{p.exclusiveZone ? m.common.yes : m.common.no}</InfoRow>
        </dl>
      </Panel>
      <LegalDetailsPanel p={p} />
      <OrganizationDocumentsPanel organizationId={p.organizationId} />
    </div>
  );
}

function ContractTab({
  p,
  onEditContract,
  onAssign,
}: {
  p: FranchiseProfileView;
  onEditContract?: () => void;
  onAssign?: () => void;
}) {
  const fr = useMessages().fr;
  const m = fr.card.contract;
  const query = useQuery({
    queryKey: franchiseKeys.orgPackage(p.organizationId),
    queryFn: () => franchiseApi.organizationPackage(p.organizationId),
  });
  const current = query.data?.current ?? p.currentPackage;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel
        title={m.title}
        actions={
          onEditContract ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onEditContract}
              data-testid="contract-edit"
            >
              <Pencil aria-hidden />
              {fr.card.edit}
            </Button>
          ) : null
        }
      >
        <dl className="divide-y">
          <InfoRow label={m.number}>{p.contractNumber ?? '—'}</InfoRow>
          <InfoRow label={m.date}>{formatDate(p.contractDate)}</InfoRow>
        </dl>
      </Panel>
      <Panel
        title={m.packageTitle}
        actions={
          onAssign ? (
            <Button type="button" size="sm" onClick={onAssign} data-testid="package-assign">
              <Repeat aria-hidden />
              {current ? m.reassign : m.assign}
            </Button>
          ) : null
        }
      >
        {query.isLoading ? (
          <LoadingSkeleton variant="card" />
        ) : query.error ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : current ? (
          <div className="space-y-3">
            <p className="text-sm font-medium">
              {current.packageVersion.packageName} · {m.version} {current.packageVersion.version}
            </p>
            <p className="text-xs text-muted-foreground">
              {m.validFrom} {formatDate(current.validFrom)}
            </p>
            <FeatureChips features={current.packageVersion.features} />
            <RoyaltySummary version={current.packageVersion} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{fr.card.overview.noPackage}</p>
        )}
      </Panel>
      <div className="lg:col-span-2">
        <Panel title={m.history}>
          {query.data && query.data.history.length > 0 ? (
            <ol className="divide-y">
              {query.data.history.map((a) => (
                <li
                  key={a.id}
                  className="grid gap-0.5 py-2 text-sm sm:grid-cols-[14rem_1fr] sm:gap-3"
                >
                  <span className="font-medium">
                    {a.packageVersion.packageName} · v{a.packageVersion.version}
                  </span>
                  <span className="text-muted-foreground">
                    {formatDate(a.validFrom)}{' '}
                    {a.validTo ? `${m.validTo} ${formatDate(a.validTo)}` : `(${m.open})`}
                    {a.reason ? ` · ${a.reason}` : ''}
                  </span>
                </li>
              ))}
            </ol>
          ) : query.data ? (
            <p className="text-sm text-muted-foreground">{m.historyEmpty}</p>
          ) : null}
        </Panel>
      </div>
    </div>
  );
}

/** «Финансы и роялти»: реестр роялти только этой организации (область данных проверяет сервер). */
function FinanceTab({ p }: { p: FranchiseProfileView }) {
  const { can } = useAuth();
  const m = useMessages().roy;
  const version = p.currentPackage?.packageVersion;
  const noModel = !version || version.royaltyModel === 'NONE';
  if (!can(PERMISSIONS.ROYALTY_READ))
    return <EmptyState icon={PlugZap} title={m.forbiddenTitle} description={m.forbiddenText} />;
  return (
    <div className="space-y-4">
      <Panel title={m.card.packageTitle}>
        {version ? (
          <RoyaltySummary version={version} />
        ) : (
          <p className="text-sm text-muted-foreground">{m.card.noPackage}</p>
        )}
        {noModel ? (
          <div
            role="status"
            className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
            data-testid="royalty-no-model"
          >
            <p className="font-semibold">{m.noModel}</p>
            <p>{m.noModelHint}</p>
          </div>
        ) : null}
      </Panel>
      <RoyaltyRegistry organizationId={p.organizationId} />
    </div>
  );
}

function BranchesTab({ organizationId }: { organizationId: string }) {
  const m = useMessages().fr.card.branches;
  const { can } = useAuth();
  const allowed = can(PERMISSIONS.BRANCHES_READ);
  const query = useQuery({
    queryKey: ['branches', 'list', { organizationId, tab: 'franchise' }],
    queryFn: () => branchesApi.list({ organizationId, pageSize: 100, sort: 'name', order: 'asc' }),
    enabled: allowed,
  });
  const columns = useMemo<DataTableColumn<BranchListItem>[]>(
    () => [
      {
        id: 'name',
        header: m.name,
        cell: ({ row }) => (
          <Link
            to={`/branches/${row.original.id}`}
            className="font-semibold hover:text-primary hover:underline"
          >
            {row.original.name}
          </Link>
        ),
      },
      { id: 'city', header: m.city, cell: ({ row }) => row.original.city ?? '—' },
      {
        id: 'address',
        header: m.address,
        cell: ({ row }) => (
          <span className="line-clamp-2 min-w-36">{row.original.address ?? '—'}</span>
        ),
      },
      {
        id: 'status',
        header: m.status,
        cell: ({ row }) => (
          <StatusBadge
            label={BRANCH_STATUS_LABELS[row.original.status]}
            tone={row.original.status === 'ACTIVE' ? 'success' : 'neutral'}
          />
        ),
      },
    ],
    [m],
  );
  if (!allowed) return <EmptyState icon={PlugZap} title={m.title} description={m.forbidden} />;
  return (
    <DataTable
      columns={columns}
      data={query.data?.items}
      getRowId={(r) => r.id}
      isLoading={query.isLoading}
      error={query.error}
      onRetry={() => void query.refetch()}
      emptyTitle={m.empty}
      caption={m.title}
    />
  );
}

function HistoryTab({ organizationId }: { organizationId: string }) {
  const m = useMessages().fr.card.history;
  const query = useQuery({
    queryKey: franchiseKeys.statusHistory(organizationId),
    queryFn: () => franchiseApi.statusHistory(organizationId),
  });
  const columns = useMemo<DataTableColumn<FranchiseStatusHistoryView>[]>(
    () => [
      {
        id: 'when',
        header: m.when,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{formatDateTime(row.original.changedAt)}</span>
        ),
      },
      {
        id: 'from',
        header: m.from,
        cell: ({ row }) =>
          row.original.fromStatus ? FRANCHISE_STATUS_LABELS[row.original.fromStatus] : m.initial,
      },
      {
        id: 'to',
        header: m.to,
        cell: ({ row }) => <FranchiseStatusBadge status={row.original.toStatus} />,
      },
      {
        id: 'author',
        header: m.author,
        cell: ({ row }) => row.original.changedByName ?? '—',
      },
      {
        id: 'reason',
        header: m.reason,
        cell: ({ row }) => <span className="block min-w-40">{row.original.reason ?? '—'}</span>,
      },
    ],
    [m],
  );
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">{m.note}</p>
      <DataTable
        columns={columns}
        data={query.data}
        getRowId={(r) => r.id}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        emptyTitle={m.empty}
        caption={m.title}
      />
    </div>
  );
}

/** Карточка франчайзи (ТЗ 2.5.13): шапка и разделы, реализованные на реальном API ядра франчайзинга. */
export function FranchiseCardPage() {
  const { id = '' } = useParams<{ id: string }>();
  const m = useMessages().fr;
  const t = m.card;
  const { can, canNetwork } = useAuth();
  const [params, setParams] = useSearchParams();
  const [statusOpen, setStatusOpen] = useState(false);
  const [edit, setEdit] = useState<'legal' | 'contract' | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const query = useQuery({
    queryKey: franchiseKeys.organization(id),
    queryFn: () => franchiseApi.getOrganization(id),
  });
  const items: (SectionItem & { value: Tab })[] = TABS.filter(
    (v) =>
      (v !== 'finance' || can(PERMISSIONS.ROYALTY_READ)) &&
      (v !== 'reports' || can(PERMISSIONS.FRANCHISE_REPORTS_READ)) &&
      (v !== 'launch' || can(PERMISSIONS.FRANCHISE_LAUNCH_READ)) &&
      (v !== 'fulfillment' || can(PERMISSIONS.FRANCHISE_FULFILLMENT_READ)) &&
      (v !== 'standards' || can(PERMISSIONS.STANDARDS_READ)) &&
      (v !== 'audits' || can(PERMISSIONS.AUDITS_READ)) &&
      (v !== 'academy' || can(PERMISSIONS.ACADEMY_READ)) &&
      (v !== 'recommendations' || can(PERMISSIONS.FRANCHISE_RECOMMENDATIONS_READ)) &&
      (v !== 'appeals' || can(PERMISSIONS.FRANCHISE_APPEALS_READ)),
  ).map((v) => ({ value: v, label: t.tabs[v] }));
  const requested = params.get('tab');
  const tab: Tab = items.find((i) => i.value === requested)?.value ?? 'overview';
  const setTab = (v: string) => setParams(v === 'overview' ? {} : { tab: v }, { replace: true });
  const visible = new Set<string>(items.map((i) => i.value));
  const sections = SECTIONS.map((s) => ({
    id: s.id as SectionId,
    tabs: items.filter((i) => (s.tabs as readonly string[]).includes(i.value)),
  })).filter((s) => s.tabs.length > 0);
  const section = (sections.find((s) => s.tabs.some((i) => i.value === tab)) ?? sections[0])!;
  // Последняя открытая вкладка в каждом разделе: при возврате в раздел открывается она.
  const lastTab = useRef<Partial<Record<SectionId, Tab>>>({});
  const sectionId = section.id;
  useEffect(() => {
    lastTab.current[sectionId] = tab;
  }, [sectionId, tab]);
  const setSection = (id: string) => {
    const next = sections.find((s) => s.id === id);
    if (!next || next.id === section.id) return;
    const last = lastTab.current[next.id];
    setTab(last && visible.has(last) ? last : next.tabs[0]!.value);
  };
  const sectionItems: SectionItem[] = sections.map((s) => ({
    value: s.id,
    label: t.sections[s.id],
  }));

  if (query.isLoading) return <LoadingSkeleton variant="page" />;
  if (query.error || !query.data) {
    return (
      <div className="space-y-4">
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <Link to="/franchise">
            <ArrowLeft aria-hidden />
            {m.title}
          </Link>
        </Button>
        <ErrorState error={query.error} title={t.loadError} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  const p = query.data;
  const canProfile = can(PERMISSIONS.FRANCHISE_PROFILE_MANAGE);
  const networkProfile = canNetwork(PERMISSIONS.FRANCHISE_PROFILE_MANAGE);
  return (
    <div className="space-y-5">
      <div>
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <Link to="/franchise">
            <ArrowLeft aria-hidden />
            {m.title}
          </Link>
        </Button>
      </div>
      <PageHeader
        title={p.organizationName}
        description={t.title}
        actions={
          can(PERMISSIONS.FRANCHISE_STATUS_MANAGE) ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setStatusOpen(true)}
              data-testid="status-change"
            >
              <Repeat aria-hidden />
              {t.changeStatus}
            </Button>
          ) : null
        }
      />
      <RestrictionBanner organizationId={p.organizationId} />
      <Summary p={p} canProfile={canProfile} />
      <Tabs value={tab} onValueChange={setTab}>
        <div className="space-y-2" data-testid="franchise-nav">
          <div className="space-y-2 md:hidden">
            <SectionSelect
              items={sectionItems}
              value={section.id}
              onValueChange={setSection}
              label={t.sectionGroupsLabel}
            />
            {section.tabs.length > 1 ? (
              <SectionSelect
                items={section.tabs}
                value={tab}
                onValueChange={setTab}
                label={t.sectionsLabel}
              />
            ) : null}
          </div>
          <div className="hidden space-y-1 md:block">
            <Tabs value={section.id} onValueChange={setSection}>
              <TabsList aria-label={t.sectionGroupsLabel} className="h-10">
                {sectionItems.map((s) => (
                  // Разделы — только переключатель набора вкладок: своих панелей у них нет,
                  // поэтому ссылку Radix на несуществующую панель убираем.
                  <TabsTrigger
                    key={s.value}
                    value={s.value}
                    className="px-4"
                    aria-controls={undefined}
                  >
                    {s.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            {section.tabs.length > 1 ? (
              <TabsList
                variant="line"
                aria-label={t.sectionsLabel}
                className="h-auto w-full flex-wrap justify-start gap-x-0 gap-y-1 group-data-horizontal/tabs:h-auto"
              >
                {section.tabs.map((i) => (
                  <TabsTrigger key={i.value} value={i.value} className="flex-none">
                    {i.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            ) : null}
          </div>
        </div>
        <TabsContent value="overview" className="pt-4">
          {can(PERMISSIONS.FRANCHISE_OVERVIEW_READ) ? (
            <NetworkOverviewTab organizationId={p.organizationId} />
          ) : (
            <EmptyState
              icon={PlugZap}
              title={t.overview.forbiddenTitle}
              description={t.overview.forbiddenText}
            />
          )}
        </TabsContent>
        <TabsContent value="legal" className="pt-4">
          <LegalTab p={p} onEdit={canProfile ? () => setEdit('legal') : undefined} />
        </TabsContent>
        <TabsContent value="contract" className="pt-4">
          <ContractTab
            p={p}
            onEditContract={networkProfile ? () => setEdit('contract') : undefined}
            onAssign={
              can(PERMISSIONS.FRANCHISE_PACKAGES_MANAGE) ? () => setAssignOpen(true) : undefined
            }
          />
        </TabsContent>
        <TabsContent value="finance" className="pt-4">
          <FinanceTab p={p} />
        </TabsContent>
        {can(PERMISSIONS.FRANCHISE_REPORTS_READ) ? (
          <TabsContent value="reports" className="pt-4">
            <div className="space-y-4">
              <RestrictionPanel organizationId={p.organizationId} />
              <ReportsRegistry organizationId={p.organizationId} />
            </div>
          </TabsContent>
        ) : null}
        {can(PERMISSIONS.FRANCHISE_LAUNCH_READ) ? (
          <TabsContent value="launch" className="pt-4">
            <LaunchTab organizationId={p.organizationId} />
          </TabsContent>
        ) : null}
        {can(PERMISSIONS.FRANCHISE_FULFILLMENT_READ) ? (
          <TabsContent value="fulfillment" className="pt-4">
            <FulfillmentTab organizationId={p.organizationId} />
          </TabsContent>
        ) : null}
        {can(PERMISSIONS.STANDARDS_READ) ? (
          <TabsContent value="standards" className="pt-4">
            <FranchiseStandardsTab />
          </TabsContent>
        ) : null}
        {can(PERMISSIONS.AUDITS_READ) ? (
          <TabsContent value="audits" className="pt-4">
            <FranchiseAuditsTab organizationId={p.organizationId} />
          </TabsContent>
        ) : null}
        {items.some((i) => i.value === 'academy') ? (
          <TabsContent value="academy" className="pt-4">
            <FranchiseAcademyTab organizationId={p.organizationId} />
          </TabsContent>
        ) : null}
        {can(PERMISSIONS.FRANCHISE_RECOMMENDATIONS_READ) ? (
          <TabsContent value="recommendations" className="pt-4">
            <RecommendationsTab organizationId={p.organizationId} />
          </TabsContent>
        ) : null}
        {can(PERMISSIONS.FRANCHISE_APPEALS_READ) ? (
          <TabsContent value="appeals" className="pt-4">
            <AppealsTab organizationId={p.organizationId} />
          </TabsContent>
        ) : null}
        <TabsContent value="territory" className="pt-4">
          <TerritoryTab organizationId={p.organizationId} />
        </TabsContent>
        <TabsContent value="branches" className="pt-4">
          <BranchesTab organizationId={p.organizationId} />
        </TabsContent>
        <TabsContent value="history" className="pt-4">
          <HistoryTab organizationId={p.organizationId} />
        </TabsContent>
      </Tabs>
      {statusOpen ? <StatusDialog profile={p} onOpenChange={setStatusOpen} /> : null}
      {edit ? (
        <ProfileEditDialog
          profile={p}
          section={edit}
          networkScope={networkProfile}
          onOpenChange={(o) => !o && setEdit(null)}
        />
      ) : null}
      {assignOpen ? (
        <AssignPackageDialog
          organizationId={p.organizationId}
          currentVersionId={p.currentPackage?.packageVersion.id ?? null}
          onOpenChange={setAssignOpen}
        />
      ) : null}
    </div>
  );
}
