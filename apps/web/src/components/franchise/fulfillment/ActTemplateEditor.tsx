import { PERMISSIONS, type TransferActTemplateView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { franchiseLaunchApi } from '@/shared/api/franchise-launch-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { actionErrorMessage } from '../franchise-utils';

const KEY = ['franchise', 'fulfillment', 'act-template'] as const;

/** Пометка формы акта: примерная / утверждена заказчиком. */
export function ActFormBadge({ sample }: { sample: boolean }) {
  const t = useMessages().fg.act;
  return (
    <StatusBadge
      label={sample ? t.sampleBadge : t.officialBadge}
      tone={sample ? 'warning' : 'success'}
    />
  );
}

function Editor({ tpl, canManage }: { tpl: TransferActTemplateView; canManage: boolean }) {
  const t = useMessages().fg.act;
  const qc = useQueryClient();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [content, setContent] = useState(tpl.content);
  const [signature, setSignature] = useState(tpl.signatureLabel ?? '');
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const dirty = content !== tpl.content || signature !== (tpl.signatureLabel ?? '');
  const emptyContent = content.trim() === '';
  const unknown = useMemo(() => {
    const known = new Set<string>(tpl.placeholders.map((p) => p.key));
    const found = new Set<string>();
    for (const m of content.matchAll(/\{\{\s*([a-zA-Z.]+)\s*\}\}/g)) {
      const key = m[1];
      if (key && !known.has(key)) found.add(key);
    }
    return [...found];
  }, [content, tpl.placeholders]);
  const hasUnknown = unknown.length > 0;
  const saveBlocker = !dirty
    ? t.noChanges
    : emptyContent
      ? t.contentEmptyHint
      : hasUnknown
        ? t.unknownHint
        : null;
  const save = useMutation({
    mutationFn: () =>
      franchiseLaunchApi.saveActTemplate({
        content,
        ...(signature.trim() ? { signatureLabel: signature.trim() } : {}),
        ...(comment.trim() ? { comment: comment.trim() } : {}),
      }),
    onSuccess: (saved) => {
      toast.success(t.saved);
      qc.setQueryData(KEY, saved);
      setComment('');
    },
    onError: (e) => setError(actionErrorMessage(e, t.loadError)),
  });
  const approval = useMutation({
    mutationFn: (isOfficial: boolean) => franchiseLaunchApi.setActTemplateApproval(isOfficial),
    onSuccess: (saved) => {
      toast.success(t.approvalSaved);
      qc.setQueryData(KEY, saved);
    },
    onError: (e) => setError(actionErrorMessage(e, t.loadError)),
  });
  const insert = (text: string) => {
    const el = ref.current;
    if (!el) return setContent((c) => `${c}${text}`);
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? start;
    const next = content.slice(0, start) + text + content.slice(end);
    setContent(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + text.length, start + text.length);
    });
  };
  return (
    <div className="space-y-4">
      <div
        role="status"
        className={
          tpl.isOfficial
            ? 'rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900'
            : 'rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900'
        }
        data-testid="act-sample-banner"
      >
        {tpl.isOfficial ? (
          t.officialBanner
        ) : (
          <>
            <strong>{t.sampleBanner}</strong> {t.sampleBannerHint}
          </>
        )}{' '}
        <span className="tabular-nums">{t.currentVersion(tpl.currentVersion)}</span>
      </div>
      <section
        className="surface flex flex-wrap items-center gap-x-4 gap-y-2 p-4"
        aria-label={t.approvalTitle}
        data-testid="act-approval"
      >
        <h2 className="text-sm font-semibold">{t.approvalTitle}</h2>
        <p className="min-w-0 flex-1 basis-64 text-xs text-muted-foreground">{t.approvalText}</p>
        <ActFormBadge sample={!tpl.isOfficial} />
        {canManage ? (
          <div>
            <ConfirmDialog
              title={tpl.isOfficial ? t.unapproveTitle : t.approveTitle}
              description={tpl.isOfficial ? t.unapproveConfirmText : t.approveConfirmText}
              confirmLabel={tpl.isOfficial ? t.unapprove : t.approve}
              onConfirm={async () => {
                setError(null);
                try {
                  await approval.mutateAsync(!tpl.isOfficial);
                } catch {
                  // ошибка показана выше
                }
              }}
              trigger={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={approval.isPending || dirty}
                  data-testid="act-approval-toggle"
                >
                  {tpl.isOfficial ? t.unapprove : t.approve}
                </Button>
              }
            />
            {dirty ? <p className="mt-1 text-xs text-muted-foreground">{t.saveFirst}</p> : null}
          </div>
        ) : null}
      </section>
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive" data-testid="act-error">
          {error}
        </p>
      ) : null}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="surface space-y-3 p-4 sm:p-5" aria-label={t.pageTitle}>
          <div className="space-y-1.5">
            <Label htmlFor="act-content">{t.content}</Label>
            <Textarea
              id="act-content"
              ref={ref}
              rows={16}
              value={content}
              readOnly={!canManage}
              aria-invalid={(touched && emptyContent) || hasUnknown}
              aria-describedby="act-content-hint act-content-unknown"
              className="font-mono text-xs"
              onChange={(e) => setContent(e.target.value)}
              onBlur={() => setTouched(true)}
            />
            <p id="act-content-hint" className="text-xs text-muted-foreground">
              {t.contentHint}
            </p>
            <div id="act-content-unknown">
              {hasUnknown ? (
                <p
                  role="alert"
                  className="text-xs font-medium text-destructive"
                  data-testid="act-unknown-placeholders"
                >
                  {t.unknownPlaceholders(unknown.map((k) => `{{${k}}}`).join(', '))}
                </p>
              ) : null}
            </div>
            {touched && emptyContent ? (
              <p role="alert" className="text-xs font-medium text-destructive">
                {t.contentRequired}
              </p>
            ) : null}
          </div>
          <div className="grid items-start gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="act-signature">{t.signatureLabel}</Label>
              <Input
                id="act-signature"
                value={signature}
                readOnly={!canManage}
                maxLength={200}
                placeholder={t.signaturePlaceholder}
                aria-describedby="act-signature-hint"
                onChange={(e) => setSignature(e.target.value)}
              />
              <p id="act-signature-hint" className="text-xs text-muted-foreground">
                {t.signatureHint}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="act-comment">{t.comment}</Label>
              <Input
                id="act-comment"
                value={comment}
                readOnly={!canManage}
                maxLength={500}
                placeholder={t.commentPlaceholder}
                aria-describedby="act-comment-hint"
                onChange={(e) => setComment(e.target.value)}
              />
              <p id="act-comment-hint" className="text-xs text-muted-foreground">
                {t.commentHint}
              </p>
            </div>
          </div>
          {canManage ? (
            <div className="space-y-1.5">
              <Button
                type="button"
                disabled={saveBlocker !== null || save.isPending}
                aria-describedby="act-save-hint"
                onClick={() => {
                  setError(null);
                  save.mutate();
                }}
                data-testid="act-template-save"
              >
                {t.save}
              </Button>
              <p
                id="act-save-hint"
                className="text-xs text-muted-foreground"
                data-testid="act-save-hint"
              >
                {saveBlocker ?? ''}
              </p>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground" role="note">
              {t.readOnly}
            </p>
          )}
        </section>
        <aside className="space-y-4">
          <section className="surface space-y-2 p-4" aria-label={t.placeholders}>
            <h2 className="text-sm font-semibold">{t.placeholders}</h2>
            <ul className="space-y-1" data-testid="act-placeholders">
              {tpl.placeholders.map((p) => (
                <li key={p.key} className="flex items-start justify-between gap-2 text-xs">
                  <span className="min-w-0">
                    <code className="font-mono break-all">{`{{${p.key}}}`}</code>
                    <span className="block text-muted-foreground">{p.label}</span>
                  </span>
                  {canManage ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 shrink-0 px-2"
                      aria-label={t.insert(p.key)}
                      onClick={() => insert(`{{${p.key}}}`)}
                    >
                      {t.insertButton}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
            <h3 className="pt-2 text-sm font-semibold">{t.markers}</h3>
            <ul className="space-y-1">
              {tpl.markers.map((mk) => (
                <li key={mk.marker} className="flex items-start justify-between gap-2 text-xs">
                  <span className="min-w-0">
                    <code className="font-mono break-all">{mk.marker}</code>
                    <span className="block text-muted-foreground">{mk.label}</span>
                  </span>
                  {canManage ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 shrink-0 px-2"
                      aria-label={t.insert(mk.marker)}
                      onClick={() => insert(mk.marker)}
                    >
                      {t.insertButton}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
      <section className="surface space-y-2 p-4 sm:p-5" aria-label={t.versions}>
        <h2 className="text-base font-semibold">{t.versions}</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="act-versions">
            <caption className="sr-only">{t.versions}</caption>
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1 pr-3">
                  {t.version}
                </th>
                <th scope="col" className="py-1 pr-3">
                  {t.created}
                </th>
                <th scope="col" className="py-1 pr-3">
                  {t.author}
                </th>
                <th scope="col" className="py-1">
                  {t.comment}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {tpl.versions.map((v) => (
                <tr key={v.version}>
                  <td className="py-1.5 pr-3 tabular-nums">v{v.version}</td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">{formatDateTime(v.createdAt)}</td>
                  <td className="py-1.5 pr-3">{v.createdByName ?? '—'}</td>
                  <td className="py-1.5 break-words">{v.comment ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

/** Страница настроек: шаблон акта передачи (ТЗ 2.5.17; Q-FR-09, Q-FR-25). Редактирует сеть. */
export function ActTemplateEditor() {
  const t = useMessages().fg.act;
  const { canNetwork } = useAuth();
  const canManage = canNetwork(PERMISSIONS.FRANCHISE_FULFILLMENT_MANAGE);
  const query = useQuery({ queryKey: KEY, queryFn: franchiseLaunchApi.actTemplate });
  return (
    <div className="space-y-4">
      <PageHeader title={t.pageTitle} description={t.pageDescription} />
      {query.isLoading ? <LoadingSkeleton variant="card" /> : null}
      {query.isError ? (
        <ErrorState error={query.error} title={t.loadError} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data ? (
        <Editor key={query.data.currentVersion} tpl={query.data} canManage={canManage} />
      ) : null}
    </div>
  );
}
