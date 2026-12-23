import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type FranchiseBankDetails,
  type FranchiseBranchDraft,
  type FranchiseContactPerson,
  type FranchiseLicense,
  type FranchiseRegistrationView,
  type Paginated,
} from '@izumrud/shared';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { AppException } from '../../../common/errors/app.exception.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma, type FranchiseRegistration } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import type {
  RegistrationApproveDto,
  RegistrationListQueryDto,
  RegistrationRejectDto,
  RegistrationUpdateDto,
} from '../franchise.dto.js';
import {
  DEFAULT_BRANCH_TIME_ZONE,
  assertNetworkScope,
  dateOnly,
  isoDate,
} from '../franchise-scope.js';
import {
  branchDraftIssues,
  missingRegistrationSteps,
  type RegistrationDraftData,
} from './registration-rules.js';

type Tx = Prisma.TransactionClient;
const P = PERMISSIONS;

function asJson<T>(value: unknown, fallback: T): T {
  return (value ?? fallback) as T;
}

function draftData(row: FranchiseRegistration): RegistrationDraftData {
  return {
    legalForm: row.legalForm,
    legalName: row.legalName,
    bin: row.bin,
    head: asJson<FranchiseContactPerson | null>(row.head, null),
    contacts: asJson<FranchiseContactPerson[]>(row.contacts, []),
    branches: asJson<FranchiseBranchDraft[]>(row.branches, []),
    bank: asJson<FranchiseBankDetails | null>(row.bank, null),
    packageVersionId: row.packageVersionId,
  };
}

/**
 * Пошаговая регистрация франчайзи (ТЗ 2.5.9): DRAFT → SUBMITTED → IN_REVIEW → APPROVED | REJECTED.
 * Все операции — только область «Сеть» (заявитель ещё не имеет организации). Организация и филиалы создаются
 * только при подтверждении, одной транзакцией с аудитом; существующие данные между организациями не переносятся.
 */
@Injectable()
export class RegistrationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private toView(
    row: FranchiseRegistration,
    documentsCount: number,
    packageId: string | null,
  ): FranchiseRegistrationView {
    const d = draftData(row);
    return {
      id: row.id,
      status: row.status,
      organizationId: row.organizationId,
      organizationName: row.organizationId ? row.legalName : null,
      company: {
        legalForm: row.legalForm,
        legalName: row.legalName,
        bin: row.bin,
        city: row.city,
        address: row.address,
        phone: row.phone,
      },
      head: d.head,
      contacts: d.contacts,
      branches: d.branches,
      bank: d.bank,
      licenses: asJson<FranchiseLicense[]>(row.licenses, []),
      packageVersionId: row.packageVersionId,
      packageId,
      contract: { number: row.contractNumber, date: isoDate(row.contractDate) },
      documentsCount,
      missingSteps: missingRegistrationSteps(d),
      submittedAt: row.submittedAt?.toISOString() ?? null,
      reviewStartedAt: row.reviewStartedAt?.toISOString() ?? null,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      decisionComment: row.decisionComment,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /** Пакет версии (для отображения «пакет» в заявке без отдельного запроса). */
  private async packageIds(versionIds: Array<string | null>): Promise<Map<string, string>> {
    const ids = [...new Set(versionIds.filter((x): x is string => !!x))];
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.franchisePackageVersion.findMany({
      where: { id: { in: ids } },
      select: { id: true, packageId: true },
    });
    return new Map(rows.map((r) => [r.id, r.packageId]));
  }

  private async packageIdOf(versionId: string | null): Promise<string | null> {
    return versionId ? ((await this.packageIds([versionId])).get(versionId) ?? null) : null;
  }

  private async load(id: string): Promise<FranchiseRegistration> {
    const row = await this.prisma.franchiseRegistration.findUnique({ where: { id } });
    if (!row) throw AppException.notFound('Заявка не найдена');
    return row;
  }

  async get(ctx: AccessContext, id: string): Promise<FranchiseRegistrationView> {
    assertNetworkScope(ctx, P.FRANCHISE_REGISTRATIONS_READ);
    const row = await this.load(id);
    const docs = await this.prisma.franchiseRegistrationDocument.count({
      where: { registrationId: id },
    });
    return this.toView(row, docs, await this.packageIdOf(row.packageVersionId));
  }

  async list(
    ctx: AccessContext,
    q: RegistrationListQueryDto,
  ): Promise<Paginated<FranchiseRegistrationView>> {
    assertNetworkScope(ctx, P.FRANCHISE_REGISTRATIONS_READ);
    const where: Prisma.FranchiseRegistrationWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.search
        ? {
            OR: [
              { legalName: { contains: q.search, mode: 'insensitive' } },
              { bin: { contains: q.search } },
            ],
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.franchiseRegistration.count({ where }),
      this.prisma.franchiseRegistration.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { _count: { select: { documents: true } } },
      }),
    ]);
    return {
      items: await (async () => {
        const packages = await this.packageIds(rows.map((r) => r.packageVersionId));
        return rows.map((r) =>
          this.toView(
            r,
            r._count.documents,
            r.packageVersionId ? (packages.get(r.packageVersionId) ?? null) : null,
          ),
        );
      })(),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: RegistrationUpdateDto,
    client: ClientInfo,
  ): Promise<FranchiseRegistrationView> {
    assertNetworkScope(ctx, P.FRANCHISE_REGISTRATIONS_MANAGE);
    const data = (await this.sectionData(dto)) as Omit<
      Prisma.FranchiseRegistrationUncheckedCreateInput,
      'createdById'
    >;
    const row = await this.prisma.$transaction(async (tx: Tx) => {
      const created = await tx.franchiseRegistration.create({
        data: { ...data, createdById: user.id },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.registration.created',
          entityType: 'FranchiseRegistration',
          entityId: created.id,
          data: { status: 'DRAFT' },
          client,
        },
        tx,
      );
      return created;
    });
    return this.toView(row, 0, await this.packageIdOf(row.packageVersionId));
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: RegistrationUpdateDto,
    client: ClientInfo,
  ): Promise<FranchiseRegistrationView> {
    assertNetworkScope(ctx, P.FRANCHISE_REGISTRATIONS_MANAGE);
    const data = await this.sectionData(dto);
    const row = await this.prisma.$transaction(async (tx: Tx) => {
      const res = await tx.franchiseRegistration.updateMany({
        where: { id, status: 'DRAFT' },
        data,
      });
      if (res.count === 0) {
        await this.load(id);
        throw AppException.conflict('Редактировать можно только черновик заявки');
      }
      // Без значений полей: ПДн руководителя/контактов и реквизиты в аудит не попадают.
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.registration.updated',
          entityType: 'FranchiseRegistration',
          entityId: id,
          data: {
            sections: Object.keys(dto).filter(
              (k) => (dto as Record<string, unknown>)[k] !== undefined,
            ),
          },
          client,
        },
        tx,
      );
      return tx.franchiseRegistration.findUniqueOrThrow({ where: { id } });
    });
    const docs = await this.prisma.franchiseRegistrationDocument.count({
      where: { registrationId: id },
    });
    return this.toView(row, docs, await this.packageIdOf(row.packageVersionId));
  }

  private async sectionData(
    dto: RegistrationUpdateDto,
  ): Promise<Prisma.FranchiseRegistrationUncheckedUpdateManyInput> {
    const data: Prisma.FranchiseRegistrationUncheckedUpdateManyInput = {};
    if (dto.company) {
      const c = dto.company;
      if (c.legalForm !== undefined) data.legalForm = c.legalForm;
      if (c.legalName !== undefined) data.legalName = c.legalName;
      if (c.bin !== undefined) data.bin = c.bin;
      if (c.city !== undefined) data.city = c.city;
      if (c.address !== undefined) data.address = c.address;
      if (c.phone !== undefined) data.phone = c.phone;
    }
    if (dto.head) data.head = dto.head as unknown as Prisma.InputJsonValue;
    if (dto.contacts) data.contacts = dto.contacts as unknown as Prisma.InputJsonValue;
    if (dto.branches) {
      const issues = branchDraftIssues(dto.branches as FranchiseBranchDraft[]);
      if (issues.length) throw AppException.validation([{ field: 'branches', messages: issues }]);
      data.branches = dto.branches as unknown as Prisma.InputJsonValue;
    }
    if (dto.bank) data.bank = dto.bank as unknown as Prisma.InputJsonValue;
    if (dto.licenses) data.licenses = dto.licenses as unknown as Prisma.InputJsonValue;
    if (dto.contract) {
      if (dto.contract.number !== undefined) data.contractNumber = dto.contract.number;
      if (dto.contract.date !== undefined) data.contractDate = dateOnly(dto.contract.date);
    }
    if (dto.packageVersionId) {
      const v = await this.prisma.franchisePackageVersion.findUnique({
        where: { id: dto.packageVersionId },
        select: { package: { select: { status: true } } },
      });
      if (!v || v.package.status !== 'ACTIVE')
        throw AppException.validation([
          { field: 'packageVersionId', messages: ['Версия пакета не найдена или пакет в архиве'] },
        ]);
      data.packageVersionId = dto.packageVersionId;
    }
    return data;
  }

  /** БИН не должен принадлежать действующему (не архивному) франчайзи или другой открытой заявке (Q-FR-08). */
  private async assertBinFree(db: Tx | PrismaService, bin: string, exceptRegistrationId: string) {
    const [profile, open] = await Promise.all([
      db.franchiseProfile.findFirst({
        where: { bin, status: { not: 'ARCHIVED' } },
        select: { organizationId: true },
      }),
      db.franchiseRegistration.findFirst({
        where: {
          bin,
          id: { not: exceptRegistrationId },
          status: { in: ['SUBMITTED', 'IN_REVIEW'] },
        },
        select: { id: true },
      }),
    ]);
    if (profile || open)
      throw AppException.conflict(
        'Организация с таким БИН уже подключена или находится на рассмотрении',
      );
  }

  private assertComplete(row: FranchiseRegistration) {
    const d = draftData(row);
    const missing = missingRegistrationSteps(d);
    if (missing.length)
      throw AppException.validation(
        missing.map((step) => ({ field: step, messages: ['Шаг регистрации не заполнен'] })),
      );
  }

  async submit(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    client: ClientInfo,
  ): Promise<FranchiseRegistrationView> {
    assertNetworkScope(ctx, P.FRANCHISE_REGISTRATIONS_MANAGE);
    const row = await this.load(id);
    if (row.status !== 'DRAFT') throw AppException.conflict('Заявка уже отправлена');
    this.assertComplete(row);
    await this.assertBinFree(this.prisma, row.bin as string, id);
    return this.transition(id, user, client, {
      from: ['DRAFT'],
      to: 'SUBMITTED',
      data: { submittedAt: new Date(), submittedById: user.id },
      action: 'franchise.registration.submitted',
    });
  }

  async startReview(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    client: ClientInfo,
  ): Promise<FranchiseRegistrationView> {
    assertNetworkScope(ctx, P.FRANCHISE_REGISTRATIONS_REVIEW);
    await this.load(id);
    return this.transition(id, user, client, {
      from: ['SUBMITTED'],
      to: 'IN_REVIEW',
      data: { reviewStartedAt: new Date(), reviewStartedById: user.id },
      action: 'franchise.registration.review_started',
    });
  }

  async reject(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: RegistrationRejectDto,
    client: ClientInfo,
  ): Promise<FranchiseRegistrationView> {
    assertNetworkScope(ctx, P.FRANCHISE_APPROVE);
    await this.load(id);
    return this.transition(id, user, client, {
      from: ['SUBMITTED', 'IN_REVIEW'],
      to: 'REJECTED',
      data: { decidedAt: new Date(), decidedById: user.id, decisionComment: dto.reason },
      action: 'franchise.registration.rejected',
    });
  }

  /** Атомарный переход статуса: `updateMany` с условием по текущему статусу — повторный запрос получает 409. */
  private async transition(
    id: string,
    user: RequestUser,
    client: ClientInfo,
    t: {
      from: Prisma.FranchiseRegistrationWhereInput['status'] & string[];
      to: 'SUBMITTED' | 'IN_REVIEW' | 'REJECTED';
      data: Prisma.FranchiseRegistrationUncheckedUpdateManyInput;
      action: string;
    },
  ): Promise<FranchiseRegistrationView> {
    const row = await this.prisma.$transaction(async (tx: Tx) => {
      const res = await tx.franchiseRegistration.updateMany({
        where: { id, status: { in: t.from as never } },
        data: { ...t.data, status: t.to },
      });
      if (res.count === 0) throw AppException.conflict('Недопустимый переход статуса заявки');
      await this.audit.record(
        {
          actorUserId: user.id,
          action: t.action,
          entityType: 'FranchiseRegistration',
          entityId: id,
          data: { to: t.to },
          client,
        },
        tx,
      );
      return tx.franchiseRegistration.findUniqueOrThrow({ where: { id } });
    });
    const docs = await this.prisma.franchiseRegistrationDocument.count({
      where: { registrationId: id },
    });
    return this.toView(row, docs, await this.packageIdOf(row.packageVersionId));
  }

  /**
   * Подтверждение (ТЗ 2.5.9, «подтверждает головной офис после проверки документов»): только из IN_REVIEW, с
   * явным подтверждением проверки. Одна транзакция: организация FRANCHISE → профиль → история статуса → филиалы
   * → назначение пакета → заявка APPROVED → аудит. Строка заявки блокируется (FOR UPDATE): повтор/конкурент
   * получает 409, дубликатов организаций нет.
   */
  async approve(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: RegistrationApproveDto,
    client: ClientInfo,
  ): Promise<FranchiseRegistrationView> {
    assertNetworkScope(ctx, P.FRANCHISE_APPROVE);
    await this.load(id);
    const result = await this.prisma.$transaction(async (tx: Tx) => {
      await tx.$queryRaw`SELECT id FROM franchise_registrations WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.franchiseRegistration.findUniqueOrThrow({ where: { id } });
      if (row.status !== 'IN_REVIEW')
        throw AppException.conflict('Подтвердить можно только заявку «На проверке»');
      this.assertComplete(row);
      await this.assertBinFree(tx, row.bin as string, id);
      const d = draftData(row);
      const version = await tx.franchisePackageVersion.findUnique({
        where: { id: row.packageVersionId as string },
        select: { id: true, package: { select: { status: true } } },
      });
      if (!version || version.package.status !== 'ACTIVE')
        throw AppException.conflict(
          'Пакет заявки недоступен (архив) — выберите другую версию пакета',
        );
      const now = new Date();

      const org = await tx.organization.create({
        data: { name: row.legalName as string, type: 'FRANCHISE' },
      });
      await tx.franchiseProfile.create({
        data: {
          organizationId: org.id,
          registrationId: row.id,
          legalForm: row.legalForm as 'TOO' | 'IP',
          legalName: row.legalName as string,
          bin: row.bin as string,
          city: row.city,
          address: row.address,
          phone: row.phone,
          contractNumber: row.contractNumber,
          contractDate: row.contractDate,
          bankDetails: (row.bank ?? Prisma.DbNull) as Prisma.InputJsonValue,
          licenseInfo: row.licenses as Prisma.InputJsonValue,
          head: (row.head ?? Prisma.DbNull) as Prisma.InputJsonValue,
          contacts: (row.contacts ?? []) as Prisma.InputJsonValue,
          status: 'ACTIVE',
          updatedById: user.id,
        },
      });
      await tx.franchiseStatusHistory.create({
        data: {
          organizationId: org.id,
          fromStatus: null,
          toStatus: 'ACTIVE',
          reason: 'Подключение франчайзи (заявка подтверждена)',
          changedById: user.id,
          changedAt: now,
        },
      });
      const branchIds: string[] = [];
      for (const b of d.branches) {
        const branch = await tx.branch.create({
          data: {
            organizationId: org.id,
            name: b.name,
            city: b.city,
            address: b.address,
            phone: b.phone ?? null,
            timeZone: b.timeZone || DEFAULT_BRANCH_TIME_ZONE,
            createdById: user.id,
            updatedById: user.id,
          },
        });
        branchIds.push(branch.id);
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'branch.created',
            entityType: 'Branch',
            entityId: branch.id,
            organizationId: org.id,
            branchId: branch.id,
            data: {
              name: b.name,
              type: 'FRANCHISE',
              city: b.city,
              source: 'franchise.registration',
            },
            client,
          },
          tx,
        );
      }
      await tx.franchisePackageAssignment.create({
        data: {
          organizationId: org.id,
          packageVersionId: version.id,
          validFrom: now,
          reason: 'Подключение франчайзи',
          createdById: user.id,
        },
      });
      const approved = await tx.franchiseRegistration.update({
        where: { id },
        data: {
          status: 'APPROVED',
          organizationId: org.id,
          decidedAt: now,
          decidedById: user.id,
          decisionComment: dto.comment ?? null,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.registration.approved',
          entityType: 'FranchiseRegistration',
          entityId: id,
          organizationId: org.id,
          data: {
            organizationId: org.id,
            branchIds,
            packageVersionId: version.id,
            documentsChecked: true,
          },
          client,
        },
        tx,
      );
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'organization.created',
          entityType: 'Organization',
          entityId: org.id,
          organizationId: org.id,
          data: { type: 'FRANCHISE', registrationId: id },
          client,
        },
        tx,
      );
      return approved;
    });
    const docs = await this.prisma.franchiseRegistrationDocument.count({
      where: { registrationId: id },
    });
    return this.toView(result, docs, await this.packageIdOf(result.packageVersionId));
  }
}
