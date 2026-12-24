/**
 * Идемпотентный seed:
 *  1) справочник разрешений (из @izumrud/shared);
 *  2) системные роли; роли system_admin выдаются все разрешения.
 *     Разрешения остальных ролей — бизнес-решение (docs/open-questions.md), seed их не назначает;
 *  3) один администратор системы с областью «Сеть».
 * Пароль администратора берётся только из окружения (SEED_ADMIN_PASSWORD) и не хранится в репозитории.
 * Повторный запуск ничего не дублирует и не меняет пароль без SEED_ADMIN_RESET_PASSWORD=true.
 */
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  ACCOUNTING_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  ROLE_CODES,
  ROLE_LABELS,
} from '@izumrud/shared';
import argon2 from 'argon2';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { ARGON2_OPTIONS, PASSWORD_MIN_LENGTH } from '../src/modules/auth/password.service.js';

// .env читается только при локальном запуске (dotenv — devDependency).
// В production-образе переменные задаёт окружение контейнера.
try {
  const { config: loadEnv } = await import('dotenv');
  loadEnv({
    path: [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../../.env')],
    quiet: true,
  });
} catch {
  // dotenv не установлен — используем только переменные окружения процесса.
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Переменная окружения ${name} обязательна для seed`);
  return value;
}

async function main(): Promise<void> {
  const databaseUrl = requireEnv('DATABASE_URL');
  const adminEmail = requireEnv('SEED_ADMIN_EMAIL').toLowerCase();
  const adminPassword = requireEnv('SEED_ADMIN_PASSWORD');
  const adminFullName = process.env.SEED_ADMIN_FULL_NAME?.trim() || 'Администратор системы';
  const resetPassword = process.env.SEED_ADMIN_RESET_PASSWORD === 'true';

  if (adminPassword.length < PASSWORD_MIN_LENGTH || /CHANGE_ME/i.test(adminPassword)) {
    throw new Error(
      `SEED_ADMIN_PASSWORD должен быть не короче ${PASSWORD_MIN_LENGTH} символов и не быть примером`,
    );
  }

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  try {
    await prisma.$transaction(async (tx) => {
      for (const permission of PERMISSION_CATALOG) {
        await tx.permission.upsert({
          where: { code: permission.code },
          create: permission,
          update: { module: permission.module, description: permission.description },
        });
      }

      // Д1 (17.12.2026): разрешения «Отдела учёта» выдаются только при первом создании роли — дальнейшие
      // правки редактором ролей seed не перетирает. Роль никому не назначается.
      const accountingExisted = await tx.role.findUnique({
        where: { code: 'accounting' },
        select: { id: true },
      });
      for (const code of ROLE_CODES) {
        await tx.role.upsert({
          where: { code },
          create: { code, name: ROLE_LABELS[code], isSystem: true },
          update: { name: ROLE_LABELS[code], isSystem: true },
        });
      }

      if (!accountingExisted) {
        const accounting = await tx.role.findUniqueOrThrow({ where: { code: 'accounting' } });
        const perms = await tx.permission.findMany({
          where: { code: { in: [...ACCOUNTING_ROLE_PERMISSIONS] } },
          select: { id: true },
        });
        await tx.rolePermission.createMany({
          data: perms.map((p) => ({ roleId: accounting.id, permissionId: p.id })),
          skipDuplicates: true,
        });
      }

      const adminRole = await tx.role.findUniqueOrThrow({ where: { code: 'system_admin' } });
      const permissions = await tx.permission.findMany({ select: { id: true } });
      await tx.rolePermission.createMany({
        data: permissions.map((p) => ({ roleId: adminRole.id, permissionId: p.id })),
        skipDuplicates: true,
      });

      let admin = await tx.user.findUnique({ where: { email: adminEmail } });
      if (!admin) {
        admin = await tx.user.create({
          data: {
            email: adminEmail,
            fullName: adminFullName,
            passwordHash: await argon2.hash(adminPassword, ARGON2_OPTIONS),
            passwordChangedAt: new Date(),
          },
        });
        await tx.auditLog.create({
          data: {
            action: 'seed.admin_created',
            entityType: 'User',
            entityId: admin.id,
            diff: { email: adminEmail },
          },
        });
        console.log(`Создан администратор ${adminEmail}`);
      } else if (resetPassword) {
        await tx.user.update({
          where: { id: admin.id },
          data: {
            passwordHash: await argon2.hash(adminPassword, ARGON2_OPTIONS),
            passwordChangedAt: new Date(),
          },
        });
        await tx.refreshSession.updateMany({
          where: { userId: admin.id, revokedAt: null },
          data: { revokedAt: new Date(), revokedReason: 'password_reset' },
        });
        await tx.auditLog.create({
          data: { action: 'seed.admin_password_reset', entityType: 'User', entityId: admin.id },
        });
        console.log(`Пароль администратора ${adminEmail} обновлён, активные сессии отозваны`);
      } else {
        console.log(`Администратор ${adminEmail} уже существует — пароль не изменён`);
      }

      // Ф8 (Доработки 17.12.2026): ручной способ оплаты «Kaspi» с обязательным номером перевода — по
      // одному на организацию, идемпотентно (по названию). Платежи и прочие способы не затрагиваются;
      // автосверки с банком нет. Признак у существующих способов (карта/терминал) выставляет администратор.
      for (const org of await tx.organization.findMany({ select: { id: true } })) {
        const exists = await tx.paymentMethod.findFirst({
          where: { organizationId: org.id, name: 'Kaspi' },
          select: { id: true },
        });
        if (!exists)
          await tx.paymentMethod.create({
            data: {
              organizationId: org.id,
              name: 'Kaspi',
              channel: 'Перевод Kaspi (ручной ввод)',
              requiresReference: true,
            },
          });
      }

      const now = new Date();
      const existingAssignment = await tx.accessAssignment.findFirst({
        where: {
          userId: admin.id,
          roleId: adminRole.id,
          scopeType: 'NETWORK',
          validFrom: { lte: now },
          OR: [{ validTo: null }, { validTo: { gt: now } }],
        },
      });
      if (!existingAssignment) {
        const assignment = await tx.accessAssignment.create({
          data: { userId: admin.id, roleId: adminRole.id, scopeType: 'NETWORK' },
        });
        await tx.auditLog.create({
          data: {
            action: 'access.assignment_created',
            entityType: 'AccessAssignment',
            entityId: assignment.id,
            diff: { role: 'system_admin', scopeType: 'NETWORK', userId: admin.id },
          },
        });
      }
    });
    console.log(
      `Seed завершён: разрешений ${PERMISSION_CATALOG.length}, ролей ${ROLE_CODES.length}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
