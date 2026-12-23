import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AppException } from '../../common/errors/app.exception.js';
import { PackagesService } from './packages/packages.service.js';
import { RoyaltyService } from './royalty/royalty.service.js';

type WithSafe = { safeMessage(e: unknown, fallback: string, orgId: string): string };

describe.each([
  ['RoyaltyService', RoyaltyService],
  ['PackagesService', PackagesService],
])('%s.safeMessage', (_name, Cls) => {
  const svc = Object.create(Cls.prototype) as WithSafe & { logger: Logger };
  svc.logger = new Logger('test');

  it('сообщение AppException отдаётся как есть', () => {
    expect(svc.safeMessage(AppException.conflict('Период закрыт'), 'Ошибка', 'o')).toBe(
      'Период закрыт',
    );
  });

  it('прочие ошибки — общий текст; детали только в серверный лог', () => {
    const spy = vi.spyOn(svc.logger, 'error').mockImplementation(() => undefined);
    const secret = 'duplicate key value violates unique constraint "x_pkey" Key (iin)=(123)';
    expect(svc.safeMessage(new Error(secret), 'Ошибка расчёта', 'org-1')).toBe('Ошибка расчёта');
    expect(spy).toHaveBeenCalledOnce();
    expect(String(spy.mock.calls[0]?.[0])).toContain(secret);
    expect(svc.safeMessage('строка', 'Ошибка расчёта', 'org-1')).toBe('Ошибка расчёта');
  });
});
