import { DateField } from '@/components/common/DateField';
import {
  CHECKLIST_LIMITS,
  CHECKLIST_VERDICTS,
  MAX_UPLOAD_BYTES,
  type ChecklistVerdict,
} from '@izumrud/shared';
import { Camera, PenLine } from 'lucide-react';
import { useRef, useState } from 'react';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { RunDetail, RunFileView, RunItemView, RunKind } from '@/shared/api/checklists-api';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { VERDICT_TONE } from './checklist-utils';
import { FindingsBlock } from './FindingsBlock';
import { RunFileThumb } from './RunFileBits';
import { SignaturePad } from './SignaturePad';
import { useRunMutations } from './use-run-mutations';

const MAX_PHOTOS = 10;

/**
 * Пункт прохождения: поле ответа по типу (ТЗ 2.5.8), в аудите — результат «соответствует / не соответствует /
 * не применимо» и замечания. Ответ сохраняется сразу (полная замена значения), ошибки сервера — рядом с пунктом.
 */
export function RunItemCard({
  kind,
  run,
  item,
  canEdit,
  issues,
  onChanged,
}: {
  kind: RunKind;
  run: RunDetail;
  item: RunItemView;
  canEdit: boolean;
  /** Сообщения сервера о незаполненном пункте при завершении. */
  issues: string[];
  onChanged: (itemId: string) => void;
}) {
  const m = useMessages().cl;
  const t = m.item;
  const audit = kind === 'AUDIT';
  const answer = item.answer;
  const { saveAnswer, upload, removeFile } = useRunMutations(kind, run.id, () =>
    onChanged(item.id),
  );
  const busy = saveAnswer.isPending || upload.isPending || removeFile.isPending;
  const [text, setText] = useState(answer?.valueText ?? '');
  const [comment, setComment] = useState(answer?.comment ?? '');
  const [localError, setLocalError] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);

  // Серверное значение обновилось (после сохранения или перезагрузки) — поле показывает его.
  const [syncedText, setSyncedText] = useState(answer?.valueText ?? '');
  if ((answer?.valueText ?? '') !== syncedText) {
    setSyncedText(answer?.valueText ?? '');
    setText(answer?.valueText ?? '');
  }
  const [syncedComment, setSyncedComment] = useState(answer?.comment ?? '');
  if ((answer?.comment ?? '') !== syncedComment) {
    setSyncedComment(answer?.comment ?? '');
    setComment(answer?.comment ?? '');
  }

  const itemFiles: RunFileView[] = run.files.filter((f) => f.itemId === item.id);
  const photos = itemFiles.filter((f) => f.kind === 'PHOTO');
  const signatureFile = itemFiles.find((f) => f.kind === 'SIGNATURE');
  const sig = answer?.signature ?? null;
  const itemFindings = run.findings.filter((f) => f.itemId === item.id);
  const error = saveAnswer.error ?? upload.error ?? removeFile.error;
  const titleId = `item-title-${item.id}`;

  const save = (patch: Parameters<typeof saveAnswer.mutate>[0]['patch']) => {
    setLocalError(null);
    saveAnswer.mutate({ itemId: item.id, current: answer, patch });
  };

  function pickPhoto(file: File | undefined) {
    setLocalError(null);
    if (!file) return;
    if (!file.type.startsWith('image/')) return setLocalError(t.photoType);
    if (file.size > MAX_UPLOAD_BYTES) return setLocalError(t.fileTooBig);
    upload.mutate({ file, kind: 'PHOTO', itemId: item.id });
  }

  const readOnly = !canEdit;
  const fieldId = `item-field-${item.id}`;

  let control: React.ReactNode = null;
  switch (item.answerType) {
    case 'CHECKBOX':
      if (audit) break; // в аудите результат задаёт «соответствует / не соответствует»
      control = readOnly ? (
        <p className="text-sm">{answer?.valueBool ? t.done : t.notDone}</p>
      ) : (
        <div className="flex items-center gap-3">
          <Checkbox
            id={fieldId}
            checked={answer?.valueBool === true}
            disabled={busy}
            aria-labelledby={titleId}
            onCheckedChange={(v) => save({ valueBool: v === true })}
            className="size-6"
          />
          <Label htmlFor={fieldId} className="text-base">
            {t.done}
          </Label>
        </div>
      );
      break;
    case 'TEXT':
      control = readOnly ? (
        <p className="text-sm break-words whitespace-pre-wrap">{answer?.valueText ?? t.empty}</p>
      ) : (
        <Input
          id={fieldId}
          value={text}
          maxLength={CHECKLIST_LIMITS.textLength}
          disabled={busy}
          aria-labelledby={titleId}
          className="h-11 text-base"
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            if (text.trim() !== (answer?.valueText ?? '')) save({ valueText: text.trim() || null });
          }}
        />
      );
      break;
    case 'COMMENT':
      control = readOnly ? (
        <p className="text-sm break-words whitespace-pre-wrap">{answer?.comment ?? t.empty}</p>
      ) : (
        <Textarea
          id={fieldId}
          value={comment}
          rows={3}
          maxLength={CHECKLIST_LIMITS.textLength}
          disabled={busy}
          aria-labelledby={titleId}
          className="text-base"
          onChange={(e) => setComment(e.target.value)}
          onBlur={() => {
            if (comment.trim() !== (answer?.comment ?? ''))
              save({ comment: comment.trim() || null });
          }}
        />
      );
      break;
    case 'DATE':
      control = readOnly ? (
        <p className="text-sm">{answer?.valueDate ? formatDate(answer.valueDate) : t.empty}</p>
      ) : (
        <DateField
          clearable
          id={fieldId}
          value={answer?.valueDate ?? ''}
          disabled={busy}
          aria-labelledby={titleId}
          className="h-11 w-full text-base sm:w-56"
          onChange={(v) => save({ valueDate: v || null })}
        />
      );
      break;
    case 'SELECT':
      control = readOnly ? (
        <p className="text-sm">{answer?.valueOption ?? t.empty}</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={answer?.valueOption ?? ''}
            disabled={busy}
            onValueChange={(v) => save({ valueOption: v })}
          >
            <SelectTrigger
              id={fieldId}
              aria-labelledby={titleId}
              className="h-11 w-full text-base sm:w-72"
            >
              <SelectValue placeholder={t.selectPlaceholder} />
            </SelectTrigger>
            <SelectContent>
              {item.options.map((o) => (
                <SelectItem key={o} value={o}>
                  {o}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {answer?.valueOption ? (
            <Button
              type="button"
              variant="ghost"
              className="h-10"
              disabled={busy}
              onClick={() => save({ valueOption: null })}
            >
              {t.clear}
            </Button>
          ) : null}
        </div>
      );
      break;
    case 'PHOTO':
      control = (
        <div className="space-y-2">
          {photos.length > 0 ? (
            <ul className="flex flex-wrap gap-2" aria-label={t.photos}>
              {photos.map((f) => (
                <RunFileThumb
                  key={f.id}
                  kind={kind}
                  runId={run.id}
                  file={f}
                  {...(canEdit
                    ? { onRemove: () => removeFile.mutate(f.id), removing: removeFile.isPending }
                    : {})}
                />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t.noPhotos}</p>
          )}
          {canEdit ? (
            <>
              <Button
                type="button"
                variant="outline"
                className="h-11 w-full sm:w-auto"
                disabled={busy || photos.length >= MAX_PHOTOS}
                onClick={() => photoInput.current?.click()}
              >
                <Camera aria-hidden />
                {upload.isPending ? t.uploading : t.addPhoto}
              </Button>
              <input
                ref={photoInput}
                type="file"
                accept="image/*"
                className="sr-only"
                tabIndex={-1}
                aria-label={`${t.photoInput}: ${item.title}`}
                data-testid={`photo-input-${item.id}`}
                onChange={(e) => {
                  pickPhoto(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </>
          ) : null}
        </div>
      );
      break;
    case 'SIGNATURE':
      control = (
        <div className="space-y-2">
          {sig ? (
            <div className="space-y-2" data-testid="signature-state">
              <p className="text-sm">
                {sig.kind === 'ACKNOWLEDGEMENT' ? t.signedAck : t.signedDrawn}
                {sig.signedBy ? `: ${sig.signedBy.fullName}` : ''}
                {sig.signedAt ? `, ${formatDateTime(sig.signedAt)}` : ''}
              </p>
              {sig.kind === 'DRAWN_IMAGE' && signatureFile ? (
                <ul className="flex flex-wrap gap-2" aria-label={t.signatureImage}>
                  <RunFileThumb kind={kind} runId={run.id} file={signatureFile} />
                </ul>
              ) : null}
              {canEdit ? (
                <Button
                  type="button"
                  variant="outline"
                  className="h-10"
                  disabled={busy}
                  onClick={() =>
                    sig.kind === 'ACKNOWLEDGEMENT'
                      ? save({ signature: null })
                      : signatureFile && removeFile.mutate(signatureFile.id)
                  }
                >
                  {t.removeSignature}
                </Button>
              ) : null}
            </div>
          ) : canEdit ? (
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <Checkbox
                  id={fieldId}
                  checked={false}
                  disabled={busy}
                  aria-labelledby={titleId}
                  className="size-6"
                  onCheckedChange={(v) => v === true && save({ signature: 'ACKNOWLEDGEMENT' })}
                />
                <Label htmlFor={fieldId} className="text-base">
                  {t.acknowledge}
                </Label>
              </div>
              {drawing ? (
                <SignaturePad
                  saving={upload.isPending}
                  onCancel={() => setDrawing(false)}
                  onSave={(file) =>
                    upload.mutate(
                      { file, kind: 'SIGNATURE', itemId: item.id },
                      { onSuccess: () => setDrawing(false) },
                    )
                  }
                />
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 w-full sm:w-auto"
                  disabled={busy}
                  onClick={() => setDrawing(true)}
                >
                  <PenLine aria-hidden />
                  {t.drawSignature}
                </Button>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t.notSigned}</p>
          )}
          <p className="text-xs text-muted-foreground">{run.signatureNotice}</p>
        </div>
      );
      break;
  }

  const verdict = answer?.verdict ?? null;
  const needsFinding = audit && verdict === 'FAIL' && itemFindings.length === 0;

  return (
    <li
      id={`item-${item.id}`}
      tabIndex={-1}
      data-testid="run-item"
      className="scroll-mt-20 space-y-3 rounded-xl border bg-card p-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      aria-labelledby={titleId}
    >
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id={titleId} className="text-base font-medium break-words">
            {item.title}
            {item.required ? (
              <>
                <span aria-hidden className="text-destructive">
                  {' '}
                  *
                </span>
                <span className="sr-only"> ({t.required})</span>
              </>
            ) : null}
          </h3>
          {audit && verdict ? (
            <StatusBadge label={m.verdicts[verdict]} tone={VERDICT_TONE[verdict]} />
          ) : null}
        </div>
        {item.description ? (
          <p className="text-sm break-words text-muted-foreground">{item.description}</p>
        ) : null}
      </div>

      {audit ? (
        readOnly ? (
          <p className="text-sm">
            {t.verdict}: {verdict ? m.verdicts[verdict] : t.empty}
          </p>
        ) : (
          <fieldset className="space-y-2" disabled={busy}>
            <legend className="sr-only">{`${t.verdict}: ${item.title}`}</legend>
            <RadioGroup
              value={verdict ?? ''}
              onValueChange={(v) => save({ verdict: v as ChecklistVerdict })}
              className="grid-cols-1 gap-2 sm:grid-cols-3"
              aria-label={`${t.verdict}: ${item.title}`}
            >
              {CHECKLIST_VERDICTS.map((v) => (
                <Label
                  key={v}
                  htmlFor={`${fieldId}-${v}`}
                  className="min-h-11 cursor-pointer gap-3 rounded-lg border px-3 text-base has-data-checked:border-primary has-data-checked:bg-accent"
                >
                  <RadioGroupItem id={`${fieldId}-${v}`} value={v} />
                  {m.verdicts[v]}
                </Label>
              ))}
            </RadioGroup>
          </fieldset>
        )
      ) : null}

      {control}

      {audit && item.answerType !== 'COMMENT' ? (
        readOnly ? (
          answer?.comment ? (
            <p className="text-sm break-words whitespace-pre-wrap text-muted-foreground">
              {t.comment}: {answer.comment}
            </p>
          ) : null
        ) : (
          <div className="space-y-1">
            <Label htmlFor={`${fieldId}-comment`} className="text-sm">
              {t.comment}
            </Label>
            <Textarea
              id={`${fieldId}-comment`}
              value={comment}
              rows={2}
              maxLength={CHECKLIST_LIMITS.textLength}
              disabled={busy}
              onChange={(e) => setComment(e.target.value)}
              onBlur={() => {
                if (comment.trim() !== (answer?.comment ?? ''))
                  save({ comment: comment.trim() || null });
              }}
            />
          </div>
        )
      ) : null}

      {audit && (verdict === 'FAIL' || itemFindings.length > 0) ? (
        <div className="space-y-2 border-t pt-3">
          <h4 className="text-sm font-medium">{m.findings.title}</h4>
          {needsFinding ? (
            <p className="text-sm text-amber-800" data-testid="finding-required">
              {m.findings.required}
            </p>
          ) : null}
          <FindingsBlock
            runId={run.id}
            itemId={item.id}
            findings={run.findings}
            files={run.files}
            canEdit={canEdit}
            completed={run.status === 'COMPLETED'}
          />
        </div>
      ) : null}

      {issues.length > 0 ? (
        <ul role="alert" className="space-y-1 text-sm font-medium text-destructive">
          {issues.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      ) : null}
      {localError || error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {localError ?? actionErrorMessage(error, t.saveError)}
        </p>
      ) : null}
      {answer && !readOnly ? (
        <p className="text-xs text-muted-foreground">
          {t.savedBy}: {answer.answeredBy?.fullName ?? '—'}, {formatDateTime(answer.answeredAt)}
        </p>
      ) : null}
    </li>
  );
}
