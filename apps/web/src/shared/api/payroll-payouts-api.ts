import type {
  ApiErrorResponse,
  PayType,
  PayoutStatus,
  PayrollExportKind,
  PayrollPayoutRegisterItem,
  PayrollPayoutResult,
  PayrollStatementPayouts,
  PayslipDetail,
  PayslipListResponse,
} from '@izumrud/shared';
import { ApiError } from './errors';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export interface RegisterPayoutInput {
  amount: string;
  paidOn: string;
  method: string;
  reference?: string;
  requestKey: string;
}

/** Фильтры выгрузки — те же, что у списка ведомостей (сервер применяет их и права повторно). */
export interface PayrollExportQuery {
  organizationId: string;
  employeeId?: string;
  departmentId?: string;
  positionId?: string;
  branchId?: string;
  payType?: PayType;
  status?: 'UNRESOLVED' | 'OK';
  payoutStatus?: PayoutStatus;
  search?: string;
}

export interface DownloadedFile {
  blob: Blob;
  fileName: string;
}

function fileNameFrom(disposition: unknown, fallback: string): string {
  if (typeof disposition !== 'string') return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      return fallback;
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  return plain?.[1] ?? fallback;
}

function isErrorBody(v: unknown): v is ApiErrorResponse {
  return typeof v === 'object' && v !== null && 'statusCode' in v && 'message' in v;
}

/**
 * Скачивание файла через авторизованный http-клиент (Bearer + обновление сессии при 401).
 * Ответ-ошибка приходит как Blob: разбираем JSON, чтобы показать сообщение сервера (например, 409
 * «Шаблон не загружен»), а не общий текст axios. Публичных ссылок на файлы нет.
 */
async function getFile(
  url: string,
  params: Record<string, unknown> | undefined,
  fallbackName: string,
): Promise<DownloadedFile> {
  const res = await http.get<Blob>(url, {
    params,
    responseType: 'blob',
    // 401 остаётся ошибкой — его обрабатывает перехватчик (обновление сессии и повтор).
    validateStatus: (s) => s !== 401,
  });
  if (res.status >= 200 && res.status < 300) {
    return {
      blob: res.data,
      fileName: fileNameFrom(res.headers['content-disposition'], fallbackName),
    };
  }
  let body: unknown;
  try {
    body = JSON.parse(await res.data.text());
  } catch {
    body = null;
  }
  if (isErrorBody(body))
    throw new ApiError(
      body.statusCode,
      body.code,
      body.message,
      body.requestId,
      body.details,
      body.conflicts,
    );
  throw new ApiError(res.status, 'INTERNAL_ERROR', `HTTP ${res.status}`);
}

/** Выплаты, выгрузки и расчётный лист (ТЗ 2.3.12, 2.3.16, 2.3.17; B9). Суммы — строки сервера. */
export const payrollPayoutsApi = {
  async statementPayouts(statementId: string) {
    return (await http.get<PayrollStatementPayouts>(`/payroll/statements/${statementId}/payouts`))
      .data;
  },
  /** 201 — новая выплата, 200 — повтор с тем же requestKey (`reused`). */
  async register(statementId: string, body: RegisterPayoutInput) {
    return (
      await http.post<PayrollPayoutResult>(
        `/payroll/statements/${statementId}/payouts`,
        clean(body),
      )
    ).data;
  },
  async reverse(statementId: string, payoutId: string, reason: string, requestKey: string) {
    return (
      await http.post<PayrollPayoutResult>(
        `/payroll/statements/${statementId}/payouts/${payoutId}/cancel`,
        { reason, requestKey },
      )
    ).data;
  },
  async periodPayouts(month: string, q: { organizationId: string; employeeId?: string }) {
    return (
      await http.get<PayrollPayoutRegisterItem[]>(`/payroll/periods/${month}/payouts`, {
        params: clean(q),
      })
    ).data;
  },
  exportFile(month: string, kind: PayrollExportKind, q: PayrollExportQuery) {
    return getFile(
      `/payroll/periods/${month}/export`,
      { ...clean(q), kind },
      `payroll-${kind}-${month}.xlsx`,
    );
  },
  async myPayslips() {
    return (await http.get<PayslipListResponse>('/payroll/me/payslips')).data;
  },
  async myPayslip(id: string) {
    return (await http.get<PayslipDetail>(`/payroll/me/payslips/${id}`)).data;
  },
  myPayslipPdf(id: string, month: string) {
    return getFile(`/payroll/me/payslips/${id}/pdf`, undefined, `payslip-${month}.pdf`);
  },
  statementPayslipPdf(statementId: string, month: string) {
    return getFile(
      `/payroll/statements/${statementId}/payslip/pdf`,
      undefined,
      `payslip-${month}.pdf`,
    );
  },
};
