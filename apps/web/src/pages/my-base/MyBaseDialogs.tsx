import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  CONTACT_TYPES,
  CONTACT_TYPE_LABELS,
  CRM_EVENT_STATUS_LABELS,
  type ChildDetail,
  type ClientWorkEventActionResult,
  type MyBaseEventView,
  type NpsResponseView,
  type TaskDetail,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { CreateTaskDialog } from '@/components/care/CreateTaskDialog';
import { WorkStatusChip } from '@/components/care/WorkStatusChip';
import { ControlledDateTimeField } from '@/components/common/ControlledDateMonth';
import { FormField } from '@/components/common/FormField';
import { StatusBadge } from '@/components/common/StatusBadge';
import { EVENT_TONE, crmErrorMessage } from '@/components/crm/crm-ui';
import { Button } from '@/components/ui/button';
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
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { clientWorkApi, workStatusesApi } from '@/shared/api/care-api';
import { childrenApi } from '@/shared/api/children-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { crmQueryKeys, newRequestKey } from '@/shared/api/integrations-api';
import { myBaseApi, myBaseKeys } from '@/shared/api/my-base-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import {
  almatyLocalToIso,
  contactSchema,
  fill,
  nowLocalAlmaty,
  npsSchema,
  type ContactValues,
  type NpsValues,
} from './my-base-logic';

export interface ChildRef {
  id: string;
  fullName: string;
}

/** Обновить «Мою базу» и данные карточки ребёнка после действия. */
function useRefresh() {
  const queryClient = useQueryClient();
  return (childId: string) => {
    void queryClient.invalidateQueries({ queryKey: myBaseKeys.all });
    void queryClient.invalidateQueries({ queryKey: ['children', childId] });
  };
}

const ERROR_TEXT = 'text-sm text-destructive';

/**
 * «Отметить контакт» (POST /children/:id/contacts) или «Выполнить» событие
 * (POST /client-work/events/:id/complete): результат, автор (сервер), следующее действие и дата.
 */
export function ContactDialog({
  child,
  event,
  onClose,
}: {
  child: ChildRef;
  /** Если передано — закрывает событие результатом контакта. */
  event?: MyBaseEventView;
  onClose: () => void;
}) {
  const messages = useMessages();
  const m = messages.mb.contact;
  const refresh = useRefresh();
  const formId = useId();
  const form = useForm<ContactValues>({
    resolver: zodResolver(contactSchema(m)),
    defaultValues: {
      type: 'CALL',
      contactedAt: nowLocalAlmaty(),
      result: '',
      nextAction: '',
      nextActionAt: '',
      comment: '',
    },
  });
  const mutation = useMutation<unknown, ApiError, ContactValues>({
    mutationFn: async (v) => {
      const body = {
        type: v.type,
        contactedAt: almatyLocalToIso(v.contactedAt),
        result: v.result.trim(),
        ...(v.comment.trim() ? { comment: v.comment.trim() } : {}),
        ...(v.nextAction.trim() ? { nextAction: v.nextAction.trim() } : {}),
        ...(v.nextActionAt ? { nextActionAt: v.nextActionAt } : {}),
      };
      return event ? myBaseApi.complete(event.id, body) : clientWorkApi.addContact(child.id, body);
    },
    onSuccess: () => {
      toast.success(event ? messages.mb.events.completed : m.saved);
      refresh(child.id);
      onClose();
    },
  });
  const errors = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !o && !mutation.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{event ? m.completeTitle : m.title}</DialogTitle>
          <DialogDescription>
            {child.fullName}
            {event ? ` · ${event.typeLabel}` : ''}
          </DialogDescription>
        </DialogHeader>
        <form
          id={formId}
          noValidate
          className="grid min-w-0 gap-3 sm:grid-cols-2"
          onSubmit={form.handleSubmit((v) => mutation.mutate(v))}
        >
          <Controller
            control={form.control}
            name="type"
            render={({ field }) => (
              <div className="space-y-1.5">
                <Label htmlFor={`${formId}-type`}>{m.type}</Label>
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id={`${formId}-type`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CONTACT_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {CONTACT_TYPE_LABELS[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          />
          <FormField label={m.contactedAt} error={errors.contactedAt} required>
            <ControlledDateTimeField
              control={form.control}
              name="contactedAt"
              timeLabel={`${m.contactedAt}: ${messages.common.dateField.time.toLowerCase()}`}
            />
          </FormField>
          <FormField label={m.result} error={errors.result} required className="sm:col-span-2">
            <Input placeholder={m.resultPlaceholder} {...form.register('result')} />
          </FormField>
          <FormField label={m.nextAction} error={errors.nextAction}>
            <Input {...form.register('nextAction')} />
          </FormField>
          <FormField label={m.nextActionAt} error={errors.nextActionAt}>
            <ControlledDateField control={form.control} name="nextActionAt" />
          </FormField>
          <FormField label={m.comment} error={errors.comment} className="sm:col-span-2">
            <Textarea rows={2} {...form.register('comment')} />
          </FormField>
          {mutation.isError ? (
            <p role="alert" className={`${ERROR_TEXT} sm:col-span-2`}>
              {mutation.error.status === 403 ? messages.mb.notAllowed : mutation.error.message}
            </p>
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
            {messages.common.cancel}
          </Button>
          <Button type="submit" form={formId} disabled={mutation.isPending}>
            {mutation.isPending ? m.saving : m.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Комментарий к ребёнку (существующий POST /children/:id/comments). */
export function CommentDialog({ child, onClose }: { child: ChildRef; onClose: () => void }) {
  const messages = useMessages();
  const m = messages.mb.comment;
  const queryClient = useQueryClient();
  const id = useId();
  const [text, setText] = useState('');
  const [touched, setTouched] = useState(false);
  const trimmed = text.trim();
  const error = !trimmed ? m.required : trimmed.length > 2000 ? m.tooLong : null;
  const mutation = useMutation<unknown, ApiError>({
    mutationFn: () => childrenApi.addComment(child.id, trimmed),
    onSuccess: (data) => {
      queryClient.setQueryData(['children', child.id, 'comments'], data);
      toast.success(m.saved);
      onClose();
    },
  });
  const showError = touched && error;
  return (
    <Dialog open onOpenChange={(o) => !o && !mutation.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.title}</DialogTitle>
          <DialogDescription>{child.fullName}</DialogDescription>
        </DialogHeader>
        <form
          id={`${id}-form`}
          noValidate
          className="space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (!error) mutation.mutate();
          }}
        >
          <Label htmlFor={`${id}-text`}>{m.label}</Label>
          <Textarea
            id={`${id}-text`}
            rows={4}
            value={text}
            aria-invalid={showError ? true : undefined}
            aria-describedby={showError ? `${id}-error` : undefined}
            onChange={(e) => setText(e.target.value)}
          />
          {showError ? (
            <p id={`${id}-error`} className={ERROR_TEXT}>
              {error}
            </p>
          ) : null}
          {mutation.isError ? (
            <p role="alert" className={ERROR_TEXT}>
              {mutation.error.status === 403 ? messages.mb.notAllowed : mutation.error.message}
            </p>
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
            {messages.common.cancel}
          </Button>
          <Button type="submit" form={`${id}-form`} disabled={mutation.isPending}>
            {m.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * «Запрос в отдел учёта» (ТЗ 2.4.2): существующая форма создания задачи (POST /tasks), затем —
 * рабочий статус со ссылкой на задачу (POST /children/:id/work-status, taskId). После выполнения
 * задачи сервер создаёт действие «Сообщить результат родителю».
 */
export function AccountingRequestFlow({
  child,
  onClose,
}: {
  child: Pick<ChildDetail, 'id' | 'fullName' | 'branches'>;
  onClose: () => void;
}) {
  const [task, setTask] = useState<TaskDetail | null>(null);
  if (task) return <LinkWorkStatusDialog child={child} task={task} onClose={onClose} />;
  return (
    <CreateTaskDialog
      child={child}
      open
      onOpenChange={(o) => {
        if (!o && !task) onClose();
      }}
      onCreated={setTask}
    />
  );
}

function LinkWorkStatusDialog({
  child,
  task,
  onClose,
}: {
  child: ChildRef;
  task: TaskDetail;
  onClose: () => void;
}) {
  const messages = useMessages();
  const m = messages.mb.accounting;
  const refresh = useRefresh();
  const id = useId();
  const [statusId, setStatusId] = useState('');
  const [reason, setReason] = useState('');
  const [comment, setComment] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const definitions = useQuery({
    queryKey: ['work-statuses', 'active'],
    queryFn: () => workStatusesApi.list(false),
  });
  const definition = (definitions.data ?? []).find((d) => d.id === statusId);
  const reasonMissing = Boolean(definition?.reasonRequired && !reason.trim());
  const commentMissing = Boolean(definition?.commentRequired && !comment.trim());
  const mutation = useMutation<unknown, ApiError>({
    mutationFn: () =>
      clientWorkApi.setWorkStatus(child.id, {
        statusId,
        taskId: task.id,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(comment.trim() ? { comment: comment.trim() } : {}),
      }),
    onSuccess: () => {
      toast.success(m.saved);
      refresh(child.id);
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && !mutation.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{m.statusTitle}</DialogTitle>
          <DialogDescription>
            {fill(m.statusDescription, { number: task.number })}
          </DialogDescription>
        </DialogHeader>
        <form
          id={`${id}-form`}
          noValidate
          className="min-w-0 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setSubmitted(true);
            if (statusId && !reasonMissing && !commentMissing) mutation.mutate();
          }}
        >
          {definitions.isError ? (
            <p role="alert" className={ERROR_TEXT}>
              {toApiError(definitions.error).message}
            </p>
          ) : null}
          {definitions.data?.length === 0 ? (
            <p className="text-sm text-muted-foreground">{m.noStatuses}</p>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-status`}>{m.status}</Label>
            <Select value={statusId} onValueChange={setStatusId}>
              <SelectTrigger
                id={`${id}-status`}
                className="w-full"
                aria-invalid={submitted && !statusId ? true : undefined}
              >
                <SelectValue placeholder={m.statusPlaceholder} />
              </SelectTrigger>
              <SelectContent>
                {(definitions.data ?? []).map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    <WorkStatusChip status={d} className="border-0 bg-transparent p-0" />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {submitted && !statusId ? <p className={ERROR_TEXT}>{m.fieldRequired}</p> : null}
          </div>
          <FormField
            label={m.reason}
            required={definition?.reasonRequired}
            error={submitted && reasonMissing ? m.fieldRequired : undefined}
          >
            <Input maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </FormField>
          <FormField
            label={m.comment}
            required={definition?.commentRequired}
            error={submitted && commentMissing ? m.fieldRequired : undefined}
          >
            <Textarea
              rows={2}
              maxLength={1000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </FormField>
          {mutation.isError ? (
            <p role="alert" className={ERROR_TEXT}>
              {mutation.error.message}
            </p>
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
            {m.skip}
          </Button>
          <Button type="submit" form={`${id}-form`} disabled={mutation.isPending}>
            {m.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * «Поздравить» (позитивный повод) или «NPS-опрос через CRM» (завершённая забота). Статус и сообщение —
 * ровно как вернул сервер: без подключения CRM — «Интеграция не подключена», повод остаётся открытым.
 */
export function EventCrmDialog({
  event,
  kind,
  onClose,
}: {
  event: MyBaseEventView;
  kind: 'congratulate' | 'nps-survey';
  onClose: () => void;
}) {
  const messages = useMessages();
  const m = messages.mb.congratulate;
  const refresh = useRefresh();
  const queryClient = useQueryClient();
  const id = useId();
  // Один ключ идемпотентности на открытие окна: повтор после сетевой ошибки не создаст дубль.
  const [requestKey] = useState(newRequestKey);
  const [comment, setComment] = useState('');
  const tooLong = comment.trim().length > 1000;
  const mutation = useMutation<ClientWorkEventActionResult, ApiError>({
    mutationFn: () => {
      const body = { requestKey, ...(comment.trim() ? { comment: comment.trim() } : {}) };
      return kind === 'congratulate'
        ? myBaseApi.congratulate(event.id, body)
        : myBaseApi.npsSurvey(event.id, body);
    },
    onSuccess: () => {
      refresh(event.child.id);
      void queryClient.invalidateQueries({ queryKey: crmQueryKeys.all });
    },
  });
  const result = mutation.data;
  const title = kind === 'congratulate' ? m.title : messages.mb.npsSurvey.title;
  const description = kind === 'congratulate' ? m.description : messages.mb.npsSurvey.description;
  const crm = result?.event.crmEvent ?? null;
  return (
    <Dialog open onOpenChange={(o) => !o && !mutation.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {event.child.fullName} · {event.typeLabel}. {description}
          </DialogDescription>
        </DialogHeader>
        {result ? (
          <div className="space-y-2" role="status" data-testid="event-crm-result">
            <p className="text-sm font-medium">
              {kind === 'congratulate' ? m.result : messages.mb.npsSurvey.result}
            </p>
            {crm ? (
              <StatusBadge
                label={CRM_EVENT_STATUS_LABELS[crm.status]}
                tone={EVENT_TONE[crm.status]}
              />
            ) : null}
            {result.message ? <p className="text-sm">{result.message}</p> : null}
            {kind === 'congratulate' ? (
              <p className="text-sm text-muted-foreground" data-testid="event-open-state">
                {result.event.status === 'OPEN' ? m.stillOpen : m.closed}
              </p>
            ) : null}
          </div>
        ) : (
          <form
            id={`${id}-form`}
            noValidate
            className="space-y-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!tooLong) mutation.mutate();
            }}
          >
            {kind === 'congratulate' ? (
              <>
                <Label htmlFor={`${id}-comment`}>{m.comment}</Label>
                <Textarea
                  id={`${id}-comment`}
                  rows={3}
                  value={comment}
                  aria-invalid={tooLong || undefined}
                  aria-describedby={tooLong ? `${id}-error` : undefined}
                  onChange={(e) => setComment(e.target.value)}
                />
                {tooLong ? (
                  <p id={`${id}-error`} className={ERROR_TEXT}>
                    {m.commentTooLong}
                  </p>
                ) : null}
              </>
            ) : null}
            {mutation.isError ? (
              <p role="alert" className={ERROR_TEXT}>
                {crmErrorMessage(mutation.error, messages)}
              </p>
            ) : null}
          </form>
        )}
        <DialogFooter>
          {result ? (
            <Button onClick={onClose}>{m.close}</Button>
          ) : (
            <>
              <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
                {messages.common.cancel}
              </Button>
              <Button type="submit" form={`${id}-form`} disabled={mutation.isPending || tooLong}>
                {mutation.isPending ? m.submitting : m.submit}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Ответ NPS 0–10 + комментарий по завершённому событию плановой заботы (POST /children/:id/nps). */
export function NpsDialog({ event, onClose }: { event: MyBaseEventView; onClose: () => void }) {
  const messages = useMessages();
  const m = messages.mb.nps;
  const refresh = useRefresh();
  const id = useId();
  const [requestKey] = useState(newRequestKey);
  const history = useQuery<NpsResponseView[], ApiError>({
    queryKey: myBaseKeys.nps(event.child.id),
    queryFn: () => myBaseApi.listNps(event.child.id),
  });
  const form = useForm<NpsValues, unknown, { score: number; comment: string }>({
    resolver: zodResolver(npsSchema(m)),
    defaultValues: { score: '', comment: '' },
  });
  const mutation = useMutation<NpsResponseView, ApiError, { score: number; comment: string }>({
    mutationFn: (v) =>
      myBaseApi.recordNps(event.child.id, {
        requestKey,
        score: v.score,
        eventId: event.id,
        ...(v.comment ? { comment: v.comment } : {}),
      }),
    onSuccess: () => {
      toast.success(m.saved);
      refresh(event.child.id);
      onClose();
    },
  });
  const errors = form.formState.errors;
  const own = (history.data ?? []).filter((r) => r.eventId === event.id);
  return (
    <Dialog open onOpenChange={(o) => !o && !mutation.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{m.title}</DialogTitle>
          <DialogDescription>
            {event.child.fullName} · {event.typeLabel}. {m.description}
          </DialogDescription>
        </DialogHeader>
        <form
          id={`${id}-form`}
          noValidate
          className="min-w-0 space-y-3"
          onSubmit={form.handleSubmit((v) => mutation.mutate(v))}
        >
          <Controller
            control={form.control}
            name="score"
            render={({ field }) => (
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium">{m.score}</legend>
                <RadioGroup
                  value={field.value}
                  onValueChange={field.onChange}
                  aria-label={m.score}
                  aria-invalid={errors.score ? true : undefined}
                  aria-describedby={errors.score ? `${id}-score-error` : undefined}
                  className="grid grid-cols-6 gap-1.5 sm:grid-cols-11"
                  data-testid="nps-scores"
                >
                  {Array.from({ length: 11 }, (_, n) => (
                    <label
                      key={n}
                      className="flex cursor-pointer flex-col items-center gap-1 rounded-md border p-1.5 text-sm has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/10"
                    >
                      <RadioGroupItem value={String(n)} aria-label={String(n)} />
                      <span aria-hidden className="tabular-nums">
                        {n}
                      </span>
                    </label>
                  ))}
                </RadioGroup>
                {errors.score ? (
                  <p id={`${id}-score-error`} className={ERROR_TEXT}>
                    {errors.score.message}
                  </p>
                ) : null}
              </fieldset>
            )}
          />
          <FormField label={m.comment} error={errors.comment}>
            <Textarea rows={3} {...form.register('comment')} />
          </FormField>
          {mutation.isError ? (
            <p role="alert" className={ERROR_TEXT}>
              {mutation.error.status === 403 ? messages.mb.notAllowed : mutation.error.message}
            </p>
          ) : null}
          <section className="space-y-1 text-sm">
            <h3 className="font-medium">{m.history}</h3>
            {own.length === 0 ? (
              <p className="text-muted-foreground">{m.historyEmpty}</p>
            ) : (
              <ul className="space-y-1">
                {own.map((r) => (
                  <li key={r.id} className="break-words">
                    <span className="font-medium">{fill(m.scoreLabel, { score: r.score })}</span>
                    {r.comment ? ` · ${r.comment}` : ''}
                    <span className="block text-xs text-muted-foreground">
                      {formatDateTime(r.recordedAt)} · {r.recordedBy?.fullName ?? '—'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
            {messages.common.cancel}
          </Button>
          <Button type="submit" form={`${id}-form`} disabled={mutation.isPending}>
            {m.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
