import {
  EMPLOYEE_DOCUMENT_STATUSES,
  EMPLOYEE_SORT_FIELDS,
  EMPLOYEE_STATUSES,
  EMPLOYEE_WORK_FORMATS,
} from '@izumrud/shared';
import type { EmployeeListQuery } from '@/shared/api/employees-api';

const oneOf = <T extends string>(list: readonly T[], value: string | null): T | undefined =>
  list.includes(value as T) ? (value as T) : undefined;
const bool = (value: string | null) =>
  value === 'true' ? true : value === 'false' ? false : undefined;

/** Разбор параметров адреса в запрос списка; значения вне допустимых отбрасываются. */
export function parseEmployeeQuery(params: URLSearchParams): EmployeeListQuery {
  const get = (k: string) => params.get(k) ?? undefined;
  const page = Number(params.get('page') ?? 1);
  const pageSize = Number(params.get('pageSize') ?? 20);
  return {
    search: get('search'),
    branchId: get('branchId'),
    departmentId: get('departmentId'),
    positionId: get('positionId'),
    managerId: get('managerId'),
    roleCode: get('roleCode'),
    status: oneOf(EMPLOYEE_STATUSES, params.get('status')),
    workFormat: oneOf(EMPLOYEE_WORK_FORMATS, params.get('workFormat')),
    documentStatus: oneOf(EMPLOYEE_DOCUMENT_STATUSES, params.get('documentStatus')),
    hasAccess: bool(params.get('hasAccess')),
    hasSchedule: bool(params.get('hasSchedule')),
    sort: oneOf(EMPLOYEE_SORT_FIELDS, params.get('sort')) ?? 'name',
    order: params.get('order') === 'desc' ? 'desc' : 'asc',
    page: Number.isInteger(page) && page > 0 ? page : 1,
    pageSize: [10, 20, 50, 100].includes(pageSize) ? pageSize : 20,
  };
}
