import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ThrottlerException, ThrottlerStorageService } from '@nestjs/throttler';
import { describe, expect, it } from 'vitest';
import { AppException } from '../../../common/errors/app.exception.js';
import { ApiKeyThrottlerGuard, type ApiKeyGuard } from './api-key.guard.js';

type Req = {
  ip: string;
  headers: Record<string, string>;
  apiClient?: { id: string };
};

function ctx(req: Req): ExecutionContext {
  const res = { header: () => res };
  class Dummy {}
  return {
    getClass: () => Dummy,
    getHandler: () => () => undefined,
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ExecutionContext;
}

describe('ApiKeyThrottlerGuard (M-2)', () => {
  // Подлинный секрет известен только владельцу; «фальшивый» токен с тем же префиксом не проходит аутентификацию.
  const apiKeyGuard = {
    canActivate: (c: ExecutionContext) => {
      const req = c.switchToHttp().getRequest<Req>();
      if (req.headers.authorization !== 'Bearer valid')
        throw AppException.unauthorized('Ключ API недействителен');
      req.apiClient = { id: 'key-1' };
      return Promise.resolve(true);
    },
  } as unknown as ApiKeyGuard;

  async function makeGuard(limit: number) {
    const guard = new ApiKeyThrottlerGuard(
      { throttlers: [{ name: 'session', ttl: 60_000, limit }] },
      new ThrottlerStorageService(),
      new Reflector(),
      apiKeyGuard,
    );
    await guard.onModuleInit();
    return guard;
  }

  it('невалидные запросы считаются по IP и не расходуют лимит ключа', async () => {
    const guard = await makeGuard(3);
    const forged = () => ({ ip: '10.0.0.1', headers: { authorization: 'Bearer forged' } }) as Req;
    const outcomes: string[] = [];
    for (let i = 0; i < 5; i++) {
      try {
        await guard.canActivate(ctx(forged()));
        outcomes.push('ok');
      } catch (e) {
        outcomes.push(
          e instanceof ThrottlerException ? '429' : e instanceof AppException ? '401' : 'other',
        );
      }
    }
    expect(outcomes).toEqual(['401', '401', '401', '429', '429']);
    // Владелец ключа с того же IP: счётчик ключа не тронут (считается по `api:<id>`, а не по IP).
    const okReq: Req = { ip: '10.0.0.2', headers: { authorization: 'Bearer valid' } };
    expect(await guard.canActivate(ctx(okReq))).toBe(true);
    expect(okReq.apiClient?.id).toBe('key-1');
  });

  it('аутентифицированные запросы считаются на ключ независимо от IP', async () => {
    const guard = await makeGuard(2);
    const mk = (ip: string): Req => ({ ip, headers: { authorization: 'Bearer valid' } });
    expect(await guard.canActivate(ctx(mk('1.1.1.1')))).toBe(true);
    expect(await guard.canActivate(ctx(mk('2.2.2.2')))).toBe(true);
    await expect(guard.canActivate(ctx(mk('3.3.3.3')))).rejects.toBeInstanceOf(ThrottlerException);
  });

  it('429 содержит стандартный заголовок Retry-After', async () => {
    const guard = await makeGuard(1);
    const headers: Record<string, string> = {};
    const res = {
      header: (n: string, v: string) => {
        headers[n] = String(v);
        return res;
      },
    };
    const mkCtx = (req: Req) =>
      ({
        getClass: () => class {},
        getHandler: () => () => undefined,
        switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
      }) as unknown as ExecutionContext;
    const mk = (): Req => ({ ip: '1.1.1.1', headers: { authorization: 'Bearer valid' } });
    expect(await guard.canActivate(mkCtx(mk()))).toBe(true);
    await expect(guard.canActivate(mkCtx(mk()))).rejects.toBeInstanceOf(ThrottlerException);
    expect(Number(headers['Retry-After'])).toBeGreaterThan(0);
  });
});
