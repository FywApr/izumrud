import type { PnlFixationInfo } from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { PnlFacts } from './pnl-domain.js';

type Db = Prisma.TransactionClient | PrismaService;

export interface LoadedSnapshot {
  id: string;
  version: number;
  month: string;
  organizationId: string;
  fixedAt: Date;
  fixedById: string;
  methodologyVersion: string;
  params: Record<string, unknown>;
  sourceRefs: Record<string, unknown>;
  facts: PnlFacts;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Снимок ОПиУ организации за месяц: заданная версия или последняя; null — месяц не зафиксирован. */
export async function findPnlSnapshot(
  db: Db,
  organizationId: string,
  month: string,
  version?: number,
): Promise<LoadedSnapshot | null> {
  const row = await db.analyticsPeriodSnapshot.findFirst({
    where: {
      kind: 'PNL',
      organizationId,
      month: new Date(`${month}T00:00:00.000Z`),
      ...(version ? { version } : {}),
    },
    orderBy: { version: 'desc' },
  });
  if (!row) {
    if (version) throw AppException.notFound('Версия фиксации не найдена');
    return null;
  }
  return {
    id: row.id,
    version: row.version,
    month: iso(row.month),
    organizationId,
    fixedAt: row.fixedAt,
    fixedById: row.fixedById,
    methodologyVersion: row.methodologyVersion,
    params: row.params as Record<string, unknown>,
    sourceRefs: row.sourceRefs as Record<string, unknown>,
    facts: row.payload as unknown as PnlFacts,
  };
}

export async function fixationInfo(db: Db, snap: LoadedSnapshot): Promise<PnlFixationInfo> {
  const [versions, user] = await Promise.all([
    db.analyticsPeriodSnapshot.findMany({
      where: {
        kind: 'PNL',
        organizationId: snap.organizationId,
        month: new Date(`${snap.month}T00:00:00.000Z`),
      },
      select: { id: true, version: true, fixedAt: true },
      orderBy: { version: 'asc' },
    }),
    db.user.findUnique({ where: { id: snap.fixedById }, select: { id: true, fullName: true } }),
  ]);
  return {
    id: snap.id,
    version: snap.version,
    fixedAt: snap.fixedAt.toISOString(),
    fixedBy: user ? { id: user.id, fullName: user.fullName } : null,
    methodologyVersion: snap.methodologyVersion,
    versions: versions.map((v) => ({
      id: v.id,
      version: v.version,
      fixedAt: v.fixedAt.toISOString(),
    })),
  };
}
