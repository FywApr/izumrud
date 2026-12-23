import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  AUTH_COOKIES,
  FEATURE_CODES,
  PERMISSION_CATALOG,
  ROLE_CODES,
  ROLE_LABELS,
  type PermissionCode,
} from '@izumrud/shared';
import argon2 from 'argon2';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/bootstrap/configure-app.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { StorageService } from '../../src/modules/storage/storage.service.js';
import { Readable } from 'node:stream';
import type { ScopeType } from '../../src/generated/prisma/client.js';

export const WEB_ORIGIN = 'http://localhost:5173';
/** Пароль тестовых учётных записей (не используется нигде, кроме тестовой БД). */
export const TEST_PASSWORD = 'Test-Password-0001';

export interface TestApp {
  app: NestExpressApplication;
  prisma: PrismaService;
  close: () => Promise<void>;
}

/** In-memory хранилище для тестов (MinIO в CI не поднимается). */
export class FakeStorage {
  readonly objects = new Map<string, Buffer>();
  buildObjectKey(params: { organizationId: string; branchId?: string | null; category: string }) {
    return `org/${params.organizationId}/branch/${params.branchId ?? 'none'}/${params.category}/${Math.random().toString(16).slice(2)}`;
  }
  async putObject(key: string, body: Buffer) {
    this.objects.set(key, Buffer.from(body));
  }
  async getObjectStream(key: string) {
    const data = this.objects.get(key);
    if (!data) throw new Error('not found');
    return { stream: Readable.from([data]), contentLength: data.length };
  }
  async deleteObject(key: string) {
    this.objects.delete(key);
  }
  async checkHealth() {}
  async ensureBucket() {}
  onModuleInit() {}
  onModuleDestroy() {}
}

export async function createTestApp(options: { storage?: FakeStorage } = {}): Promise<TestApp> {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  if (options.storage) builder.overrideProvider(StorageService).useValue(options.storage);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app);
  await app.init();
  const prisma = app.get(PrismaService);
  return { app, prisma, close: () => app.close() };
}

/** Полная очистка тестовой БД (TRUNCATE не активирует триггер запрета UPDATE/DELETE аудита). */
export async function resetDatabase(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE franchise_report_types, franchise_report_settings, trial_offsets, accounting_coach_assignments, voucher_surcharge_options, bank_operation_events, bank_operations, payment_invoices, debt_snapshots, tariff_mass_recalculations, recalculation_requests, refunds, account_adjustments, payment_allocations, payments, charge_adjustments, charges, payment_methods, finance_periods, organization_finance_settings, schedule_outbox_events, trial_feedback_revisions, trial_feedback, trial_bookings, lesson_transfer_requests, attendance_mark_changes, attendance_marks, lesson_events, lessons, schedule_generation_state, school_holidays, group_tariff_overrides, notifications, task_attachments, task_events, generated_documents, document_template_versions, document_templates, child_work_statuses, tasks, accounting_request_type_configs, organization_task_settings, work_calendar_days, child_responsible_admins, child_contacts, organization_risk_settings, child_medical_suspensions, equipment_movements, equipment_items, equipment_categories, branch_profile_photos, branch_area_changes, branch_profiles, child_expulsions, service_change_request_events, service_change_requests, service_transfers, service_sales, child_service_condition_slots, child_service_conditions, child_services, tariff_price_version_branches, tariff_price_versions, tariff_branches, tariffs, schedule_slots, groups, halls, coach_branches, coaches, coach_categories, directions, parent_consents, child_documents, child_comments, child_status_history, child_parent_relations, child_branches, children, parents, files, external_references, import_batches, audit_logs, refresh_sessions, access_assignments, role_permissions, permissions, roles, users, branches, organizations RESTART IDENTITY CASCADE',
  );
}

let cachedHash: string | null = null;
async function passwordHash(): Promise<string> {
  cachedHash ??= await argon2.hash(TEST_PASSWORD, {
    type: argon2.argon2id,
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  });
  return cachedHash;
}

/** Справочники как в seed + явные разрешения ролей, нужные конкретному тесту. */
export async function seedCatalog(
  prisma: PrismaService,
  rolePermissions: Partial<Record<(typeof ROLE_CODES)[number], PermissionCode[]>> = {},
): Promise<void> {
  for (const permission of PERMISSION_CATALOG) {
    await prisma.permission.create({ data: permission });
  }
  for (const code of ROLE_CODES) {
    const permissions =
      code === 'system_admin'
        ? PERMISSION_CATALOG.map((p) => p.code)
        : (rolePermissions[code] ?? []);
    await prisma.role.create({
      data: {
        code,
        name: ROLE_LABELS[code],
        isSystem: true,
        permissions: {
          create: permissions.map((permissionCode) => ({
            permission: { connect: { code: permissionCode } },
          })),
        },
      },
    });
  }
}

export async function createUser(
  prisma: PrismaService,
  params: {
    email: string;
    fullName?: string;
    status?: 'ACTIVE' | 'BLOCKED';
    role?: (typeof ROLE_CODES)[number];
    scopeType?: ScopeType;
    organizationId?: string;
    branchId?: string;
    validTo?: Date;
    validFrom?: Date;
  },
) {
  const user = await prisma.user.create({
    data: {
      email: params.email,
      fullName: params.fullName ?? 'Тестовый Пользователь',
      status: params.status ?? 'ACTIVE',
      passwordHash: await passwordHash(),
    },
  });
  if (params.role) {
    const role = await prisma.role.findUniqueOrThrow({ where: { code: params.role } });
    await prisma.accessAssignment.create({
      data: {
        userId: user.id,
        roleId: role.id,
        scopeType: params.scopeType ?? 'NETWORK',
        organizationId: params.organizationId ?? null,
        branchId: params.branchId ?? null,
        ...(params.validFrom ? { validFrom: params.validFrom } : {}),
        ...(params.validTo ? { validTo: params.validTo } : {}),
      },
    });
  }
  return user;
}

export interface LoginResult {
  accessToken: string;
  cookies: string[];
  csrf: string;
  refresh: string;
}

export function parseCookies(setCookie: string[] | string | undefined): Record<string, string> {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const result: Record<string, string> = {};
  for (const raw of list) {
    const [pair] = raw.split(';');
    const index = pair?.indexOf('=') ?? -1;
    if (pair && index > 0) result[pair.slice(0, index)] = decodeURIComponent(pair.slice(index + 1));
  }
  return result;
}

export async function login(
  app: NestExpressApplication,
  email: string,
  password = TEST_PASSWORD,
): Promise<LoginResult> {
  const response = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .set('Origin', WEB_ORIGIN)
    .send({ email, password })
    .expect(200);
  const setCookie = response.headers['set-cookie'] as unknown as string[];
  const cookies = parseCookies(setCookie);
  return {
    accessToken: (response.body as { accessToken: string }).accessToken,
    cookies: setCookie,
    csrf: cookies[AUTH_COOKIES.CSRF] ?? '',
    refresh: cookies[AUTH_COOKIES.REFRESH] ?? '',
  };
}

export function cookieHeader(values: Record<string, string>): string {
  return Object.entries(values)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join('; ');
}

/**
 * Назначает организации-франчайзи пакет с указанными функциями (ADR-061: без активного пакета остаются только
 * функции ядра). По умолчанию — все функции, чтобы тесты изоляции данных проверяли именно изоляцию, а не гейтинг.
 */
export async function grantFranchisePackage(
  prisma: PrismaService,
  organizationId: string,
  features: readonly string[] = FEATURE_CODES,
): Promise<{ versionId: string }> {
  const pkg = await prisma.franchisePackage.create({
    data: { code: `test-${Math.random().toString(36).slice(2, 10)}`, name: 'Тестовый пакет' },
  });
  const version = await prisma.franchisePackageVersion.create({
    data: { packageId: pkg.id, version: 1, features: [...features], royaltyModel: 'NONE' },
  });
  await prisma.franchisePackageAssignment.create({
    data: {
      organizationId,
      packageVersionId: version.id,
      validFrom: new Date(Date.now() - 60_000),
    },
  });
  return { versionId: version.id };
}

/** Организация-франчайзи для фикстур: создаётся сразу с полным пакетом функций (см. grantFranchisePackage). */
export async function createFranchiseOrganization(
  prisma: PrismaService,
  args: Parameters<PrismaService['organization']['create']>[0],
) {
  const org = await prisma.organization.create(args);
  await grantFranchisePackage(prisma, org.id);
  return org;
}
