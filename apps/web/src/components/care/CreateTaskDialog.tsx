import {
  ACCOUNTING_REQUEST_TYPES,
  ACCOUNTING_REQUEST_TYPE_LABELS,
  CHILD_DOCUMENT_TYPE_LABELS,
  MEDICAL_DOCUMENT_TYPES,
  PERMISSIONS,
  REQUEST_FIELD_ATTACHMENT,
  REQUEST_FIELD_LABELS,
  REQUEST_TYPE_FIELDS,
  TASK_KIND_LABELS,
  type AccountingRequestType,
  type ChildDetail,
  type ChildDocumentType,
  type CreateTaskInput,
  type RequestField,
  type TaskAttachmentKind,
  type TaskDetail,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { Textarea } from '@/components/ui/textarea';
import { tasksApi } from '@/shared/api/care-api';
import { childrenApi } from '@/shared/api/children-api';
import { enrollmentsApi } from '@/shared/api/enrollments-api';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

const GENERAL = 'GENERAL';

/**
 * Создание запроса в отдел учёта или задачи по ребёнку (ТЗ 2.1.29). Доп. поля — только
 * предусмотренные для типа; обязательность проверяет сервер при отправке.
 */
export function CreateTaskDialog({
  child,
  open,
  onOpenChange,
  onCreated,
}: {
  /** Достаточно id, ФИО и филиалов ребёнка (карточка или строка «Моей базы»). */
  child: Pick<ChildDetail, 'id' | 'fullName' | 'branches'>;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Вместо перехода в задачу после создания (например, связать рабочий статус). */
  onCreated?: (task: TaskDetail) => void;
}) {
  const m = useMessages().care;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [type, setType] = useState<string>('SICK_RECALC');
  const [branchId, setBranchId] = useState(child.branches[0]?.id ?? '');
  const [assigneeId, setAssigneeId] = useState<string | null>(null);
  const [files, setFiles] = useState<Partial<Record<TaskAttachmentKind, File | null>>>({});
  const [sickMode, setSickMode] = useState<'existing' | 'upload'>('existing');
  const [sickDocumentId, setSickDocumentId] = useState('');
  const [saveToMedical, setSaveToMedical] = useState(true);
  const [medicalType, setMedicalType] = useState<ChildDocumentType>('SICK_NOTE');
  const [issuedAt, setIssuedAt] = useState('');
  const [exemptionFrom, setExemptionFrom] = useState('');
  const [exemptionTo, setExemptionTo] = useState('');
  const { can } = useAuth();
  const [basis, setBasis] = useState('');
  const [description, setDescription] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [periodFrom, setPeriodFrom] = useState('');
  const [periodTo, setPeriodTo] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [debtRef, setDebtRef] = useState('');
  const isRequest = type !== GENERAL;
  const kind = isRequest ? 'ACCOUNTING_REQUEST' : 'GENERAL';
  const fields = isRequest ? REQUEST_TYPE_FIELDS[type as AccountingRequestType] : [];
  const configs = useQuery({
    queryKey: ['task-request-types'],
    queryFn: tasksApi.requestTypes,
    enabled: open,
  });
  const required = configs.data?.find((c) => c.requestType === type)?.requiredFields ?? [];
  const assignees = useQuery({
    queryKey: ['task-assignees', branchId, kind],
    queryFn: () => tasksApi.assignees(branchId, kind),
    enabled: open && Boolean(branchId),
  });
  const services = useQuery({
    queryKey: ['child-services', child.id],
    queryFn: () => enrollmentsApi.childServices(child.id),
    enabled: open && fields.includes('service'),
    retry: false,
  });

  const suggested = useQuery({
    queryKey: ['task-suggested-assignee', child.id, branchId, type, serviceId],
    queryFn: () =>
      tasksApi.suggestedAssignee({
        childId: child.id,
        branchId,
        requestType: type as AccountingRequestType,
        ...(serviceId ? { serviceId } : {}),
      }),
    enabled: open && isRequest && Boolean(branchId),
    retry: false,
  });
  const suggestedUser = suggested.data?.user ?? null;
  const effectiveAssignee = assigneeId ?? suggestedUser?.id ?? '';
  const assigneeOptions = [
    ...(suggestedUser && !(assignees.data ?? []).some((u) => u.id === suggestedUser.id)
      ? [suggestedUser]
      : []),
    ...(assignees.data ?? []),
  ];

  const sickDocs = useQuery({
    queryKey: ['children', child.id, 'documents'],
    queryFn: () => childrenApi.documents(child.id),
    enabled: open && type === 'SICK_RECALC',
    retry: false,
  });
  const medicalDocs = (sickDocs.data?.items ?? []).filter((d) =>
    MEDICAL_DOCUMENT_TYPES.includes(d.documentType),
  );

  /** Поля-вложения, предусмотренные для типа запроса (файл выбирается в этой же форме). */
  const attachmentFields = fields.filter((f) => REQUEST_FIELD_ATTACHMENT[f]);
  const isSick = type === 'SICK_RECALC';
  const fieldFilled = (field: RequestField): boolean => {
    switch (field) {
      case 'service':
        return Boolean(serviceId);
      case 'period':
        return Boolean(periodFrom && periodTo);
      case 'amount':
        return Boolean(amount.trim());
      case 'paymentRef':
        return Boolean(paymentRef.trim());
      case 'debtRef':
        return Boolean(debtRef.trim());
      case 'supportingDocument':
        return isSick && sickMode === 'existing'
          ? Boolean(sickDocumentId)
          : Boolean(files.SUPPORTING_DOCUMENT);
      default: {
        const kind = REQUEST_FIELD_ATTACHMENT[field];
        return Boolean(kind && files[kind]);
      }
    }
  };
  const missing = isRequest ? required.filter((f) => fields.includes(f) && !fieldFilled(f)) : [];
  const missingDocs = missing.filter((f) => REQUEST_FIELD_ATTACHMENT[f]);
  const uploadingSick = isSick && sickMode === 'upload' && Boolean(files.SUPPORTING_DOCUMENT);

  const body = (submit: boolean): CreateTaskInput => ({
    kind,
    ...(isRequest ? { requestType: type as AccountingRequestType } : {}),
    childId: child.id,
    branchId,
    basis: basis.trim(),
    ...(description.trim() ? { description: description.trim() } : {}),
    ...(assigneeId ? { assigneeId } : {}),
    ...(fields.includes('service') && serviceId ? { serviceId } : {}),
    ...(fields.includes('period') && periodFrom && periodTo ? { periodFrom, periodTo } : {}),
    ...(fields.includes('amount') && amount ? { amount: amount.replace(',', '.') } : {}),
    ...(fields.includes('paymentRef') && paymentRef.trim()
      ? { paymentRef: paymentRef.trim() }
      : {}),
    ...(fields.includes('debtRef') && debtRef.trim() ? { debtRef: debtRef.trim() } : {}),
    ...(isSick && sickMode === 'existing' && sickDocumentId
      ? { supportingChildDocumentId: sickDocumentId }
      : {}),
    submit,
  });
  const mutation = useMutation({
    mutationFn: (submit: boolean) => {
      const selected: Partial<Record<TaskAttachmentKind, File[]>> = {};
      if (isRequest) {
        for (const [k, f] of Object.entries(files)) {
          if (!f) continue;
          if (k === 'SUPPORTING_DOCUMENT' && isSick && sickMode === 'existing') continue;
          if (k !== 'OTHER' && !attachmentFields.some((x) => REQUEST_FIELD_ATTACHMENT[x] === k))
            continue;
          selected[k as TaskAttachmentKind] = [f];
        }
      }
      return tasksApi.create(body(submit), {
        files: selected,
        ...(uploadingSick && saveToMedical
          ? {
              saveToMedicalDocuments: true,
              medicalDocumentType: medicalType,
              exemptionFrom,
              exemptionTo,
              issuedAt,
            }
          : {}),
      });
    },
    onSuccess: (task) => {
      toast.success(m.tasks.created);
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['children', child.id, 'documents'] });
      onOpenChange(false);
      if (onCreated) onCreated(task);
      else void navigate(`/tasks/${task.id}`);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  const valid = Boolean(branchId && effectiveAssignee && basis.trim());
  const canSubmit = valid && missing.length === 0;
  const setFile = (kind: TaskAttachmentKind, file: File | null) =>
    setFiles((prev) => ({ ...prev, [kind]: file }));

  const fileField = (kind: TaskAttachmentKind, label: string, isRequired: boolean) => {
    const file = files[kind];
    const id = `task-file-${kind}`;
    return (
      <div key={kind} className="min-w-0 space-y-1.5 sm:col-span-2">
        <Label htmlFor={id}>
          {label}
          {isRequired ? (
            <span className="text-destructive" title={m.tasks.docRequired}>
              {' '}
              * <span className="sr-only">{m.tasks.docRequired}</span>
            </span>
          ) : null}
        </Label>
        <div className="flex min-w-0 items-center gap-2">
          <Input
            id={id}
            type="file"
            className="min-w-0"
            accept="application/pdf,image/jpeg,image/png"
            aria-required={isRequired}
            key={file ? 'set' : 'empty'}
            onChange={(e) => setFile(kind, e.target.files?.[0] ?? null)}
          />
          {file ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`${m.tasks.removeFile}: ${file.name}`}
              onClick={() => setFile(kind, null)}
            >
              <X aria-hidden />
            </Button>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] min-w-0 overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{m.tasks.createTitle}</DialogTitle>
          <DialogDescription>{child.fullName}</DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>{m.tasks.type}</Label>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="w-full" aria-label={m.tasks.type}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ACCOUNTING_REQUEST_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {ACCOUNTING_REQUEST_TYPE_LABELS[t]}
                  </SelectItem>
                ))}
                <SelectItem value={GENERAL}>{TASK_KIND_LABELS.GENERAL}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>{m.tasks.branch}</Label>
            <Select value={branchId} onValueChange={setBranchId}>
              <SelectTrigger className="w-full" aria-label={m.tasks.branch}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {child.branches.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label>{m.tasks.assignee}</Label>
            <Select value={effectiveAssignee} onValueChange={setAssigneeId}>
              <SelectTrigger className="w-full" aria-label={m.tasks.assignee}>
                <SelectValue placeholder="—" />
              </SelectTrigger>
              <SelectContent>
                {assigneeOptions.map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.fullName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {isRequest ? (
              <p
                className="text-xs text-muted-foreground"
                role="status"
                data-testid="assignee-hint"
              >
                {suggested.isLoading
                  ? m.tasks.assigneeLoading
                  : assigneeId === null && suggestedUser
                    ? `${m.tasks.assigneeAuto}${
                        suggested.data?.source === 'VOUCHER_ACCOUNTANT'
                          ? ` (${m.tasks.assigneeSourceVoucher})`
                          : suggested.data?.source === 'COACH_ASSIGNMENT'
                            ? ` (${m.tasks.assigneeSourceCoach})`
                            : ''
                      }. ${m.tasks.assigneeChange}`
                    : !effectiveAssignee
                      ? `${suggested.data?.message ?? m.tasks.assigneeNone}. ${m.tasks.assigneeRequiredHint}`
                      : ''}
              </p>
            ) : null}
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="task-basis">{m.tasks.basis}</Label>
            <Textarea
              id="task-basis"
              rows={2}
              maxLength={2000}
              value={basis}
              onChange={(e) => setBasis(e.target.value)}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="task-description">{m.tasks.description}</Label>
            <Textarea
              id="task-description"
              rows={2}
              maxLength={5000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          {fields.includes('service') ? (
            <div className="space-y-1.5 sm:col-span-2">
              <Label>{m.tasks.service}</Label>
              <Select value={serviceId} onValueChange={setServiceId}>
                <SelectTrigger className="w-full" aria-label={m.tasks.service}>
                  <SelectValue placeholder="—" />
                </SelectTrigger>
                <SelectContent>
                  {[...(services.data?.active ?? []), ...(services.data?.ended ?? [])].map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.tariff.name} · {s.startDate}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          {fields.includes('period') ? (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="task-from">{m.tasks.periodFrom}</Label>
                <Input
                  id="task-from"
                  type="date"
                  value={periodFrom}
                  onChange={(e) => setPeriodFrom(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="task-to">{m.tasks.periodTo}</Label>
                <Input
                  id="task-to"
                  type="date"
                  value={periodTo}
                  onChange={(e) => setPeriodTo(e.target.value)}
                />
              </div>
            </>
          ) : null}
          {fields.includes('amount') ? (
            <div className="space-y-1.5">
              <Label htmlFor="task-amount">{m.tasks.amount}</Label>
              <Input
                id="task-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
          ) : null}
          {fields.includes('paymentRef') ? (
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="task-payment">{m.tasks.paymentRef}</Label>
              <Input
                id="task-payment"
                maxLength={100}
                value={paymentRef}
                onChange={(e) => setPaymentRef(e.target.value)}
              />
            </div>
          ) : null}
          {fields.includes('debtRef') ? (
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="task-debt">{m.tasks.debtRef}</Label>
              <Input
                id="task-debt"
                maxLength={100}
                value={debtRef}
                onChange={(e) => setDebtRef(e.target.value)}
              />
            </div>
          ) : null}
        </div>
        {isRequest && (attachmentFields.length > 0 || fields.length > 0) ? (
          <fieldset className="min-w-0 space-y-3 rounded-xl border p-3">
            <legend className="px-1 text-sm font-medium">{m.tasks.attachmentsTitle}</legend>
            <p className="text-xs text-muted-foreground">
              {required.length
                ? `${m.tasks.required}: ${required.map((f) => REQUEST_FIELD_LABELS[f]).join(', ')}. `
                : ''}
              {m.tasks.attachmentsHint}
            </p>
            <div className="grid min-w-0 gap-3">
              {isSick && fields.includes('supportingDocument') ? (
                <div className="min-w-0 space-y-2">
                  <p className="text-sm font-medium">
                    {m.tasks.sickDocument}
                    {required.includes('supportingDocument') ? (
                      <span className="text-destructive"> *</span>
                    ) : null}
                  </p>
                  <div
                    className="flex flex-wrap gap-2"
                    role="group"
                    aria-label={m.tasks.sickDocument}
                  >
                    <Button
                      type="button"
                      size="sm"
                      variant={sickMode === 'existing' ? 'default' : 'outline'}
                      aria-pressed={sickMode === 'existing'}
                      onClick={() => setSickMode('existing')}
                    >
                      {m.tasks.sickFromMedical}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={sickMode === 'upload' ? 'default' : 'outline'}
                      aria-pressed={sickMode === 'upload'}
                      onClick={() => setSickMode('upload')}
                    >
                      {m.tasks.sickUploadNew}
                    </Button>
                  </div>
                  {sickMode === 'existing' ? (
                    <div className="space-y-1">
                      {sickDocs.isLoading ? (
                        <p role="status" className="text-xs">
                          {m.common.loading}
                        </p>
                      ) : null}
                      {sickDocs.isError ? (
                        <p role="alert" className="text-xs text-destructive">
                          {m.tasks.sickDocumentsLoadError}
                        </p>
                      ) : null}
                      {sickDocs.data && medicalDocs.length === 0 ? (
                        <p className="text-xs text-muted-foreground">{m.tasks.sickNoDocuments}</p>
                      ) : null}
                      {medicalDocs.length > 0 ? (
                        <Select value={sickDocumentId} onValueChange={setSickDocumentId}>
                          <SelectTrigger className="w-full" aria-label={m.tasks.sickChoose}>
                            <SelectValue placeholder={m.tasks.sickChoose} />
                          </SelectTrigger>
                          <SelectContent>
                            {medicalDocs.map((d) => (
                              <SelectItem key={d.id} value={d.id}>
                                {CHILD_DOCUMENT_TYPE_LABELS[d.documentType]} ·{' '}
                                {d.title ?? d.fileName}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : null}
                    </div>
                  ) : (
                    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                      {fileField('SUPPORTING_DOCUMENT', m.tasks.sickDocument, false)}
                      <div className="flex items-start gap-2 sm:col-span-2">
                        <Checkbox
                          id="task-save-medical"
                          checked={saveToMedical}
                          disabled={!can(PERMISSIONS.DOCUMENTS_UPLOAD)}
                          onCheckedChange={(v) => setSaveToMedical(v === true)}
                        />
                        <Label htmlFor="task-save-medical" className="font-normal">
                          {m.tasks.saveToMedical}
                        </Label>
                      </div>
                      {uploadingSick && saveToMedical ? (
                        <>
                          <div className="min-w-0 space-y-1.5 sm:col-span-2">
                            <Label>{m.tasks.medicalDocType}</Label>
                            <Select
                              value={medicalType}
                              onValueChange={(v) => setMedicalType(v as ChildDocumentType)}
                            >
                              <SelectTrigger className="w-full" aria-label={m.tasks.medicalDocType}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {MEDICAL_DOCUMENT_TYPES.map((t) => (
                                  <SelectItem key={t} value={t}>
                                    {CHILD_DOCUMENT_TYPE_LABELS[t]}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1.5">
                            <Label htmlFor="task-issued">{m.tasks.issuedAt}</Label>
                            <Input
                              id="task-issued"
                              type="date"
                              value={issuedAt}
                              onChange={(e) => setIssuedAt(e.target.value)}
                            />
                          </div>
                          <div className="hidden sm:block" />
                          <div className="space-y-1.5">
                            <Label htmlFor="task-ex-from">{m.tasks.exemptionFrom}</Label>
                            <Input
                              id="task-ex-from"
                              type="date"
                              value={exemptionFrom}
                              onChange={(e) => setExemptionFrom(e.target.value)}
                            />
                          </div>
                          <div className="space-y-1.5">
                            <Label htmlFor="task-ex-to">{m.tasks.exemptionTo}</Label>
                            <Input
                              id="task-ex-to"
                              type="date"
                              value={exemptionTo}
                              onChange={(e) => setExemptionTo(e.target.value)}
                            />
                          </div>
                        </>
                      ) : null}
                    </div>
                  )}
                </div>
              ) : null}
              {attachmentFields
                .filter((f) => !(isSick && f === 'supportingDocument'))
                .map((f) =>
                  fileField(
                    REQUEST_FIELD_ATTACHMENT[f] as TaskAttachmentKind,
                    REQUEST_FIELD_LABELS[f],
                    required.includes(f),
                  ),
                )}
            </div>
          </fieldset>
        ) : null}
        {missing.length > 0 ? (
          <p className="text-xs text-amber-800" role="status" data-testid="missing-required">
            {missingDocs.length > 0
              ? m.tasks.docMissing(missingDocs.map((f) => REQUEST_FIELD_LABELS[f]).join(', '))
              : `${m.tasks.required}: ${missing.map((f) => REQUEST_FIELD_LABELS[f]).join(', ')}`}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button
            variant="outline"
            disabled={!valid || mutation.isPending}
            onClick={() => mutation.mutate(false)}
          >
            {m.tasks.saveDraft}
          </Button>
          <Button disabled={!canSubmit || mutation.isPending} onClick={() => mutation.mutate(true)}>
            {m.tasks.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
