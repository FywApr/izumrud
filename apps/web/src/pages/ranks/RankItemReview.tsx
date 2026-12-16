import type { RankApplicationDetail, RankDocumentPreview, RankItemView } from '@izumrud/shared';
import { useMutation } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { FormField } from '@/components/common/FormField';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { toApiError } from '@/shared/api/errors';
import { ranksApi, type RankDecisionInput } from '@/shared/api/ranks-api';
import { useMessages } from '@/shared/i18n';
import { RankDecisionForm } from './RankDecisionForm';
import { RankDocumentLinks } from './RankDocumentLinks';
import { RankOutcomeBadge } from './rank-ui';
import {
  ITEM_FIELD_KEYS,
  diffFields,
  isTemplateMissing,
  missingFieldsMessage,
  rankDate,
} from './rank-logic';

function systemValue(item: RankItemView, key: (typeof ITEM_FIELD_KEYS)[number]): string {
  switch (key) {
    case 'child.fullName':
      return item.childFullName;
    case 'child.birthDate':
      return rankDate(item.birthDate);
    case 'rank.competition':
      return item.competitionName ?? '';
    case 'rank.competitionDate':
      return item.competitionDate ? rankDate(item.competitionDate) : '';
    case 'rank.result':
      return item.result ?? '';
    case 'rank.requested':
      return item.requestedRank ?? '';
    case 'rank.notes':
      return item.notes ?? '';
  }
}

interface Props {
  application: RankApplicationDetail;
  item: RankItemView;
  /** Несохранённые реквизиты уровня заявки (учитываются в предпросмотре). */
  applicationDiff: Record<string, string>;
  /** Сохраняет реквизиты заявки перед формированием, чтобы документы использовали их. */
  saveApplicationFields: () => Promise<unknown>;
  canOpenTemplates: boolean;
  onChanged: (detail: RankApplicationDetail) => void;
}

/** Позиция заявки: данные, ручные поля документов, предпросмотр, формирование, решение. */
export function RankItemReview({
  application,
  item,
  applicationDiff,
  saveApplicationFields,
  canOpenTemplates,
  onChanged,
}: Props) {
  const m = useMessages().ranks;
  const r = m.review;
  const { actions } = application;
  const saved = item.overrides as Record<string, string | undefined>;
  const [fields, setFields] = useState<Record<string, string>>(() =>
    Object.fromEntries(ITEM_FIELD_KEYS.map((k) => [k, saved[k] ?? ''])),
  );
  const itemDiff = diffFields(fields, saved);
  const [preview, setPreview] = useState<RankDocumentPreview | null>(null);
  const [panel, setPanel] = useState<'templateMissing' | 'missingFields' | null>(null);
  const [panelMessage, setPanelMessage] = useState('');

  const previewMutation = useMutation({
    mutationFn: () =>
      ranksApi.preview(application.id, item.id, { ...applicationDiff, ...itemDiff }),
    onSuccess: setPreview,
    onError: (e) => {
      if (isTemplateMissing(e)) {
        setPanel('templateMissing');
        setPanelMessage(toApiError(e).message);
      } else toast.error(toApiError(e).message);
    },
  });
  const generate = useMutation({
    mutationFn: async (allowMissing: boolean) => {
      if (Object.keys(applicationDiff).length) await saveApplicationFields();
      return ranksApi.generate(application.id, item.id, {
        fields: itemDiff,
        ...(allowMissing ? { allowMissing: true } : {}),
      });
    },
    onSuccess: (detail) => {
      setPanel(null);
      toast.success(r.generated);
      onChanged(detail);
    },
    onError: (e) => {
      if (isTemplateMissing(e)) {
        setPanel('templateMissing');
        setPanelMessage(toApiError(e).message);
        return;
      }
      const missing = missingFieldsMessage(e);
      if (missing) {
        setPanel('missingFields');
        setPanelMessage(missing);
        return;
      }
      setPanel(null);
      toast.error(toApiError(e).message);
    },
  });
  const decide = (input: RankDecisionInput) =>
    ranksApi.decide(application.id, item.id, input).then((detail) => {
      toast.success(m.decision.saved);
      onChanged(detail);
    });
  const hasDocs = Boolean(item.applicationDocument && item.petitionDocument);

  return (
    <li className="surface space-y-4 p-4" aria-label={item.childFullName}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium break-words">{item.childFullName}</p>
          <p className="text-xs text-muted-foreground">
            {item.childCode} · {m.form.birthDate}: {rankDate(item.birthDate)}
          </p>
        </div>
        <RankOutcomeBadge outcome={item.outcome} />
      </div>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <Info label={m.form.competition} value={item.competitionName} />
        <Info
          label={m.form.competitionDate}
          value={item.competitionDate ? rankDate(item.competitionDate) : null}
        />
        <Info label={m.form.result} value={item.result} />
        <Info label={m.form.requestedRank} value={item.requestedRank} />
        <Info label={m.form.notes} value={item.notes} wide />
      </dl>

      {item.outcome !== 'PENDING' ? (
        <dl className="grid gap-x-6 gap-y-2 rounded-xl bg-muted/40 p-3 text-sm sm:grid-cols-2">
          {item.outcome === 'RANK_ASSIGNED' ? (
            <>
              <Info label={m.decision.assignedRank} value={item.assignedRank} />
              <Info
                label={m.detail.decidedOn}
                value={item.decidedOn ? rankDate(item.decidedOn) : null}
              />
            </>
          ) : null}
          <Info label={m.detail.comment} value={item.decisionComment} wide />
        </dl>
      ) : null}

      {actions.editOverrides ? (
        <fieldset className="space-y-3 rounded-xl border p-3">
          <legend className="px-1 text-sm font-semibold">{r.childFields}</legend>
          <p className="text-xs text-muted-foreground">{r.fieldsHint}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {ITEM_FIELD_KEYS.map((key) => (
              <FormField
                key={key}
                label={m.fields[key]}
                className={key === 'rank.notes' ? 'sm:col-span-2' : undefined}
              >
                {key === 'rank.notes' ? (
                  <Textarea
                    rows={2}
                    maxLength={2000}
                    value={fields[key]}
                    placeholder={systemValue(item, key)}
                    onChange={(e) => setFields((f) => ({ ...f, [key]: e.target.value }))}
                  />
                ) : (
                  <Input
                    maxLength={300}
                    value={fields[key]}
                    placeholder={systemValue(item, key)}
                    onChange={(e) => setFields((f) => ({ ...f, [key]: e.target.value }))}
                  />
                )}
              </FormField>
            ))}
          </div>
        </fieldset>
      ) : null}

      {actions.generateDocuments || hasDocs ? (
        <div className="space-y-2">
          <RankDocumentLinks
            applicationId={application.id}
            itemId={item.id}
            kind="application"
            doc={item.applicationDocument}
          />
          <RankDocumentLinks
            applicationId={application.id}
            itemId={item.id}
            kind="petition"
            doc={item.petitionDocument}
          />
        </div>
      ) : null}

      {actions.generateDocuments ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={previewMutation.isPending}
            onClick={() => previewMutation.mutate()}
          >
            {r.preview}
          </Button>
          <Button
            type="button"
            disabled={generate.isPending}
            onClick={() => generate.mutate(false)}
          >
            {hasDocs ? r.regenerate : r.generate}
          </Button>
        </div>
      ) : null}

      {panel === 'templateMissing' ? (
        <div
          role="alert"
          className="space-y-1 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          <p className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="size-4" aria-hidden />
            {r.templateMissingTitle}
          </p>
          <p>{panelMessage}</p>
          <p>{r.templateMissingHint}</p>
          {canOpenTemplates ? (
            <Link to="/settings/templates" className="font-medium text-primary underline">
              {r.templatesLink}
            </Link>
          ) : (
            <p>{r.templatesNoAccess}</p>
          )}
        </div>
      ) : null}
      {panel === 'missingFields' ? (
        <div
          role="alert"
          className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          <p className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="size-4" aria-hidden />
            {r.missingTitle}
          </p>
          <p>{panelMessage}</p>
          <p>{r.missingHint}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={generate.isPending}
            onClick={() => generate.mutate(true)}
          >
            {r.generateAllowMissing}
          </Button>
        </div>
      ) : null}

      {actions.decide && item.outcome === 'PENDING' ? (
        <RankDecisionForm item={item} onSubmit={decide} />
      ) : null}

      <Dialog open={preview !== null} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{r.previewTitle}</DialogTitle>
            <DialogDescription>{item.childFullName}</DialogDescription>
          </DialogHeader>
          {preview
            ? (
                [
                  [r.previewApplication, preview.application],
                  [r.previewPetition, preview.petition],
                ] as const
              ).map(([title, doc]) => (
                <section key={title} className="space-y-2">
                  <h3 className="text-sm font-semibold">{title}</h3>
                  {doc.missing.length ? (
                    <p className="text-xs text-amber-800">
                      {r.previewMissing}: {doc.missing.join(', ')}
                    </p>
                  ) : null}
                  <pre className="rounded-lg border bg-muted/30 p-3 text-sm whitespace-pre-wrap break-words font-sans">
                    {doc.content}
                  </pre>
                </section>
              ))
            : null}
        </DialogContent>
      </Dialog>
    </li>
  );
}

function Info({ label, value, wide }: { label: string; value: string | null; wide?: boolean }) {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{value?.trim() ? value : '—'}</dd>
    </div>
  );
}
