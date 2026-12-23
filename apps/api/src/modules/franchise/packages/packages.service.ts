import { Injectable, Logger } from '@nestjs/common';
import {
  type PackageReassignResultView,
  FEATURE_CATALOG,
  PERMISSIONS,
  type FeatureCode,
  type FranchisePackageAssignmentView,
  type FranchisePackageVersionView,
  type FranchisePackageView,
  type RoyaltyModel,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { activeFranchiseAssignmentWhere } from '../../access-control/access-control.service.js';
import { AuditService } from '../../audit/audit.service.js';
import type {
  PackageAssignDto,
  PackageReassignDto,
  PackageCreateDto,
  PackageUpdateDto,
  PackageVersionCreateDto,
} from '../franchise.dto.js';
import { assertNetworkScope, dateOnly, isoDate } from '../franchise-scope.js';

type Tx = Prisma.TransactionClient;
const P = PERMISSIONS;

type VersionRow = Prisma.FranchisePackageVersionGetPayload<object>;

export function versionView(v: VersionRow): FranchisePackageVersionView {
  return {
    id: v.id,
    packageId: v.packageId,
    version: v.version,
    features: v.features as FeatureCode[],
    royaltyModel: v.royaltyModel as RoyaltyModel,
    fixedAmount: v.fixedAmount?.toFixed(2) ?? null,
    percent: v.percent?.toString() ?? null,
    royaltyStartDate: isoDate(v.royaltyStartDate),
    paymentTermDays: v.paymentTermDays,
    comment: v.comment,
    createdAt: v.createdAt.toISOString(),
  };
}

/** Параметры версии для аудита «было/стало» (деньги — строки). */
function versionAudit(v: VersionRow | null): Record<string, unknown> | null {
  if (!v) return null;
  return {
    version: v.version,
    features: [...v.features].sort(),
    royaltyModel: v.royaltyModel,
    fixedAmount: v.fixedAmount?.toFixed(2) ?? null,
    percent: v.percent?.toString() ?? null,
    royaltyStartDate: isoDate(v.royaltyStartDate),
    paymentTermDays: v.paymentTermDays,
  };
}

/** Согласованность параметров роялти модели (ставок по умолчанию нет; ТЗ 2.5.9, ADR-065). */
export function royaltyIssues(
  dto: Pick<PackageVersionCreateDto, 'royaltyModel' | 'fixedAmount' | 'percent'>,
): string[] {
  const fixed =
    dto.fixedAmount !== undefined ? Number(dto.fixedAmount.replace(',', '.')) : undefined;
  const pct = dto.percent !== undefined ? Number(dto.percent.replace(',', '.')) : undefined;
  const issues: string[] = [];
  const needFixed = dto.royaltyModel === 'FIXED' || dto.royaltyModel === 'FIXED_PLUS_PERCENT';
  const needPercent =
    dto.royaltyModel === 'PERCENT_OF_PAID_MAIN_REVENUE' ||
    dto.royaltyModel === 'FIXED_PLUS_PERCENT';
  if (needFixed && !(fixed !== undefined && fixed > 0))
    issues.push('Для модели нужна фиксированная сумма > 0');
  if (!needFixed && fixed !== undefined) issues.push('Фиксированная сумма не применима к модели');
  if (needPercent && !(pct !== undefined && pct > 0 && pct <= 100))
    issues.push('Для модели нужен процент от 0 (искл.) до 100');
  if (!needPercent && pct !== undefined) issues.push('Процент не применим к модели');
  return issues;
}

@Injectable()
export class PackagesService {
  private readonly logger = new Logger(PackagesService.name);

  /** AppException отдаётся как есть; прочее — общий текст, детали только в серверный лог. */
  private safeMessage(e: unknown, fallback: string, organizationId: string): string {
    if (e instanceof AppException) return e.message;
    this.logger.error(
      `${fallback} (organizationId=${organizationId}): ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`,
    );
    return fallback;
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  featureCatalog() {
    return FEATURE_CATALOG;
  }

  private pkgView(
    p: Prisma.FranchisePackageGetPayload<{ include: { versions: true } }>,
  ): FranchisePackageView {
    const latest = p.versions[0] ?? null;
    return {
      id: p.id,
      code: p.code,
      name: p.name,
      description: p.description,
      status: p.status,
      latestVersion: latest ? versionView(latest) : null,
      createdAt: p.createdAt.toISOString(),
    };
  }

  async list(ctx: AccessContext): Promise<FranchisePackageView[]> {
    assertNetworkScope(ctx, P.FRANCHISE_READ);
    const rows = await this.prisma.franchisePackage.findMany({
      orderBy: { name: 'asc' },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    return rows.map((r) => this.pkgView(r));
  }

  async create(ctx: AccessContext, user: RequestUser, dto: PackageCreateDto, client: ClientInfo) {
    assertNetworkScope(ctx, P.FRANCHISE_PACKAGES_MANAGE);
    if (await this.prisma.franchisePackage.findUnique({ where: { code: dto.code } }))
      throw AppException.conflict('Пакет с таким кодом уже есть');
    const row = await this.prisma.$transaction(async (tx: Tx) => {
      const created = await tx.franchisePackage.create({
        data: {
          code: dto.code,
          name: dto.name,
          description: dto.description ?? null,
          createdById: user.id,
        },
        include: { versions: true },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.package.created',
          entityType: 'FranchisePackage',
          entityId: created.id,
          data: { code: dto.code, name: dto.name },
          client,
        },
        tx,
      );
      return created;
    });
    return this.pkgView(row);
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: PackageUpdateDto,
    client: ClientInfo,
  ) {
    assertNetworkScope(ctx, P.FRANCHISE_PACKAGES_MANAGE);
    const before = await this.prisma.franchisePackage.findUnique({ where: { id } });
    if (!before) throw AppException.notFound('Пакет не найден');
    const row = await this.prisma.$transaction(async (tx: Tx) => {
      const updated = await tx.franchisePackage.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
        },
        include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.package.updated',
          entityType: 'FranchisePackage',
          entityId: id,
          before: { name: before.name, description: before.description, status: before.status },
          after: { name: updated.name, description: updated.description, status: updated.status },
          client,
        },
        tx,
      );
      return updated;
    });
    return this.pkgView(row);
  }

  async versions(ctx: AccessContext, packageId: string) {
    assertNetworkScope(ctx, P.FRANCHISE_READ);
    if (
      !(await this.prisma.franchisePackage.findUnique({
        where: { id: packageId },
        select: { id: true },
      }))
    )
      throw AppException.notFound('Пакет не найден');
    const rows = await this.prisma.franchisePackageVersion.findMany({
      where: { packageId },
      orderBy: { version: 'desc' },
    });
    return rows.map(versionView);
  }

  /** Новая версия (старые неизменяемы). Аудит содержит параметры предыдущей и новой версии (было/стало). */
  async createVersion(
    ctx: AccessContext,
    user: RequestUser,
    packageId: string,
    dto: PackageVersionCreateDto,
    client: ClientInfo,
  ): Promise<FranchisePackageVersionView> {
    assertNetworkScope(ctx, P.FRANCHISE_PACKAGES_MANAGE);
    const issues = royaltyIssues(dto);
    if (issues.length) throw AppException.validation([{ field: 'royaltyModel', messages: issues }]);
    const row = await this.prisma.$transaction(async (tx: Tx) => {
      await tx.$queryRaw`SELECT id FROM franchise_packages WHERE id = ${packageId}::uuid FOR UPDATE`;
      const pkg = await tx.franchisePackage.findUnique({ where: { id: packageId } });
      if (!pkg) throw AppException.notFound('Пакет не найден');
      if (pkg.status !== 'ACTIVE') throw AppException.conflict('Пакет в архиве');
      const prev = await tx.franchisePackageVersion.findFirst({
        where: { packageId },
        orderBy: { version: 'desc' },
      });
      const created = await tx.franchisePackageVersion.create({
        data: {
          packageId,
          version: (prev?.version ?? 0) + 1,
          features: [...new Set(dto.features)],
          royaltyModel: dto.royaltyModel,
          fixedAmount:
            dto.fixedAmount !== undefined
              ? new Prisma.Decimal(dto.fixedAmount.replace(',', '.'))
              : null,
          percent:
            dto.percent !== undefined ? new Prisma.Decimal(dto.percent.replace(',', '.')) : null,
          royaltyStartDate: dateOnly(dto.royaltyStartDate),
          paymentTermDays: dto.paymentTermDays ?? null,
          comment: dto.comment ?? null,
          createdById: user.id,
        },
      });
      const items = dto.items ?? [];
      for (const [index, item] of items.entries()) {
        const quantity = new Prisma.Decimal(item.quantity.replace(',', '.'));
        if (quantity.lte(0))
          throw AppException.validation([
            { field: `items.${index}.quantity`, messages: ['Количество должно быть больше нуля'] },
          ]);
        await tx.franchisePackageItem.create({
          data: {
            packageVersionId: created.id,
            position: index + 1,
            kind: item.kind,
            name: item.name,
            unit: item.unit,
            quantity,
            dueOffsetDays: item.dueOffsetDays ?? null,
            responsible: item.responsible || null,
          },
        });
      }
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.package.version_created',
          entityType: 'FranchisePackage',
          entityId: packageId,
          before: versionAudit(prev),
          after: { ...versionAudit(created), itemsCount: items.length },
          client,
        },
        tx,
      );
      return created;
    });
    return versionView(row);
  }

  // ---- назначение пакета организации -------------------------------------------------------

  private assignmentView(
    a: Prisma.FranchisePackageAssignmentGetPayload<{
      include: { packageVersion: { include: { package: true } } };
    }>,
  ): FranchisePackageAssignmentView {
    return {
      id: a.id,
      organizationId: a.organizationId,
      packageVersion: {
        ...versionView(a.packageVersion),
        packageCode: a.packageVersion.package.code,
        packageName: a.packageVersion.package.name,
      },
      validFrom: a.validFrom.toISOString(),
      validTo: a.validTo?.toISOString() ?? null,
      reason: a.reason,
    };
  }

  async currentAssignment(organizationId: string, now = new Date()) {
    const a = await this.prisma.franchisePackageAssignment.findFirst({
      where: { organizationId, ...activeFranchiseAssignmentWhere(now) },
      orderBy: { validFrom: 'desc' },
      include: { packageVersion: { include: { package: true } } },
    });
    return a ? this.assignmentView(a) : null;
  }

  async organizationPackage(ctx: AccessContext, organizationId: string) {
    this.assertOrganizationRead(ctx, organizationId);
    await this.assertFranchiseOrg(organizationId);
    const rows = await this.prisma.franchisePackageAssignment.findMany({
      where: { organizationId },
      orderBy: { validFrom: 'desc' },
      include: { packageVersion: { include: { package: true } } },
    });
    const views = rows.map((r) => this.assignmentView(r));
    const now = Date.now();
    const current = views.find(
      (v) => Date.parse(v.validFrom) <= now && (!v.validTo || Date.parse(v.validTo) > now),
    );
    return { current: current ?? null, history: views };
  }

  private assertOrganizationRead(ctx: AccessContext, organizationId: string) {
    // Несуществующая и чужая организация неразличимы (404).
    if (!ctx.canAccess(P.FRANCHISE_READ, { organizationId }))
      throw AppException.notFound('Организация не найдена');
  }

  private async assertFranchiseOrg(organizationId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { type: true },
    });
    if (!org || org.type !== 'FRANCHISE') throw AppException.notFound('Организация не найдена');
  }

  /**
   * Назначить версию пакета (немедленно): действующее назначение закрывается, новое открывается в одной
   * транзакции; история сохраняется. Повторное назначение той же версии — 409.
   */
  async assign(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    dto: PackageAssignDto,
    client: ClientInfo,
  ) {
    assertNetworkScope(ctx, P.FRANCHISE_PACKAGES_MANAGE);
    await this.assertFranchiseOrg(organizationId);
    await this.prisma.$transaction((tx: Tx) =>
      this.assignInTx(tx, user, organizationId, dto.packageVersionId, dto.reason ?? null, client),
    );
    return this.organizationPackage(ctx, organizationId);
  }

  private async assignInTx(
    tx: Tx,
    user: RequestUser,
    organizationId: string,
    packageVersionId: string,
    reason: string | null,
    client: ClientInfo,
    expectFromVersionId?: string,
  ) {
    await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId}::uuid FOR UPDATE`;
    const version = await tx.franchisePackageVersion.findUnique({
      where: { id: packageVersionId },
      include: { package: true },
    });
    if (!version)
      throw AppException.validation([
        { field: 'packageVersionId', messages: ['Версия пакета не найдена'] },
      ]);
    if (version.package.status !== 'ACTIVE') throw AppException.conflict('Пакет в архиве');
    const open = await tx.franchisePackageAssignment.findFirst({
      where: { organizationId, validTo: null },
      include: { packageVersion: true },
    });
    if (open?.packageVersionId === version.id)
      throw AppException.conflict('Эта версия пакета уже назначена организации');
    if (expectFromVersionId && open?.packageVersionId !== expectFromVersionId)
      throw AppException.conflict('У организации уже другая версия пакета');
    let from = new Date();
    if (open) {
      if (open.validFrom >= from) from = new Date(open.validFrom.getTime() + 1);
      await tx.franchisePackageAssignment.update({
        where: { id: open.id },
        data: { validTo: from },
      });
    }
    await tx.franchisePackageAssignment.create({
      data: {
        organizationId,
        packageVersionId: version.id,
        validFrom: from,
        reason,
        createdById: user.id,
      },
    });
    await this.audit.record(
      {
        actorUserId: user.id,
        action: 'franchise.package.assigned',
        entityType: 'Organization',
        entityId: organizationId,
        organizationId,
        before: open
          ? { packageVersionId: open.packageVersionId, ...versionAudit(open.packageVersion) }
          : null,
        after: {
          packageVersionId: version.id,
          ...versionAudit(version),
          ...(expectFromVersionId ? { bulk: true } : {}),
        },
        client,
      },
      tx,
    );
  }

  /**
   * Массовый перевод организаций с версии N на более новую версию того же пакета. Явная операция (автоматически
   * версии не переводятся): по каждой организации — своя транзакция и своя запись аудита; сбой одной не откатывает
   * остальные. Можно передать подмножество организаций; без списка — все, кто сейчас на версии «с».
   */
  async reassignVersions(
    ctx: AccessContext,
    user: RequestUser,
    packageId: string,
    dto: PackageReassignDto,
    client: ClientInfo,
  ): Promise<PackageReassignResultView> {
    assertNetworkScope(ctx, P.FRANCHISE_PACKAGES_MANAGE);
    const [from, to] = await Promise.all([
      this.prisma.franchisePackageVersion.findFirst({
        where: { id: dto.fromVersionId, packageId },
      }),
      this.prisma.franchisePackageVersion.findFirst({
        where: { id: dto.toVersionId, packageId },
        include: { package: { select: { status: true } } },
      }),
    ]);
    if (!from || !to) throw AppException.notFound('Версия пакета не найдена в этом пакете');
    if (to.version <= from.version)
      throw AppException.validation([
        { field: 'toVersionId', messages: ['Целевая версия должна быть новее исходной'] },
      ]);
    if (to.package.status !== 'ACTIVE') throw AppException.conflict('Пакет в архиве');
    const current = await this.prisma.franchisePackageAssignment.findMany({
      where: {
        packageVersionId: from.id,
        validTo: null,
        ...(dto.organizationIds ? { organizationId: { in: dto.organizationIds } } : {}),
        organization: { type: 'FRANCHISE' },
      },
      select: { organizationId: true, organization: { select: { name: true } } },
      orderBy: { organizationId: 'asc' },
    });
    const rows: PackageReassignResultView['rows'] = [];
    for (const org of current) {
      const base = { organizationId: org.organizationId, organizationName: org.organization.name };
      try {
        await this.prisma.$transaction((tx: Tx) =>
          this.assignInTx(
            tx,
            user,
            org.organizationId,
            to.id,
            dto.reason ?? `Массовый перевод версии ${from.version} → ${to.version}`,
            client,
            from.id,
          ),
        );
        rows.push({ ...base, outcome: 'REASSIGNED', message: null });
      } catch (e) {
        rows.push({
          ...base,
          outcome: 'FAILED',
          message: this.safeMessage(e, 'Ошибка перевода', org.organizationId),
        });
      }
    }
    if (dto.organizationIds) {
      const found = new Set(current.map((c) => c.organizationId));
      for (const id of dto.organizationIds)
        if (!found.has(id))
          rows.push({
            organizationId: id,
            organizationName: null,
            outcome: 'SKIPPED',
            message: 'Организация не на исходной версии пакета',
          });
    }
    return {
      fromVersion: from.version,
      toVersion: to.version,
      totals: {
        reassigned: rows.filter((r) => r.outcome === 'REASSIGNED').length,
        skipped: rows.filter((r) => r.outcome === 'SKIPPED').length,
        failed: rows.filter((r) => r.outcome === 'FAILED').length,
      },
      rows,
    };
  }
}
