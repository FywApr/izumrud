import type {
  AccountEntry,
  AccountListItem,
  AccountStatement,
  AccountSummary,
  AllocationPreview,
  AwaitingPaymentQuery,
  AwaitingPaymentResponse,
  FinanceSettingsPatch,
  BankIntegrationStatus,
  BankOperationStatus,
  BankOperationView,
  ChargeDetail,
  ChargeListResponse,
  ChargeQuery,
  DebtorListResponse,
  DebtorQuery,
  DebtorSummary,
  EnrollmentPayable,
  FinanceReport,
  FinanceReportKind,
  FinanceReportQuery,
  FinanceSettingsView,
  FinanceSummary,
  InvoiceView,
  MassRecalcInput,
  MassRecalcPreview,
  MassRecalcView,
  ObligationRow,
  ObligationStatus,
  PaymentCreateResult,
  PaymentDetail,
  PaymentListResponse,
  PaymentMethodView,
  PaymentQuery,
  PeriodView,
  RecalcKind,
  RecalcStatus,
  RecalcView,
  ReconciliationResult,
  RefundBasis,
  RefundStatus,
  RefundView,
  TransferRecalcPreview,
  TrialOffsetCandidate,
  TrialOffsetInput,
  TrialOffsetResult,
} from '@izumrud/shared';
import { newRequestKey } from '@/shared/lib/request-key';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export { newRequestKey };

/** Финансы и оплаты (ТЗ 2.2.1–2.2.21). Все суммы — строки NUMERIC с сервера. */
export const financeApi = {
  async summary(q: { from?: string; to?: string; branchId?: string } = {}) {
    return (await http.get<FinanceSummary>('/finance/summary', { params: clean(q) })).data;
  },
  async settings(organizationId: string) {
    return (
      await http.get<FinanceSettingsView>('/finance/settings', { params: { organizationId } })
    ).data;
  },
  /** Поле, которого нет в теле, не меняется (сервер). */
  async setSettings(body: {
    organizationId: string;
    accrualStartMonth?: string | null;
    autoOffsetOnAccrual?: boolean;
  }) {
    return (await http.put<FinanceSettingsView>('/finance/settings', body)).data;
  },
  /** Ф2: режим первого неполного месяца и напоминание (PATCH — только переданные поля). */
  async patchSettings(body: FinanceSettingsPatch) {
    return (await http.patch<FinanceSettingsView>('/finance/settings', body)).data;
  },
  /** Ф4: «Ожидают оплаты». */
  async awaiting(q: AwaitingPaymentQuery) {
    return (
      await http.get<AwaitingPaymentResponse>('/finance/awaiting-payment', { params: clean(q) })
    ).data;
  },
  /** «К оплате» при оформлении абонемента (Замечания 30.11, 1.1). */
  async payable(serviceId: string) {
    return (await http.get<EnrollmentPayable>(`/finance/services/${serviceId}/payable`)).data;
  },
  /** Оплаченное пробное, доступное к зачёту в абонемент (Замечания 30.11, 1.5). */
  async trialCandidate(childId: string) {
    return (
      await http.get<{ candidate: TrialOffsetCandidate | null }>(
        '/finance/trial-offsets/candidate',
        { params: { childId } },
      )
    ).data.candidate;
  },
  async trialOffset(body: TrialOffsetInput) {
    return (await http.post<TrialOffsetResult>('/finance/trial-offsets', body)).data;
  },
  async runAccrual() {
    return (await http.post<unknown>('/finance/accrual/run')).data;
  },
  async accrueService(serviceId: string) {
    return (
      await http.post<{ result: string; reason?: string }>(`/finance/services/${serviceId}/accrue`)
    ).data;
  },

  // начисления
  async charges(q: ChargeQuery) {
    return (await http.get<ChargeListResponse>('/finance/charges', { params: clean(q) })).data;
  },
  async charge(id: string) {
    return (await http.get<ChargeDetail>(`/finance/charges/${id}`)).data;
  },
  async adjustCharge(
    id: string,
    body: {
      kind: 'CORRECTION' | 'WRITE_OFF';
      amount: string;
      direction?: 'DECREASE' | 'INCREASE';
      reason: string;
      /** Запрос в отдел учёта, который закрывается при проведении (Замечания 1.9). */
      taskId?: string;
      requestKey: string;
    },
  ) {
    return (
      await http.post<{ adjustmentId: string; number: string; netAfter: string }>(
        `/finance/charges/${id}/adjust`,
        body,
      )
    ).data;
  },
  async manualCharge(body: {
    serviceId: string;
    period: string;
    amount: string;
    reason: string;
    requestKey: string;
  }) {
    return (await http.post<{ id: string; number: string }>('/finance/charges/manual', body)).data;
  },

  // способы оплаты
  async methods(organizationId?: string) {
    return (
      await http.get<PaymentMethodView[]>('/finance/payment-methods', {
        params: clean({ organizationId }),
      })
    ).data;
  },
  async createMethod(body: {
    organizationId: string;
    name: string;
    channel?: string | null;
    requiresReference?: boolean;
  }) {
    return (await http.post<PaymentMethodView>('/finance/payment-methods', body)).data;
  },
  async updateMethod(
    id: string,
    body: {
      name?: string;
      channel?: string | null;
      status?: 'ACTIVE' | 'ARCHIVED';
      requiresReference?: boolean;
    },
  ) {
    return (await http.patch<PaymentMethodView>(`/finance/payment-methods/${id}`, body)).data;
  },
  async methodHistory(id: string) {
    return (
      await http.get<
        {
          id: string;
          action: string;
          diff: unknown;
          actor: { fullName: string } | null;
          createdAt: string;
        }[]
      >(`/finance/payment-methods/${id}/history`)
    ).data;
  },

  // оплаты
  async payments(q: PaymentQuery) {
    return (await http.get<PaymentListResponse>('/finance/payments', { params: clean(q) })).data;
  },
  async payment(id: string) {
    return (await http.get<PaymentDetail>(`/finance/payments/${id}`)).data;
  },
  async preview(body: { childId: string; amount: string; chargeIds?: string[] }) {
    return (await http.post<AllocationPreview>('/finance/payments/preview', body)).data;
  },
  async createPayment(
    body: {
      childId: string;
      amount: string;
      methodId: string;
      paidOn: string;
      purpose?: string;
      comment?: string;
      sellerId?: string;
      chargeIds?: string[];
      /** Ф8: номер чека/перевода (обязателен, если у способа requiresReference). */
      externalReference?: string;
      /** Запрос «Проверить оплату»: закрывается сразу при проведении. */
      taskId?: string;
      requestKey: string;
    },
    receipt: File | null,
  ) {
    const form = new FormData();
    for (const [k, v] of Object.entries(body)) {
      if (v === undefined || v === null || v === '') continue;
      form.append(k, Array.isArray(v) ? v.join(',') : String(v));
    }
    if (receipt) form.append('file', receipt);
    return (await http.post<PaymentCreateResult>('/finance/payments', form)).data;
  },
  async reallocate(
    id: string,
    body: {
      reason: string;
      lines: { chargeId: string; amount: string }[];
      expectedVersion: string;
    },
  ) {
    return (await http.post<PaymentDetail>(`/finance/payments/${id}/reallocate`, body)).data;
  },
  async receipt(id: string) {
    return (await http.get<Blob>(`/finance/payments/${id}/receipt`, { responseType: 'blob' })).data;
  },

  // лицевой счёт
  async accounts(q: {
    branchId?: string;
    search?: string;
    nonZero?: boolean;
    page?: number;
    pageSize?: number;
  }) {
    return (
      await http.get<{
        items: AccountListItem[];
        total: number;
        page: number;
        pageSize: number;
        totals: { balance: string; reserved: string };
      }>('/finance/accounts', { params: clean(q) })
    ).data;
  },
  async account(childId: string) {
    return (await http.get<AccountSummary>(`/finance/accounts/${childId}`)).data;
  },
  async history(childId: string) {
    return (await http.get<AccountEntry[]>(`/finance/accounts/${childId}/history`)).data;
  },
  async statement(childId: string, q: { from?: string; to?: string } = {}) {
    return (
      await http.get<AccountStatement>(`/finance/accounts/${childId}/statement`, {
        params: clean(q),
      })
    ).data;
  },
  async statementPdf(childId: string, q: { from?: string; to?: string } = {}) {
    return (
      await http.get<Blob>(`/finance/accounts/${childId}/statement.pdf`, {
        params: clean(q),
        responseType: 'blob',
      })
    ).data;
  },
  async offset(body: {
    childId: string;
    amount: string;
    chargeIds?: string[];
    expectedVersion: string;
    confirm: boolean;
  }) {
    return (await http.post<{ used: string; notUsed: string }>('/finance/accounts/offset', body))
      .data;
  },
  async invoices(childId: string) {
    return (await http.get<InvoiceView[]>(`/finance/accounts/${childId}/invoices`)).data;
  },
  async createInvoice(childId: string) {
    return (await http.post<InvoiceView>(`/finance/accounts/${childId}/invoices`)).data;
  },
  async obligations(q: {
    branchId?: string;
    status?: ObligationStatus;
    search?: string;
    from?: string;
    to?: string;
  }) {
    return (
      await http.get<{ items: ObligationRow[]; total: string }>('/finance/obligations', {
        params: clean(q),
      })
    ).data;
  },

  // возвраты
  async refunds(q: { childId?: string; status?: RefundStatus; branchId?: string } = {}) {
    return (await http.get<RefundView[]>('/finance/refunds', { params: clean(q) })).data;
  },
  async createRefund(
    body: {
      childId: string;
      amount: string;
      basis: RefundBasis;
      reason: string;
      sourcePaymentId?: string;
      sourceChargeId?: string;
      taskId?: string;
      requestKey: string;
    },
    application: File | null,
  ) {
    const form = new FormData();
    for (const [k, v] of Object.entries(body)) if (v) form.append(k, String(v));
    if (application) form.append('file', application);
    return (await http.post<RefundView>('/finance/refunds', form)).data;
  },
  async completeRefund(id: string, note: string) {
    return (await http.post<RefundView>(`/finance/refunds/${id}/complete`, { note })).data;
  },
  async cancelRefund(id: string, reason: string) {
    return (await http.post<RefundView>(`/finance/refunds/${id}/cancel`, { reason })).data;
  },

  // перерасчёты
  async recalcs(
    q: { childId?: string; kind?: RecalcKind; status?: RecalcStatus; mine?: boolean } = {},
  ) {
    return (await http.get<RecalcView[]>('/finance/recalculations', { params: clean(q) })).data;
  },
  async createRecalc(body: {
    kind: 'SICK' | 'VACATION' | 'INDIVIDUAL';
    childId: string;
    serviceId: string;
    periodFrom: string;
    periodTo: string;
    basis: string;
    childDocumentId?: string;
    basisType?: 'APPLICATION' | 'MEMO';
    requestedAmount?: string;
    /** Запрос в отдел учёта, который связывается и закрывается решением (Замечания 1.9). */
    taskId?: string;
    requestKey: string;
  }) {
    return (await http.post<RecalcView>('/finance/recalculations', body)).data;
  },
  async decideRecalc(
    id: string,
    body: { decision: 'APPROVE' | 'REJECT'; amount?: string; comment: string },
  ) {
    return (await http.post<RecalcView>(`/finance/recalculations/${id}/decision`, body)).data;
  },
  async transferPreview(transferId: string) {
    return (
      await http.get<TransferRecalcPreview>(`/finance/transfers/${transferId}/recalc-preview`)
    ).data;
  },
  async transferRecalc(transferId: string) {
    return (await http.post<RecalcView>(`/finance/transfers/${transferId}/recalc`)).data;
  },

  // должники
  async debtors(q: DebtorQuery) {
    return (await http.get<DebtorListResponse>('/finance/debtors', { params: clean(q) })).data;
  },
  async debtorSummary(q: { branchId?: string } = {}) {
    return (await http.get<DebtorSummary>('/finance/debtors/summary', { params: clean(q) })).data;
  },

  // сверка, периоды, отчёты
  async reconciliation(q: {
    from: string;
    to: string;
    branchId?: string;
    childId?: string;
    organizationId?: string;
  }) {
    return (await http.get<ReconciliationResult>('/finance/reconciliation', { params: clean(q) }))
      .data;
  },
  async periods(organizationId: string) {
    return (await http.get<PeriodView[]>('/finance/periods', { params: { organizationId } })).data;
  },
  async closePeriod(organizationId: string, month: string) {
    return (await http.post<unknown>('/finance/periods/close', { organizationId, month })).data;
  },
  async report(kind: FinanceReportKind, q: FinanceReportQuery) {
    return (await http.get<FinanceReport>(`/finance/reports/${kind}`, { params: clean(q) })).data;
  },
  async reportExcel(kind: FinanceReportKind, q: FinanceReportQuery) {
    return (
      await http.get<Blob>(`/finance/reports/${kind}/excel`, {
        params: clean(q),
        responseType: 'blob',
      })
    ).data;
  },

  // банк
  async bankStatus() {
    return (await http.get<BankIntegrationStatus>('/finance/bank/status')).data;
  },
  async bankOperations(q: { status?: BankOperationStatus } = {}) {
    return (await http.get<BankOperationView[]>('/finance/bank/operations', { params: clean(q) }))
      .data;
  },
  async linkOperation(id: string, body: { childId: string; comment: string }) {
    return (await http.post<BankOperationView>(`/finance/bank/operations/${id}/link`, body)).data;
  },
  async refundOperation(id: string, reason: string) {
    return (await http.post<BankOperationView>(`/finance/bank/operations/${id}/refund`, { reason }))
      .data;
  },
  async registerOperation(body: {
    organizationId: string;
    amount: string;
    operationDate: string;
    methodId: string;
    purpose: string;
    payerName?: string;
  }) {
    return (await http.post<BankOperationView>('/finance/bank/operations', body)).data;
  },

  // массовый перерасчёт тарифа
  async massHistory(tariffId: string) {
    return (await http.get<MassRecalcView[]>(`/tariffs/${tariffId}/mass-recalc`)).data;
  },
  async massPreview(
    tariffId: string,
    body: Pick<MassRecalcInput, 'priceVersionId' | 'effectiveFrom' | 'retroactive' | 'price'>,
  ) {
    return (await http.post<MassRecalcPreview>(`/tariffs/${tariffId}/mass-recalc/preview`, body))
      .data;
  },
  async massApply(
    tariffId: string,
    body: MassRecalcInput & { expectedServices: number; expectedTotal?: string },
  ) {
    return (await http.post<MassRecalcView>(`/tariffs/${tariffId}/mass-recalc`, body)).data;
  },
};
