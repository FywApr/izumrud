import { EMPLOYEE_WORK_FORMATS } from '@izumrud/shared';
import { z } from 'zod';
import type { Messages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';

export const NAME_PATTERN = /^[\p{L}][\p{L}\p{M}\s'’.-]*$/u;
export const PHONE_PATTERN = /^\+?[\d\s()-]{10,20}$/;
export const PERSONNEL_NUMBER_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}\-_/.]{0,31}$/u;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Схема формы сотрудника. mode=create требует филиал и должность, edit — статус. */
export function employeeFormSchema(m: Messages, mode: 'create' | 'edit') {
  const v = m.emp.form.validation;
  const optional = (check: (value: string) => boolean, message: string) =>
    z
      .string()
      .trim()
      .refine((value) => value === '' || check(value), message);
  const required = z.string().trim().min(1, v.required);
  return z
    .object({
      lastName: required.max(100).regex(NAME_PATTERN, v.name),
      firstName: required.max(100).regex(NAME_PATTERN, v.name),
      middleName: optional((x) => NAME_PATTERN.test(x), v.name),
      personnelNumber: optional((x) => PERSONNEL_NUMBER_PATTERN.test(x), v.personnelNumber),
      phone: optional((x) => PHONE_PATTERN.test(x), v.phone),
      email: optional((x) => z.email().safeParse(x).success, v.email),
      birthDate: optional((x) => DATE_PATTERN.test(x) && x <= todayInAlmaty(), v.futureBirth),
      workFormat: z.enum(['', ...EMPLOYEE_WORK_FORMATS]),
      hiredOn: z.string().refine((x) => DATE_PATTERN.test(x), v.date),
      branchId: mode === 'create' ? z.string().min(1, v.required) : z.string(),
      departmentId: z.string(),
      positionId: mode === 'create' ? z.string().min(1, v.required) : z.string(),
      managerEmployeeId: z.string(),
      status: z.enum(['ACTIVE', 'ON_LEAVE']),
    })
    .strict();
}

export type EmployeeFormValues = z.infer<ReturnType<typeof employeeFormSchema>>;
