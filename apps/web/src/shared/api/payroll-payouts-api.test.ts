import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './errors';

const getMock = vi.fn();
vi.mock('./http', () => ({ http: { get: (...a: unknown[]) => getMock(...a), post: vi.fn() } }));

const { payrollPayoutsApi } = await import('./payroll-payouts-api');

beforeEach(() => getMock.mockReset());

describe('payrollPayoutsApi: авторизованная загрузка файлов', () => {
  it('экспорт — через http-клиент (Bearer), с фильтрами и kind, имя файла из Content-Disposition', async () => {
    const blob = new Blob(['xlsx']);
    getMock.mockResolvedValue({
      status: 200,
      data: blob,
      headers: {
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent('Ведомости 2026-11.xlsx')}`,
      },
    });
    const f = await payrollPayoutsApi.exportFile('2026-11', 'statements', {
      organizationId: 'org1',
      branchId: 'b1',
      search: undefined,
      payType: 'FIXED',
    });
    expect(f.blob).toBe(blob);
    expect(f.fileName).toBe('Ведомости 2026-11.xlsx');
    const [url, config] = getMock.mock.calls[0] as [string, Record<string, unknown>];
    expect(url).toBe('/payroll/periods/2026-11/export');
    expect(config.responseType).toBe('blob');
    expect(config.params).toEqual({
      organizationId: 'org1',
      branchId: 'b1',
      payType: 'FIXED',
      kind: 'statements',
    });
    // 401 остаётся ошибкой для перехватчика (обновление сессии), остальные коды разбираются здесь.
    const validate = config.validateStatus as (s: number) => boolean;
    expect(validate(401)).toBe(false);
    expect(validate(409)).toBe(true);
  });

  it('ошибка в теле Blob превращается в ApiError с сообщением сервера (409 «Шаблон не загружен»)', async () => {
    getMock.mockResolvedValue({
      status: 409,
      headers: {},
      data: new Blob([
        JSON.stringify({
          statusCode: 409,
          code: 'CONFLICT',
          message: 'Шаблон не загружен: «Расчётный лист».',
        }),
      ]),
    });
    const err = await payrollPayoutsApi.myPayslipPdf('id1', '2026-11').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(409);
    expect((err as ApiError).message).toMatch(/Шаблон не загружен/);
    expect(getMock.mock.calls[0]![0]).toBe('/payroll/me/payslips/id1/pdf');
  });
});
