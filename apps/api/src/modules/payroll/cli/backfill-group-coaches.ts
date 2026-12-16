/**
 * Backfill истории тренеров групп (M6, идемпотентно).
 *   pnpm --filter @izumrud/api payroll:backfill-group-coaches                # dry-run (по умолчанию)
 *   pnpm --filter @izumrud/api payroll:backfill-group-coaches -- --apply     # запись
 *   --organization=<uuid>  ограничить организацией
 * Вывод — только идентификаторы и даты (без ФИО/контактов).
 */
/* eslint-disable no-console -- CLI-команда: вывод результата в stdout */
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../../generated/prisma/client.js';
import type { PrismaService } from '../../../database/prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { backfillGroupCoachHistory } from '../group-coach-backfill.js';

try {
  const { config: loadEnv } = await import('dotenv');
  loadEnv({
    path: [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../../.env')],
    quiet: true,
  });
} catch {
  // dotenv не установлен — только переменные окружения процесса.
}

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const organizationId = args.find((a) => a.startsWith('--organization='))?.split('=')[1];
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL не задан');

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
try {
  const database = new URL(databaseUrl).pathname.replace(/^\//, '');
  console.log(`База: ${database}; режим: ${apply ? 'APPLY' : 'DRY-RUN'}`);
  const db = prisma as unknown as PrismaService;
  const r = await backfillGroupCoachHistory(db, new AuditService(db), {
    apply,
    ...(organizationId ? { organizationId } : {}),
  });
  console.log(
    JSON.stringify(
      {
        apply: r.apply,
        groups: r.groups,
        created: r.created,
        skipped: r.skipped,
        uncertain: r.uncertainGroups.length,
      },
      null,
      2,
    ),
  );
  for (const i of r.items) {
    console.log(
      [
        i.groupId,
        i.action,
        `outbox=${i.outboxEvents}`,
        `audit=${i.auditCoachChanges}`,
        `lessonMismatch=${i.lessonMismatches}`,
        i.uncertain ? 'UNCERTAIN' : 'ok',
        i.intervals.map((v) => `${v.coachId}[${v.from}..${v.to ?? ''}]${v.source}`).join(' '),
      ].join('\t'),
    );
  }
} finally {
  await prisma.$disconnect();
}
