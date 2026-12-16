/**
 * Команда сопоставления coaches ↔ employees (идемпотентна).
 *   pnpm --filter @izumrud/api employees:map-coaches                 # dry-run (по умолчанию, без записи)
 *   pnpm --filter @izumrud/api employees:map-coaches -- --apply      # запись
 *   --organization=<uuid>  ограничить организацией
 * В выводе нет ФИО и контактов: только идентификаторы и действия.
 */
/* eslint-disable no-console -- CLI-команда: вывод результата в stdout */
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../../generated/prisma/client.js';
import type { PrismaService } from '../../../database/prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { mapCoachesToEmployees } from '../coach-mapping.js';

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
  const result = await mapCoachesToEmployees(db, new AuditService(db), {
    apply,
    ...(organizationId ? { organizationId } : {}),
  });
  console.log(JSON.stringify({ ...result, items: undefined }, null, 2));
  for (const item of result.items) {
    console.log(
      [
        item.coachId,
        item.action,
        item.matchedBy ?? '',
        item.employeeId ?? '',
        item.candidates ?? '',
      ]
        .filter((part) => part !== '')
        .join('\t'),
    );
  }
} finally {
  await prisma.$disconnect();
}
