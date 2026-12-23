import { Injectable } from '@nestjs/common';
import {
  ACADEMY_CERTIFICATE_NOTICE,
  PERMISSIONS,
  type AcademyCertificateView,
  type Paginated,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { organizationsFor } from '../checklists/checklist-scope.js';
import { renderTablePdf } from '../document-templates/pdf-renderer.js';
import type { CertificateListQueryDto } from './academy.dto.js';

const P = PERMISSIONS;
type Row = Prisma.AcademyCertificateGetPayload<object>;

function view(c: Row): AcademyCertificateView {
  return {
    id: c.id,
    number: c.number,
    assignmentId: c.assignmentId,
    organizationId: c.organizationId,
    employeeId: c.employeeId,
    employeeName: c.employeeName,
    courseId: c.courseId,
    courseTitle: c.courseTitle,
    completedAt: c.completedAt.toISOString(),
    issuedAt: c.issuedAt.toISOString(),
    scorePercent: c.scorePercent?.toFixed(2) ?? null,
    passed: c.passed,
    notice: ACADEMY_CERTIFICATE_NOTICE,
  };
}

/** Сертификаты — записи, созданные только при фактическом завершении курса; PDF формируется из записи по запросу. */
@Injectable()
export class CertificatesService {
  constructor(private readonly prisma: PrismaService) {}

  async mine(user: RequestUser): Promise<AcademyCertificateView[]> {
    const emp = await this.prisma.employee.findUnique({
      where: { userId: user.id },
      select: { id: true },
    });
    if (!emp) return [];
    const rows = await this.prisma.academyCertificate.findMany({
      where: { employeeId: emp.id },
      orderBy: { issuedAt: 'desc' },
    });
    return rows.map(view);
  }

  async list(
    ctx: AccessContext,
    q: CertificateListQueryDto,
  ): Promise<Paginated<AcademyCertificateView>> {
    const orgs = await organizationsFor(this.prisma, ctx, [P.ACADEMY_ASSIGN]);
    const where: Prisma.AcademyCertificateWhereInput = {
      ...(orgs === 'all' ? {} : { organizationId: { in: orgs } }),
      ...(q.employeeId ? { employeeId: q.employeeId } : {}),
      ...(q.organizationId ? { organizationId: q.organizationId } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.academyCertificate.count({ where }),
      this.prisma.academyCertificate.findMany({
        where,
        orderBy: { issuedAt: 'desc' },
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

  /** PDF: владелец сертификата или уполномоченный по назначениям в области организации; иначе 404. */
  async pdf(ctx: AccessContext, user: RequestUser, id: string) {
    const c = await this.prisma.academyCertificate.findUnique({
      where: { id },
      include: { employee: { select: { userId: true } }, organization: { select: { name: true } } },
    });
    const owner = c?.employee.userId === user.id;
    if (!c || !(owner || ctx.canAccess(P.ACADEMY_ASSIGN, { organizationId: c.organizationId })))
      throw AppException.notFound('Сертификат не найден');
    const date = (d: Date) => d.toLocaleDateString('ru-RU', { timeZone: 'Asia/Almaty' });
    const rows: string[][] = [
      ['Сотрудник', c.employeeName],
      ['Организация', c.organization.name],
      ['Курс', c.courseTitle],
      ['Дата завершения', date(c.completedAt)],
      ['Дата выдачи', date(c.issuedAt)],
      ...(c.scorePercent
        ? [
            [
              'Результат теста',
              `${c.scorePercent.toFixed(2)} %${c.passed === true ? ' (порог пройден)' : ''}`,
            ],
          ]
        : []),
    ];
    const buffer = await renderTablePdf({
      title: `Сертификат № ${c.number}`,
      lines: [ACADEMY_CERTIFICATE_NOTICE],
      header: ['Показатель', 'Значение'],
      rows,
      numeric: [],
      footer: `Внутренний сертификат IZUMRUD № ${c.number}`,
    });
    return { buffer, fileName: `certificate-${c.number}.pdf` };
  }
}
