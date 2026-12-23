import { FileInput } from '@/components/common/FileInput';
import { DateField } from '@/components/common/DateField';
import { RECALC_KIND_LABELS, TARIFF_CATEGORY_LABELS } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { FieldSelect } from '@/components/schedule/FieldSelect';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { childrenApi } from '@/shared/api/children-api';
import { enrollmentsApi } from '@/shared/api/enrollments-api';
import { toApiError } from '@/shared/api/errors';
import { financeApi, newRequestKey } from '@/shared/api/finance-api';
import { todayInAlmaty } from '@/shared/lib/files';
import { Field, MoneyInput } from './finance-ui';
import { isMoney, ruDay, useFinanceMessages } from './finance-utils';

type Kind = 'SICK' | 'VACATION' | 'INDIVIDUAL';

/**
 * Заявление на перерасчёт (ТЗ 2.2.15–2.2.17). Справка выбирается из документов ребёнка или
 * загружается — сохраняется в «Документы» ребёнка и связывается с заявлением. Сумма по справке и
 * отпуску не проводится автоматически — решение за согласующим.
 */
export interface RecalcPreset {
  kind?: Kind;
  serviceId?: string;
  periodFrom?: string;
  periodTo?: string;
  amount?: string;
  /** Запрос отдела учёта, связываемый с заявлением. */
  taskId?: string;
}

export function RecalcDialog({
  open,
  onOpenChange,
  child,
  preset,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  child: { id: string; fullName: string };
  /** Предзаполнение из запроса отдела учёта. */
  preset?: RecalcPreset;
}) {
  const t = useFinanceMessages();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.recalcs.add}</DialogTitle>
          <DialogDescription>{child.fullName}</DialogDescription>
        </DialogHeader>
        {open ? (
          <RecalcForm child={child} preset={preset} onDone={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function RecalcForm({
  child,
  preset,
  onDone,
}: {
  child: { id: string };
  preset?: RecalcPreset;
  onDone: () => void;
}) {
  const t = useFinanceMessages();
  const qc = useQueryClient();
  const today = todayInAlmaty();
  const [requestKey] = useState(newRequestKey);
  const [kind, setKind] = useState<Kind>(preset?.kind ?? 'SICK');
  const [serviceId, setServiceId] = useState(preset?.serviceId ?? '');
  const [from, setFrom] = useState(preset?.periodFrom ?? '');
  const [to, setTo] = useState(preset?.periodTo ?? '');
  const [basis, setBasis] = useState('');
  const [documentId, setDocumentId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [basisType, setBasisType] = useState<'APPLICATION' | 'MEMO'>('APPLICATION');
  const [amount, setAmount] = useState(preset?.amount ?? '');
  const services = useQuery({
    queryKey: ['children', child.id, 'services'],
    queryFn: () => enrollmentsApi.childServices(child.id),
  });
  const docs = useQuery({
    queryKey: ['children', child.id, 'documents'],
    queryFn: () => childrenApi.documents(child.id),
  });
  const docOptions = (docs.data?.items ?? []).filter((d) =>
    kind === 'SICK'
      ? d.documentType === 'SICK_NOTE' || d.documentType === 'MEDICAL_OTHER'
      : !d.isMedical,
  );
  const save = useMutation({
    mutationFn: async () => {
      let docId = documentId;
      if (file) {
        // Новая справка/скан сохраняется в документах ребёнка (без повторной загрузки в заявлении).
        const doc = await childrenApi.uploadDocument(child.id, {
          documentType: kind === 'SICK' ? 'SICK_NOTE' : 'OTHER',
          title:
            kind === 'SICK'
              ? 'Справка о болезни'
              : basisType === 'MEMO'
                ? 'Докладная'
                : 'Заявление родителя',
          ...(kind === 'SICK' ? { exemptionFrom: from, exemptionTo: to, issuedAt: to } : {}),
          file,
        });
        docId = doc.id;
        void qc.invalidateQueries({ queryKey: ['children', child.id, 'documents'] });
      }
      return financeApi.createRecalc({
        kind,
        childId: child.id,
        serviceId,
        periodFrom: from,
        periodTo: to,
        basis,
        childDocumentId: docId || undefined,
        basisType: kind === 'INDIVIDUAL' ? basisType : undefined,
        requestedAmount: kind === 'INDIVIDUAL' ? amount : undefined,
        taskId: preset?.taskId,
        requestKey,
      });
    },
    onSuccess: (r) => {
      toast.success(t.recalcs.created);
      for (const w of r.warnings.messages) toast.warning(w);
      void qc.invalidateQueries({ queryKey: ['finance'] });
      onDone();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const needsDoc = kind !== 'VACATION';
  const valid =
    serviceId &&
    from &&
    to &&
    to >= from &&
    basis.trim() &&
    (!needsDoc || documentId || file) &&
    (kind !== 'SICK' || to <= today) &&
    (kind !== 'INDIVIDUAL' || isMoney(amount));
  return (
    <>
      <div className="min-w-0 space-y-3">
        <FieldSelect
          label={t.recalcs.kind}
          value={kind}
          onChange={(v) => {
            setKind(v as Kind);
            setDocumentId('');
          }}
          options={(['SICK', 'VACATION', 'INDIVIDUAL'] as const).map((k) => ({
            value: k,
            label: RECALC_KIND_LABELS[k],
          }))}
        />
        <FieldSelect
          label={t.recalcs.service2}
          value={serviceId}
          onChange={setServiceId}
          options={(services.data?.active ?? []).map((s) => ({
            value: s.id,
            label: `${s.tariff.name} · ${TARIFF_CATEGORY_LABELS[s.category]}${s.group ? ` · ${s.group.name}` : ''}`,
          }))}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="rc-from" label={t.common.from}>
            <DateField
              clearable
              id="rc-from"
              value={from}
              max={kind === 'SICK' ? today : undefined}
              onChange={setFrom}
            />
          </Field>
          <Field id="rc-to" label={t.common.to}>
            <DateField
              clearable
              id="rc-to"
              value={to}
              min={from || undefined}
              max={kind === 'SICK' ? today : undefined}
              onChange={setTo}
            />
          </Field>
        </div>
        {kind === 'SICK' ? (
          <p className="text-xs text-muted-foreground">{t.recalcs.pastOnly}</p>
        ) : null}
        {kind === 'INDIVIDUAL' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <FieldSelect
              label={t.recalcs.basisType}
              value={basisType}
              onChange={(v) => setBasisType(v as 'APPLICATION' | 'MEMO')}
              options={[
                { value: 'APPLICATION', label: t.recalcs.application },
                { value: 'MEMO', label: t.recalcs.memo },
              ]}
            />
            <Field id="rc-amount" label={`${t.recalcs.requested}, ₸`}>
              <MoneyInput id="rc-amount" value={amount} onChange={setAmount} />
            </Field>
          </div>
        ) : null}
        {needsDoc ? (
          <>
            <FieldSelect
              label={kind === 'SICK' ? t.recalcs.documentPick : t.recalcs.scan}
              value={documentId}
              onChange={(v) => {
                setDocumentId(v);
                setFile(null);
              }}
              placeholder={docOptions.length ? undefined : t.recalcs.noDocs}
              options={docOptions.map((d) => ({
                value: d.id,
                label: `${d.title ?? d.fileName}${d.exemptionFrom ? ` · ${ruDay(d.exemptionFrom)}–${ruDay(d.exemptionTo)}` : ''}`,
              }))}
            />
            <Field id="rc-file" label={kind === 'SICK' ? t.recalcs.documentUpload : t.recalcs.scan}>
              <FileInput
                id="rc-file"
                value={file}
                accept="application/pdf,image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setDocumentId('');
                }}
              />
            </Field>
          </>
        ) : null}
        <Field id="rc-basis" label={`${t.refunds.basis} *`}>
          <Textarea
            id="rc-basis"
            rows={2}
            value={basis}
            onChange={(e) => setBasis(e.target.value)}
          />
        </Field>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          {t.common.cancel}
        </Button>
        <Button
          disabled={!valid || save.isPending}
          onClick={() => save.mutate()}
          data-testid="recalc-submit"
        >
          {t.common.save}
        </Button>
      </DialogFooter>
    </>
  );
}
