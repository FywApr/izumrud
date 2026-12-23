import type { Queue } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { AppException } from '../../../common/errors/app.exception.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { QueueMonitorService } from './queue-monitor.service.js';

const ctx = {
  has: () => true,
  scopeFilter: () => ({ kind: 'all' }),
} as unknown as AccessContext;
const user = { id: 'u1' } as never;
const client = {} as never;

function setup(opts: { resetCount: number; retryFails?: boolean }) {
  const job = {
    data: { exportId: 'exp-1' },
    isFailed: vi.fn().mockResolvedValue(true),
    retry: opts.retryFails
      ? vi.fn().mockRejectedValue(new Error('redis down'))
      : vi.fn().mockResolvedValue(undefined),
  };
  const updateMany = vi
    .fn()
    .mockResolvedValueOnce({ count: opts.resetCount })
    .mockResolvedValue({ count: 1 });
  const findUnique = vi.fn().mockResolvedValue({ id: 'exp-1', organizationId: 'org-1' });
  const prisma = { reportExport: { updateMany, findUnique } };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const svc = new QueueMonitorService({} as never, {} as never, prisma as never, audit as never);
  const queues = (svc as unknown as { queues: Map<string, Queue> }).queues;
  queues.set('analytics-export', { getJob: () => Promise.resolve(job) } as unknown as Queue);
  return { svc, job, updateMany, audit };
}

describe('QueueMonitorService.retryJob — выгрузки отчётов', () => {
  it('проваленная выгрузка возвращается в очередь, затем задание повторяется', async () => {
    const { svc, job, updateMany, audit } = setup({ resetCount: 1 });
    await expect(svc.retryJob(ctx, user, 'analytics-export', 'j1', client)).resolves.toMatchObject({
      retried: true,
    });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'exp-1', status: 'FAILED' },
      data: { status: 'QUEUED', error: null, startedAt: null, finishedAt: null },
    });
    expect(job.retry).toHaveBeenCalledOnce();
    expect(audit.record).toHaveBeenCalledOnce();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        data: expect.objectContaining({ exportId: 'exp-1' }),
      }),
    );
  });

  it('выгрузка не в состоянии «Ошибка» — 409, задание не повторяется', async () => {
    const { svc, job } = setup({ resetCount: 0 });
    await expect(svc.retryJob(ctx, user, 'analytics-export', 'j1', client)).rejects.toBeInstanceOf(
      AppException,
    );
    expect(job.retry).not.toHaveBeenCalled();
  });

  it('сбой повтора возвращает выгрузку в «Ошибка»', async () => {
    const { svc, updateMany } = setup({ resetCount: 1, retryFails: true });
    await expect(svc.retryJob(ctx, user, 'analytics-export', 'j1', client)).rejects.toThrow(
      'redis down',
    );
    expect(updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: 'exp-1', status: 'QUEUED' },
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
  });
});
