import { PAY_TYPES, type PayType } from '@izumrud/shared';
import type { PayrollExportQuery } from '@/shared/api/payroll-payouts-api';
import { MONTH_RE } from '../settings/payroll-validation';
import { currentMonth } from '../settings/payroll-format';
import { PAGE_SIZES } from '../accruals/accruals-utils';

/** Фильтры таблицы ведомостей (URL-состояние вкладки «Начисления»). */
export interface AccrualFilters {
  q: string;
  branch: string;
  dept: string;
  pos: string;
  payType: string;
  status: string;
  page: number;
  pageSize: number;
}

/** Ключи URL фильтров «Начислений»: сохраняются при переключении вкладок, чтобы выгрузка видела те же фильтры. */
export const ACCRUAL_FILTER_PARAMS = ['amonth', 'aq', 'abranch', 'adept', 'apos', 'apt', 'ast'];

export function readAccrualMonth(params: URLSearchParams): string {
  const v = params.get('amonth') ?? '';
  return MONTH_RE.test(v) ? v : currentMonth();
}

export function readAccrualFilters(params: URLSearchParams): AccrualFilters {
  const size = Number(params.get('apsize'));
  return {
    q: params.get('aq') ?? '',
    branch: params.get('abranch') ?? '',
    dept: params.get('adept') ?? '',
    pos: params.get('apos') ?? '',
    payType: params.get('apt') ?? '',
    status: params.get('ast') ?? '',
    page: Math.max(1, Number(params.get('apage') ?? 1) || 1),
    pageSize: PAGE_SIZES.includes(size) ? size : PAGE_SIZES[0]!,
  };
}

/**
 * Запрос списка/выгрузки ведомостей по фильтрам таблицы. Используется и таблицей, и Excel-выгрузкой,
 * чтобы выгрузка в точности повторяла видимый список (ТЗ 2.3.16).
 */
export function statementsQuery(organizationId: string, f: AccrualFilters): PayrollExportQuery {
  const payType = (PAY_TYPES as readonly string[]).includes(f.payType)
    ? (f.payType as PayType)
    : undefined;
  const status = f.status === 'UNRESOLVED' || f.status === 'OK' ? f.status : undefined;
  return {
    organizationId,
    search: f.q.trim() || undefined,
    branchId: f.branch || undefined,
    departmentId: f.dept || undefined,
    positionId: f.pos || undefined,
    payType,
    status,
  };
}
