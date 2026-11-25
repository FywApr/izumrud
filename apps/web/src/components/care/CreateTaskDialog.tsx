import {
  ACCOUNTING_REQUEST_TYPES,
  ACCOUNTING_REQUEST_TYPE_LABELS,
  REQUEST_FIELD_LABELS,
  REQUEST_TYPE_FIELDS,
  TASK_KIND_LABELS,
  type AccountingRequestType,
  type ChildDetail,
  type CreateTaskInput,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { tasksApi } from '@/shared/api/care-api';
import { enrollmentsApi } from '@/shared/api/enrollments-api';
import { toApiError } from '@/shared/api/errors';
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
}: {
  child: ChildDetail;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages().care;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [type, setType] = useState<string>('SICK_RECALC');
  const [branchId, setBranchId] = useState(child.branches[0]?.id ?? '');
  const [assigneeId, setAssigneeId] = useState('');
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

  const body = (submit: boolean): CreateTaskInput => ({
    kind,
    ...(isRequest ? { requestType: type as AccountingRequestType } : {}),
    childId: child.id,
    branchId,
    basis: basis.trim(),
    ...(description.trim() ? { description: description.trim() } : {}),
    assigneeId,
    ...(fields.includes('service') && serviceId ? { serviceId } : {}),
    ...(fields.includes('period') && periodFrom && periodTo ? { periodFrom, periodTo } : {}),
    ...(fields.includes('amount') && amount ? { amount: amount.replace(',', '.') } : {}),
    ...(fields.includes('paymentRef') && paymentRef.trim()
      ? { paymentRef: paymentRef.trim() }
      : {}),
    ...(fields.includes('debtRef') && debtRef.trim() ? { debtRef: debtRef.trim() } : {}),
    submit,
  });
  const mutation = useMutation({
    mutationFn: (submit: boolean) => tasksApi.create(body(submit)),
    onSuccess: (task) => {
      toast.success(m.tasks.created);
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      onOpenChange(false);
      void navigate(`/tasks/${task.id}`);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  const valid = branchId && assigneeId && basis.trim();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{m.tasks.createTitle}</DialogTitle>
          <DialogDescription>{child.fullName}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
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
          <div className="space-y-1.5">
            <Label>{m.tasks.assignee}</Label>
            <Select value={assigneeId} onValueChange={setAssigneeId}>
              <SelectTrigger className="w-full" aria-label={m.tasks.assignee}>
                <SelectValue placeholder="—" />
              </SelectTrigger>
              <SelectContent>
                {(assignees.data ?? []).map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.fullName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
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
        {required.length ? (
          <p className="text-xs text-muted-foreground">
            {m.tasks.required}: {required.map((f) => REQUEST_FIELD_LABELS[f]).join(', ')}.{' '}
            {m.tasks.attachmentsHint}
          </p>
        ) : isRequest ? (
          <p className="text-xs text-muted-foreground">{m.tasks.attachmentsHint}</p>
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
          <Button disabled={!valid || mutation.isPending} onClick={() => mutation.mutate(true)}>
            {m.tasks.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
