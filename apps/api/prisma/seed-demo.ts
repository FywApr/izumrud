/**
 * Демо-данные для разработки и E2E (только синтетические значения, явно помеченные «Демо»).
 *  - организация и два филиала (бизнес-модуль «Филиалы» ещё не реализован, а дети требуют филиал);
 *  - роль `demo_branch_operator` (несистемная) с правами модуля «Дети и родители» без ИИН и медицины;
 *  - пользователь этой роли в первом филиале (E2E_BRANCH_USER_EMAIL / E2E_BRANCH_USER_PASSWORD);
 *  - один ребёнок во втором филиале — для проверки, что чужие данные недоступны.
 * Идемпотентен. Отказывается работать при NODE_ENV=production. Существующие данные не изменяет.
 */
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import argon2 from 'argon2';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { ARGON2_OPTIONS, PASSWORD_MIN_LENGTH } from '../src/modules/auth/password.service.js';

try {
  const { config: loadEnv } = await import('dotenv');
  loadEnv({
    path: [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../../.env')],
    quiet: true,
  });
} catch {
  // переменные задаёт окружение
}

const ORG_NAME = 'Демо-организация (тестовые данные)';
const BRANCH_1 = 'Демо-филиал Центральный';
const BRANCH_2 = 'Демо-филиал Северный';
const ROLE_CODE = 'demo_branch_operator';
const OPERATOR: PermissionCode[] = [
  PERMISSIONS.CHILDREN_READ,
  PERMISSIONS.CHILDREN_CREATE,
  PERMISSIONS.CHILDREN_UPDATE,
  PERMISSIONS.CHILDREN_ARCHIVE,
  PERMISSIONS.CHILDREN_HISTORY_READ,
  PERMISSIONS.PARENTS_READ,
  PERMISSIONS.PARENTS_CREATE,
  PERMISSIONS.PARENTS_UPDATE,
  PERMISSIONS.PARENTS_CONTACTS_READ,
  PERMISSIONS.DOCUMENTS_READ,
  PERMISSIONS.DOCUMENTS_UPLOAD,
];

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error('Демо-данные запрещены в production');
  const databaseUrl = process.env.DATABASE_URL;
  const email = process.env.E2E_BRANCH_USER_EMAIL?.trim().toLowerCase();
  const password = process.env.E2E_BRANCH_USER_PASSWORD ?? '';
  if (!databaseUrl || !email) throw new Error('Нужны DATABASE_URL и E2E_BRANCH_USER_EMAIL');
  if (password.length < PASSWORD_MIN_LENGTH || /CHANGE_ME/i.test(password)) {
    throw new Error(`E2E_BRANCH_USER_PASSWORD: не короче ${PASSWORD_MIN_LENGTH} символов`);
  }

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  try {
    const org =
      (await prisma.organization.findFirst({ where: { name: ORG_NAME } })) ??
      (await prisma.organization.create({ data: { name: ORG_NAME, type: 'OWN' } }));
    const branch = async (name: string) =>
      (await prisma.branch.findFirst({ where: { organizationId: org.id, name } })) ??
      (await prisma.branch.create({ data: { organizationId: org.id, name } }));
    const b1 = await branch(BRANCH_1);
    const b2 = await branch(BRANCH_2);

    const role = await prisma.role.upsert({
      where: { code: ROLE_CODE },
      create: {
        code: ROLE_CODE,
        name: 'Демо: оператор филиала',
        description: 'Только для разработки и E2E',
        isSystem: false,
      },
      update: {},
    });
    const permissions = await prisma.permission.findMany({ where: { code: { in: OPERATOR } } });
    await prisma.rolePermission.createMany({
      data: permissions.map((p) => ({ roleId: role.id, permissionId: p.id })),
      skipDuplicates: true,
    });

    const user =
      (await prisma.user.findUnique({ where: { email } })) ??
      (await prisma.user.create({
        data: {
          email,
          fullName: 'Демо Оператор Филиала',
          passwordHash: await argon2.hash(password, ARGON2_OPTIONS),
        },
      }));
    const assigned = await prisma.accessAssignment.findFirst({
      where: { userId: user.id, roleId: role.id, branchId: b1.id, validTo: null },
    });
    if (!assigned) {
      await prisma.accessAssignment.create({
        data: {
          userId: user.id,
          roleId: role.id,
          scopeType: 'BRANCH',
          organizationId: org.id,
          branchId: b1.id,
        },
      });
    }

    const foreignExists = await prisma.child.findFirst({
      where: { organizationId: org.id, lastName: 'Демо-Северный' },
    });
    if (!foreignExists) {
      await prisma.$transaction(async (tx) => {
        const child = await tx.child.create({
          data: {
            organizationId: org.id,
            lastName: 'Демо-Северный',
            firstName: 'Ребёнок',
            birthDate: new Date('2018-03-01T00:00:00.000Z'),
            status: 'COLD',
            searchName: 'демо-северный ребенок',
          },
        });
        await tx.childBranch.create({
          data: { childId: child.id, branchId: b2.id, organizationId: org.id },
        });
        await tx.childStatusHistory.create({
          data: { childId: child.id, newStatus: 'COLD', reason: 'Демо-данные' },
        });
      });
    }
    console.log(`Демо-данные готовы: ${ORG_NAME}; пользователь ${email} (филиал «${BRANCH_1}»)`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
