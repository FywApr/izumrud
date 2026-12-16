import { describe, expect, it } from 'vitest';
import type { PrismaService } from '../../../database/prisma.service.js';
import { PayrollPeriodGuard } from './period-guard.service.js';

function guardWith(found: boolean) {
  const calls: unknown[] = [];
  const prisma = {
    payrollPeriod: {
      findFirst: async (args: unknown) => {
        calls.push(args);
        return found ? { id: 'p' } : null;
      },
    },
  } as unknown as PrismaService;
  return { guard: new PayrollPeriodGuard(prisma), calls };
}

describe('PayrollPeriodGuard (B8)', () => {
  it('нет периодов не в черновике: изменения не блокируются', async () => {
    const { guard } = guardWith(false);
    await expect(guard.assertEditable('org', '2027-01-01')).resolves.toBeUndefined();
  });

  it('есть период этого или более позднего месяца не в DRAFT — 409 PAYROLL_PERIOD_LOCKED', async () => {
    const { guard, calls } = guardWith(true);
    await expect(guard.assertEditable('org', '2027-01-01')).rejects.toMatchObject({
      code: 'PAYROLL_PERIOD_LOCKED',
    });
    expect(calls[0]).toMatchObject({
      where: { organizationId: 'org', status: { not: 'DRAFT' } },
    });
  });
});
