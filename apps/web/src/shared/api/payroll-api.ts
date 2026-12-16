import type {
  CoachRateView,
  EffectiveRateView,
  KpiCode,
  KpiOverrideView,
  KpiPlanView,
  MotivationPreview,
  MotivationTemplateView,
  Paginated,
  PayTermListItem,
  PayTermView,
  PayType,
  PayrollBaseRef,
  PayrollItemKind,
  PayrollItemTypeView,
  PayrollValueMode,
  RateLessonKind,
  RateMode,
  SalaryForTaxMode,
  TaxPayer,
  TaxRuleView,
} from '@izumrud/shared';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export interface KpiSettingInput {
  kpi: KpiCode;
  enabled: boolean;
  plan: string;
  weightPercent: string;
  fund: string;
}

export interface TemplateVersionInput {
  validFrom: string;
  baseSalary: string;
  plannedWorkHours?: string;
  percentBonusRate: string;
  voucherChildBonus: string;
  kpi: KpiSettingInput[];
  reason?: string;
}

export interface CreateTemplateInput extends TemplateVersionInput {
  organizationId: string;
  name: string;
  positionId?: string;
  roleCode?: string;
}

export interface PayTermListQuery {
  organizationId: string;
  search?: string;
  departmentId?: string;
  positionId?: string;
  payType?: PayType;
  status?: string;
  month?: string;
  page?: number;
  pageSize?: number;
}

export interface CreatePayTermInput {
  payType: PayType;
  validFrom: string;
  baseSalary?: string;
  salaryForTaxMode?: SalaryForTaxMode;
  salaryForTaxValue?: string;
  motivationTemplateId?: string;
  plannedWorkHours?: string;
  percentBonusRate?: string;
  voucherChildBonus?: string;
  kpiOverrides?: Partial<Record<KpiCode, KpiOverrideView>>;
  reason?: string;
}

export interface CreateRateInput {
  organizationId: string;
  employeeId?: string;
  positionId?: string;
  lessonKind: RateLessonKind;
  rateMode: RateMode;
  value: string;
  validFrom: string;
  reason?: string;
}

export interface ItemTypeInput {
  name?: string;
  status?: 'ACTIVE' | 'ARCHIVED';
  valueMode?: PayrollValueMode;
  value?: string;
  baseRef?: PayrollBaseRef;
}

export interface TaxVersionInput {
  baseRef: PayrollBaseRef;
  valueMode: 'FIXED' | 'PERCENT';
  value: string;
  payer: TaxPayer;
  validFrom: string;
  reason?: string;
}

export interface PreviewInput {
  templateId: string;
  organizationId: string;
  month: string;
  kpiFacts?: Partial<Record<KpiCode, { fact: string }>>;
  mainServicePayments?: string;
  refunds?: string;
  voucherChildren?: number;
}

/** Настройки зарплаты (ТЗ 2.3.10–2.3.15). Деньги и проценты — строки; права и область проверяет сервер. */
export const payrollApi = {
  // шаблоны мотивации
  async templates(organizationId: string, includeArchived: boolean) {
    return (
      await http.get<MotivationTemplateView[]>('/payroll/motivation-templates', {
        params: { organizationId, ...(includeArchived ? { includeArchived: true } : {}) },
      })
    ).data;
  },
  async createTemplate(body: CreateTemplateInput) {
    return (await http.post<MotivationTemplateView>('/payroll/motivation-templates', body)).data;
  },
  async updateTemplate(id: string, body: { name?: string; status?: 'ACTIVE' | 'ARCHIVED' }) {
    return (await http.patch<MotivationTemplateView>(`/payroll/motivation-templates/${id}`, body))
      .data;
  },
  async addTemplateVersion(id: string, body: TemplateVersionInput) {
    return (
      await http.post<MotivationTemplateView>(`/payroll/motivation-templates/${id}/versions`, body)
    ).data;
  },
  async preview(body: PreviewInput) {
    return (await http.post<MotivationPreview>('/payroll/motivation-templates/preview', body)).data;
  },
  // условия оплаты
  async payTerms(query: PayTermListQuery) {
    return (
      await http.get<Paginated<PayTermListItem>>('/payroll/pay-terms', { params: clean(query) })
    ).data;
  },
  async payTermHistory(employeeId: string) {
    return (await http.get<PayTermView[]>(`/payroll/pay-terms/${employeeId}`)).data;
  },
  async createPayTerm(employeeId: string, body: CreatePayTermInput) {
    return (await http.post<PayTermView>(`/payroll/pay-terms/${employeeId}`, body)).data;
  },
  // ставки
  async rates(query: {
    organizationId: string;
    employeeId?: string;
    positionId?: string;
    lessonKind?: RateLessonKind;
    currentOnly?: boolean;
  }) {
    return (await http.get<CoachRateView[]>('/payroll/coach-rates', { params: clean(query) })).data;
  },
  async effectiveRates(employeeId: string, month: string) {
    return (
      await http.get<EffectiveRateView[]>('/payroll/coach-rates/effective', {
        params: { employeeId, month },
      })
    ).data;
  },
  async createRate(body: CreateRateInput) {
    return (await http.post<CoachRateView>('/payroll/coach-rates', body)).data;
  },
  // справочники
  async itemTypes(organizationId: string, includeArchived: boolean) {
    return (
      await http.get<PayrollItemTypeView[]>('/payroll/item-types', {
        params: { organizationId, ...(includeArchived ? { includeArchived: true } : {}) },
      })
    ).data;
  },
  async createItemType(
    body: ItemTypeInput & { organizationId: string; kind: PayrollItemKind; name: string },
  ) {
    return (await http.post<PayrollItemTypeView>('/payroll/item-types', body)).data;
  },
  async updateItemType(id: string, body: ItemTypeInput) {
    return (await http.patch<PayrollItemTypeView>(`/payroll/item-types/${id}`, body)).data;
  },
  async setItemApproval(id: string, approve: boolean) {
    return (
      await http.post<PayrollItemTypeView>(
        `/payroll/item-types/${id}/${approve ? 'approve' : 'revoke-approval'}`,
      )
    ).data;
  },
  async taxRules(organizationId: string) {
    return (await http.get<TaxRuleView[]>('/payroll/tax-rules', { params: { organizationId } }))
      .data;
  },
  async createTaxRule(body: TaxVersionInput & { organizationId: string; name: string }) {
    return (await http.post<TaxRuleView>('/payroll/tax-rules', body)).data;
  },
  async addTaxVersion(ruleId: string, body: TaxVersionInput) {
    return (await http.post<TaxRuleView>(`/payroll/tax-rules/${ruleId}/versions`, body)).data;
  },
  async setTaxVersionApproval(ruleId: string, versionId: string, approve: boolean) {
    return (
      await http.post(
        `/payroll/tax-rules/${ruleId}/versions/${versionId}/${approve ? 'approve' : 'revoke-approval'}`,
      )
    ).data;
  },
  // планы KPI
  async kpiPlans(employeeId: string, month?: string) {
    return (
      await http.get<KpiPlanView[]>('/payroll/kpi-plans', { params: clean({ employeeId, month }) })
    ).data;
  },
  async setKpiPlan(body: { employeeId: string; month: string; kpi: KpiCode; plan: string }) {
    return (await http.put<KpiPlanView>('/payroll/kpi-plans', body)).data;
  },
};
