import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type AcademyAttestationView, type Paginated } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { scopeWhere } from '../checklists/checklist-scope.js';
import { assertNetworkScope, dateOnly, isoDate } from '../franchise/franchise-scope.js';
import { employeeName } from './assignments.service.js';
import type { AttestationCreateDto, AttestationListQueryDto } from './academy.dto.js';

const P = PERMISSIONS;

const include = {
  employee: { select: { id: true, lastName: true, firstName: true, middleName: true } },
  recordedBy: { select: { id: true, fullName: true } },
} satisfies Prisma.AcademyAttestationInclude;
type Row = Prisma.AcademyAttestationGetPayload<{ include: typeof include }>;

function view(r: Row): AcademyAttestationView {
  return {
    id: r.id,
    organizationId: r.organizationId,
    employee: { id: r.employee.id, fullName: employeeName(r.employee) },
    courseId: r.courseId,
    result: r.result,
    comment: r.comment,
    attestedOn: isoDate(r.attestedOn) ?? '',
    recordedBy: r.recordedBy,
    createdAt: r.createdAt.toISOString(),
  };
}

/**
 * Аттестация (ТЗ 2.5.6, 2.5.12): ручная запись уполномоченного сотрудника ГО (`academy.attest`, область «Сеть»):
 * результат и комментарий. Результат не вычисляется системой; записи неизменяемы (триггер БД), исправление — новой записью.
 */
@Injectable()
export class AttestationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: AttestationCreateDto,
    client: ClientInfo,
  ) {
    assertNetworkScope(ctx, P.ACADEMY_ATTEST);
    const employee = await this.prisma.employee.findUnique({
      where: { id: dto.employeeId },
      select: { id: true, organizationId: true },
    });
    if (!employee) throw AppException.notFound('Сотрудник не найден');
    if (
      dto.courseId &&
      !(await this.prisma.academyCourse.findUnique({
        where: { id: dto.courseId },
        select: { id: true },
      }))
    )
      throw AppException.notFound('Курс не найден');
    const attestedOn = dateOnly(dto.attestedOn)!;
    if (attestedOn.getTime() > Date.now() + 24 * 3600 * 1000)
      throw AppException.validation([
        { field: 'attestedOn', messages: ['Дата аттестации не может быть в будущем'] },
      ]);
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.academyAttestation.create({
        data: {
          organizationId: employee.organizationId,
          employeeId: employee.id,
          courseId: dto.courseId ?? null,
          result: dto.result,
          comment: dto.comment || null,
          attestedOn,
          recordedById: user.id,
        },
        include,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'academy.attestation_recorded',
          entityType: 'AcademyAttestation',
          entityId: r.id,
          organizationId: r.organizationId,
          data: { employeeId: r.employeeId, result: r.result, courseId: r.courseId },
          client,
        },
        tx,
      );
      return r;
    });
    return view(row);
  }

  async list(
    ctx: AccessContext,
    q: AttestationListQueryDto,
  ): Promise<Paginated<AcademyAttestationView>> {
    const empty = {
      items: [],
      meta: { page: q.page, pageSize: q.pageSize, total: 0, totalPages: 0 },
    };
    const parts = scopeWhere(ctx, P.ACADEMY_ASSIGN, P.ACADEMY_ATTEST);
    if (!parts) return empty;
    // У записи только организация: условия по филиалу неприменимы — филиальная область даёт пустой результат.
    const orgParts = parts.filter(
      (p) => p.organizationId !== undefined || Object.keys(p).length === 0,
    );
    if (orgParts.length === 0) return empty;
    const where: Prisma.AcademyAttestationWhereInput = {
      AND: [
        { OR: orgParts.map((p) => (p.organizationId ? { organizationId: p.organizationId } : {})) },
        ...(q.employeeId ? [{ employeeId: q.employeeId }] : []),
        ...(q.organizationId ? [{ organizationId: q.organizationId }] : []),
      ],
    };
    const [total, rows] = await Promise.all([
      this.prisma.academyAttestation.count({ where }),
      this.prisma.academyAttestation.findMany({
        where,
        include,
        orderBy: [{ attestedOn: 'desc' }, { createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map(view),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  async mine(user: RequestUser): Promise<AcademyAttestationView[]> {
    const emp = await this.prisma.employee.findUnique({
      where: { userId: user.id },
      select: { id: true },
    });
    if (!emp) return [];
    const rows = await this.prisma.academyAttestation.findMany({
      where: { employeeId: emp.id },
      include,
      orderBy: [{ attestedOn: 'desc' }],
    });
    return rows.map(view);
  }
}
