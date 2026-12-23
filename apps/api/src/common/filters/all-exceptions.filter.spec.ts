import { HttpStatus, type ArgumentsHost } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import { AppException } from '../errors/app.exception.js';
import {
  AllExceptionsFilter,
  DB_OVERLOADED_MESSAGE,
  isDbPoolTimeout,
} from './all-exceptions.filter.js';

function run(exception: unknown) {
  const json = vi.fn();
  const setHeader = vi.fn();
  const status = vi.fn(() => ({ json }));
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ id: 'req-1', path: '/children' }),
      getResponse: () => ({ headersSent: false, status, setHeader }),
    }),
  } as unknown as ArgumentsHost;
  new AllExceptionsFilter().catch(exception, host);
  return { status, json, setHeader };
}

describe('AllExceptionsFilter: исчерпание пула соединений', () => {
  it('ожидание соединения pg -> 503 SERVICE_UNAVAILABLE с Retry-After', () => {
    const out = run(new Error('timeout exceeded when trying to connect'));
    expect(out.status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(out.json.mock.calls[0]?.[0]).toMatchObject({
      statusCode: 503,
      code: 'SERVICE_UNAVAILABLE',
      message: DB_OVERLOADED_MESSAGE,
    });
    expect(out.setHeader).toHaveBeenCalledWith('Retry-After', '3');
  });

  it('Prisma «Unable to start a transaction in the given time» -> 503', () => {
    const error = new Prisma.PrismaClientKnownRequestError(
      'Transaction API error: Unable to start a transaction in the given time.',
      { code: 'P2028', clientVersion: 'test' },
    );
    expect(isDbPoolTimeout(error)).toBe(true);
    expect(run(error).status).toHaveBeenCalledWith(503);
  });

  it('P2024 (таймаут пула Prisma) и причина во вложенном cause -> 503', () => {
    const p2024 = new Prisma.PrismaClientKnownRequestError('pool', {
      code: 'P2024',
      clientVersion: 'test',
    });
    expect(isDbPoolTimeout(p2024)).toBe(true);
    const wrapped = new Error('query failed', {
      cause: new Error('timeout exceeded when trying to connect'),
    });
    expect(isDbPoolTimeout(wrapped)).toBe(true);
  });

  it('прочие ошибки остаются 500, AppException — без изменений', () => {
    expect(isDbPoolTimeout(new Error('boom'))).toBe(false);
    const out = run(new Error('boom'));
    expect(out.status).toHaveBeenCalledWith(500);
    expect(out.setHeader).not.toHaveBeenCalled();
    expect(run(AppException.notFound('нет')).status).toHaveBeenCalledWith(404);
  });
});
