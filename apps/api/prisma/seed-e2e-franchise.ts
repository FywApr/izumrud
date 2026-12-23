/**
 * БЕЗОПАСНЫЕ ТЕСТОВЫЕ РОЛИ франчайзинга — только для изолированного E2E-стенда (БД с суффиксом `_e2e`).
 * Не вызывается из `seed.ts` и не создаёт ролей в dev/prod: проект не назначает права ролям без решения заказчика
 * (Q-FR-04), а эти наборы служат лишь для проверки интерфейса в E2E. Роли несистемные, названия — «Тест: …».
 * Идемпотентно; пароли берутся из окружения (E2E_FRANCHISE_PASSWORD), в коде секретов нет; без пароля — пропуск.
 *
 *  - franchise_manager_test      — головной офис (область «Сеть»): ведение франчайзи, пакеты, роялти, контроль, аудиты
 *    (два пользователя: franchise-manager-test@e2e.test и franchise-manager2-test@e2e.test — для создания/утверждения методики);
 *  - franchise_owner_test        — владелец франчайзи (область «Организация» тестового франчайзи);
 *  - franchise_branch_admin_test — администратор филиала франчайзи (область «Филиал» тестового франчайзи).
 */
import {
  FEATURE_CODES,
  PERMISSION_CATALOG,
  PERMISSIONS,
  type PermissionCode,
} from '@izumrud/shared';
import argon2 from 'argon2';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { ARGON2_OPTIONS, PASSWORD_MIN_LENGTH } from '../src/modules/auth/password.service.js';

const P = PERMISSIONS;
const has = (p: string, prefixes: readonly string[]) => prefixes.some((x) => p.startsWith(x));
const codes = PERMISSION_CATALOG.map((p) => p.code);

/** Головной офис: все разрешения франчайзинга и контроля качества, без управления доступом и пользователями. */
const MANAGER: PermissionCode[] = codes.filter(
  (c) =>
    has(c, [
      'franchise.',
      'royalty.',
      'standards.',
      'audits.',
      'checklists.',
      'library.',
      'academy.',
    ]) ||
    (
      [
        P.TASKS_READ,
        P.TASKS_CREATE,
        P.TASKS_PROCESS,
        P.TASKS_APPROVE,
        P.BRANCHES_READ,
        P.FILES_READ,
      ] as readonly string[]
    ).includes(c),
);

/** Действия головного офиса, которых нет у владельца франчайзи. */
const HQ_ONLY: PermissionCode[] = [
  P.FRANCHISE_REGISTRATIONS_READ,
  P.FRANCHISE_REGISTRATIONS_MANAGE,
  P.FRANCHISE_REGISTRATIONS_REVIEW,
  P.FRANCHISE_APPROVE,
  P.FRANCHISE_PACKAGES_MANAGE,
  P.FRANCHISE_STATUS_MANAGE,
  P.FRANCHISE_NETWORK_READ,
  P.FRANCHISE_LAUNCH_APPROVE,
  P.FRANCHISE_FULFILLMENT_MANAGE,
  P.FRANCHISE_REPORTS_REVIEW,
  P.FRANCHISE_REPORT_TYPES_MANAGE,
  P.FRANCHISE_REPORTS_SETTINGS_MANAGE,
  P.FRANCHISE_RESTRICTIONS_MANAGE,
  P.FRANCHISE_RECOMMENDATIONS_MANAGE,
  P.FRANCHISE_APPEALS_ANSWER,
  P.ROYALTY_CALCULATE,
  P.ROYALTY_PAYMENTS_MANAGE,
  P.ROYALTY_ADJUST,
  P.STANDARDS_MANAGE,
  P.AUDITS_CONDUCT,
  P.AUDITS_MANAGE,
  P.LIBRARY_MANAGE,
  P.ACADEMY_MANAGE,
  P.ACADEMY_ATTEST,
];

const OWNER: PermissionCode[] = [
  ...MANAGER.filter((c) => !HQ_ONLY.includes(c)),
  P.API_CLIENTS_MANAGE,
];

const BRANCH_ADMIN: PermissionCode[] = [
  P.FRANCHISE_READ,
  P.FRANCHISE_OVERVIEW_READ,
  P.FRANCHISE_LAUNCH_READ,
  P.FRANCHISE_FULFILLMENT_READ,
  P.FRANCHISE_REPORTS_READ,
  P.FRANCHISE_RECOMMENDATIONS_READ,
  P.FRANCHISE_APPEALS_READ,
  P.ROYALTY_READ,
  P.STANDARDS_READ,
  P.AUDITS_READ,
  P.CHECKLISTS_READ,
  P.CHECKLISTS_EXECUTE,
  P.LIBRARY_READ,
  P.ACADEMY_READ,
  P.TASKS_READ,
  P.TASKS_CREATE,
  P.BRANCHES_READ,
].filter((c) => codes.includes(c));

const ROLES = [
  { code: 'franchise_manager_test', name: 'Тест: франчайзинг-менеджер (ГО)', permissions: MANAGER },
  { code: 'franchise_owner_test', name: 'Тест: владелец франчайзи', permissions: OWNER },
  {
    code: 'franchise_branch_admin_test',
    name: 'Тест: администратор филиала франчайзи',
    permissions: BRANCH_ADMIN,
  },
] as const;

const ORG_NAME = 'E2E-франчайзи (тестовые данные)';
const BRANCH_NAME = 'E2E-филиал франчайзи';
const USERS = [
  {
    email: 'franchise-manager-test@e2e.test',
    name: 'E2E Франчайзинг-менеджер',
    role: 'franchise_manager_test',
    scope: 'NETWORK',
  },
  // Второй пользователь области «Сеть»: методику создаёт один, утверждает другой (нельзя утвердить свою версию).
  {
    email: 'franchise-manager2-test@e2e.test',
    name: 'E2E Франчайзинг-менеджер 2 (утверждающий)',
    role: 'franchise_manager_test',
    scope: 'NETWORK',
  },
  {
    email: 'franchise-owner-test@e2e.test',
    name: 'E2E Владелец франчайзи',
    role: 'franchise_owner_test',
    scope: 'ORGANIZATION',
  },
  {
    email: 'franchise-branch-admin-test@e2e.test',
    name: 'E2E Администратор филиала',
    role: 'franchise_branch_admin_test',
    scope: 'BRANCH',
  },
] as const;

/** Имя БД E2E-стенда оканчивается на `_e2e`; иначе (dev/prod/test) ничего не создаётся. */
export function isE2eDatabase(databaseUrl: string | undefined): boolean {
  if (!databaseUrl) return false;
  try {
    return new URL(databaseUrl).pathname.replace(/^\//, '').endsWith('_e2e');
  } catch {
    return false;
  }
}

export async function seedE2eFranchise(prisma: PrismaClient, databaseUrl: string | undefined) {
  if (process.env.NODE_ENV === 'production' || !isE2eDatabase(databaseUrl))
    return 'пропущено (не E2E-БД)';
  const password = process.env.E2E_FRANCHISE_PASSWORD ?? '';
  if (password.length < PASSWORD_MIN_LENGTH || /CHANGE_ME/i.test(password))
    return 'пропущено (E2E_FRANCHISE_PASSWORD не задан)';

  const permRows = await prisma.permission.findMany();
  const idByCode = new Map(permRows.map((p) => [p.code, p.id]));
  const roleIds = new Map<string, string>();
  for (const r of ROLES) {
    const role = await prisma.role.upsert({
      where: { code: r.code },
      create: { code: r.code, name: r.name, description: 'Только для E2E', isSystem: false },
      update: {},
    });
    roleIds.set(r.code, role.id);
    await prisma.rolePermission.createMany({
      data: r.permissions
        .map((c) => idByCode.get(c))
        .filter((id): id is string => !!id)
        .map((permissionId) => ({ roleId: role.id, permissionId })),
      skipDuplicates: true,
    });
  }

  const org =
    (await prisma.organization.findFirst({ where: { name: ORG_NAME } })) ??
    (await prisma.organization.create({ data: { name: ORG_NAME, type: 'FRANCHISE' } }));
  const branch =
    (await prisma.branch.findFirst({ where: { organizationId: org.id, name: BRANCH_NAME } })) ??
    (await prisma.branch.create({ data: { organizationId: org.id, name: BRANCH_NAME } }));
  // Карточка франчайзи и пакет со всеми функциями: без пакета действует только ядро (ADR-061).
  if (!(await prisma.franchiseProfile.findUnique({ where: { organizationId: org.id } })))
    await prisma.franchiseProfile.create({
      data: {
        organizationId: org.id,
        legalForm: 'TOO',
        legalName: ORG_NAME,
        bin: '000000000001',
        city: 'Тест',
      },
    });
  if (!(await prisma.franchisePackageAssignment.findFirst({ where: { organizationId: org.id } }))) {
    const pkg =
      (await prisma.franchisePackage.findUnique({ where: { code: 'e2e-full' } })) ??
      (await prisma.franchisePackage.create({
        data: { code: 'e2e-full', name: 'E2E: все функции (тест)' },
      }));
    const version =
      (await prisma.franchisePackageVersion.findFirst({ where: { packageId: pkg.id } })) ??
      (await prisma.franchisePackageVersion.create({
        data: { packageId: pkg.id, version: 1, features: [...FEATURE_CODES], royaltyModel: 'NONE' },
      }));
    await prisma.franchisePackageAssignment.create({
      data: {
        organizationId: org.id,
        packageVersionId: version.id,
        validFrom: new Date(Date.now() - 60_000),
        reason: 'E2E',
      },
    });
  }

  for (const u of USERS) {
    const user =
      (await prisma.user.findUnique({ where: { email: u.email } })) ??
      (await prisma.user.create({
        data: {
          email: u.email,
          fullName: u.name,
          passwordHash: await argon2.hash(password, ARGON2_OPTIONS),
        },
      }));
    const roleId = roleIds.get(u.role) as string;
    const exists = await prisma.accessAssignment.findFirst({
      where: { userId: user.id, roleId, validTo: null },
    });
    if (!exists)
      await prisma.accessAssignment.create({
        data: {
          userId: user.id,
          roleId,
          scopeType: u.scope,
          organizationId: u.scope === 'NETWORK' ? null : org.id,
          branchId: u.scope === 'BRANCH' ? branch.id : null,
        },
      });
  }
  return `роли ${ROLES.map((r) => r.code).join(', ')}; организация «${ORG_NAME}»`;
}
