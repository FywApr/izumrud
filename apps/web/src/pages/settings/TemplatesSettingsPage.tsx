import {
  DOCUMENT_TEMPLATE_TYPES,
  DOCUMENT_TEMPLATE_TYPE_LABELS,
  PERMISSIONS,
  TEMPLATE_PLACEHOLDERS,
  type DocumentTemplateType,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Plus, Stamp } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { documentsApi } from '@/shared/api/care-api';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';

const NEW = '__new__';

/**
 * Шаблоны документов (ТЗ 2.1.30): редактирует только уполномоченный сотрудник; каждое изменение
 * сохраняется новой версией, ранее сформированные документы не меняются.
 */
export function TemplatesSettingsPage() {
  const m = useMessages().care.templates;
  const c = useMessages().care.common;
  const fg = useMessages().fg;
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const canManage = can(PERMISSIONS.TEMPLATES_MANAGE);
  const canStamp = can(PERMISSIONS.TEMPLATES_STAMP);
  const templates = useQuery({
    queryKey: ['document-templates', 'all'],
    queryFn: () => documentsApi.templates(true),
  });
  const [selected, setSelected] = useState<string>('');
  const detail = useQuery({
    queryKey: ['document-templates', selected],
    queryFn: () => documentsApi.template(selected),
    enabled: Boolean(selected) && selected !== NEW,
  });
  const [type, setType] = useState<DocumentTemplateType>('APPLICATION');
  const [name, setName] = useState('');
  const [content, setContent] = useState('');
  const [signatureLabel, setSignatureLabel] = useState('');
  const [comment, setComment] = useState('');
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['document-templates'] });

  const select = (id: string) => {
    setSelected(id);
    const t = templates.data?.find((x) => x.id === id);
    setContent(t?.current.content ?? '');
    setSignatureLabel(t?.current.signatureLabel ?? '');
    setName(t?.name ?? '');
    setComment('');
  };
  const onError = (error: unknown) => toast.error(toApiError(error).message);
  const save = useMutation({
    mutationFn: () =>
      selected === NEW
        ? documentsApi.createTemplate({
            type,
            name: name.trim(),
            content,
            ...(signatureLabel.trim() ? { signatureLabel: signatureLabel.trim() } : {}),
          })
        : documentsApi.newVersion(selected, {
            content,
            ...(signatureLabel.trim() ? { signatureLabel: signatureLabel.trim() } : {}),
            ...(comment.trim() ? { comment: comment.trim() } : {}),
          }),
    onSuccess: (saved) => {
      toast.success(m.saved);
      refresh();
      setSelected(saved.id);
      setComment('');
    },
    onError,
  });
  const update = useMutation({
    mutationFn: (body: { status?: 'ACTIVE' | 'ARCHIVED'; isOfficial?: boolean }) =>
      documentsApi.updateTemplate(selected, body),
    onSuccess: refresh,
    onError,
  });
  const stamp = useMutation({
    mutationFn: (file: File) => documentsApi.uploadStamp(selected, file),
    onSuccess: refresh,
    onError,
  });
  const current = detail.data;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">{m.title}</h2>
        <p className="text-sm text-muted-foreground">{m.subtitle}</p>
        {can(PERMISSIONS.FRANCHISE_FULFILLMENT_READ) ? (
          <p className="pt-1 text-sm">
            <Link
              to="/settings/act-template"
              className="font-medium text-primary underline underline-offset-2"
            >
              {fg.act.linkLabel}
            </Link>
          </p>
        ) : null}
      </div>
      <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
        {m.notice}
      </p>
      <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <aside className="surface space-y-2 p-3">
          {canManage ? (
            <Button
              className="w-full"
              onClick={() => {
                setSelected(NEW);
                setContent('');
                setName('');
                setSignatureLabel('');
              }}
            >
              <Plus aria-hidden />
              {m.create}
            </Button>
          ) : null}
          {templates.isLoading ? <LoadingSkeleton variant="table" /> : null}
          {templates.data?.length === 0 ? <EmptyState title={m.empty} /> : null}
          <ul className="space-y-1">
            {(templates.data ?? []).map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => select(t.id)}
                  className={`w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-accent/40 ${selected === t.id ? 'bg-accent' : ''}`}
                >
                  <span className="block font-medium">{t.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {DOCUMENT_TEMPLATE_TYPE_LABELS[t.type]} · v{t.currentVersion}
                    {t.status === 'ARCHIVED' ? ' · архив' : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
        {selected ? (
          <section className="surface space-y-3 p-4">
            {selected === NEW ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>{m.type}</Label>
                  <Select value={type} onValueChange={(v) => setType(v as DocumentTemplateType)}>
                    <SelectTrigger className="w-full" aria-label={m.type}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {DOCUMENT_TEMPLATE_TYPES.map((t) => (
                        <SelectItem key={t} value={t}>
                          {DOCUMENT_TEMPLATE_TYPE_LABELS[t]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="tpl-name">{m.name}</Label>
                  <Input
                    id="tpl-name"
                    maxLength={255}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
              </div>
            ) : current ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{current.name}</span>
                <StatusBadge
                  tone={current.isOfficial ? 'success' : 'warning'}
                  label={current.isOfficial ? m.official : m.unofficial}
                />
                {current.current.hasStamp ? <StatusBadge tone="info" label={m.hasStamp} /> : null}
                {canManage ? (
                  <>
                    <label className="ml-auto flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={current.isOfficial}
                        onCheckedChange={(v) => update.mutate({ isOfficial: v === true })}
                      />
                      {m.official}
                    </label>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        update.mutate({
                          status: current.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE',
                        })
                      }
                    >
                      {current.status === 'ACTIVE' ? m.archive : m.restore}
                    </Button>
                  </>
                ) : null}
                {canStamp ? (
                  <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-3 py-1.5 text-sm hover:bg-muted">
                    <Stamp className="size-4" aria-hidden />
                    {m.stamp}
                    <input
                      type="file"
                      accept="image/png,image/jpeg"
                      className="sr-only"
                      onChange={(e) => e.target.files?.[0] && stamp.mutate(e.target.files[0])}
                    />
                  </label>
                ) : null}
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="tpl-content">{m.content}</Label>
              <Textarea
                id="tpl-content"
                rows={14}
                className="font-mono text-sm"
                value={content}
                readOnly={!canManage}
                onChange={(e) => setContent(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">{m.contentHint}</p>
            </div>
            <details className="text-sm">
              <summary className="cursor-pointer text-primary">{m.placeholders}</summary>
              <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                {Object.entries(TEMPLATE_PLACEHOLDERS).map(([key, label]) => (
                  <li key={key}>
                    <code className="rounded bg-muted px-1">{`{{${key}}}`}</code> — {label}
                  </li>
                ))}
              </ul>
            </details>
            {canManage ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="tpl-sign">{m.signatureLabel}</Label>
                  <Input
                    id="tpl-sign"
                    maxLength={255}
                    value={signatureLabel}
                    onChange={(e) => setSignatureLabel(e.target.value)}
                  />
                </div>
                {selected !== NEW ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="tpl-comment">{m.versionComment}</Label>
                    <Input
                      id="tpl-comment"
                      maxLength={500}
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                    />
                  </div>
                ) : null}
                <div className="sm:col-span-2">
                  <Button
                    disabled={
                      !content.trim() || (selected === NEW && !name.trim()) || save.isPending
                    }
                    onClick={() => save.mutate()}
                  >
                    {selected === NEW ? c.save : m.saveVersion}
                  </Button>
                </div>
              </div>
            ) : null}
            {current ? (
              <div>
                <p className="mb-1 text-sm font-medium">{m.versions}</p>
                <ol className="space-y-1 text-sm">
                  {current.versions.map((v) => (
                    <li key={v.id}>
                      v{v.version}
                      {v.version === current.currentVersion ? ` (${m.current})` : ''} ·{' '}
                      {v.createdBy?.fullName ?? '—'} · {formatDateTime(v.createdAt)}
                      {v.comment ? ` · ${v.comment}` : ''}
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
    </div>
  );
}
