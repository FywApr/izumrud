import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type AcademyCourseDetailView,
  type AcademyCourseItemView,
  type AcademyCourseView,
  type AcademyTestView,
  type Paginated,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { organizationsFor } from '../checklists/checklist-scope.js';
import { assertNetworkScope } from '../franchise/franchise-scope.js';
import { validateTestDraft } from './academy-domain.js';
import type {
  CourseCreateDto,
  CourseListQueryDto,
  CourseUpdateDto,
  TestDto,
} from './academy.dto.js';

const P = PERMISSIONS;
const READ = [P.ACADEMY_READ, P.ACADEMY_MANAGE] as const;

export const courseInclude = {
  items: {
    orderBy: { position: 'asc' as const },
    include: {
      material: { include: { versions: { orderBy: { version: 'desc' as const }, take: 1 } } },
    },
  },
  test: {
    include: {
      questions: {
        orderBy: { position: 'asc' as const },
        include: { options: { orderBy: { position: 'asc' as const } } },
      },
    },
  },
} satisfies Prisma.AcademyCourseInclude;

export type CourseRow = Prisma.AcademyCourseGetPayload<{ include: typeof courseInclude }>;

export function itemView(i: CourseRow['items'][number]): AcademyCourseItemView {
  const current = i.material.versions[0];
  return {
    id: i.id,
    position: i.position,
    material: {
      id: i.material.id,
      title: i.material.title,
      kind: i.material.kind,
      archived: i.material.archivedAt !== null,
      currentVersion: current?.version ?? null,
      updatedAt: i.material.updatedAt.toISOString(),
    },
  };
}

export function testView(t: NonNullable<CourseRow['test']>, withKey: boolean): AcademyTestView {
  return {
    id: t.id,
    title: t.title,
    passingPercent: t.passingPercent,
    maxAttempts: t.maxAttempts,
    questions: t.questions.map((q) => ({
      id: q.id,
      position: q.position,
      text: q.text,
      kind: q.kind,
      options: q.options.map((o) => ({
        id: o.id,
        text: o.text,
        ...(withKey ? { isCorrect: o.isCorrect } : {}),
      })),
    })),
  };
}

/**
 * Курсы академии (ТЗ 2.5.6, 2.5.12; ADR-072). Сетевой курс (`organization_id = NULL`) ведёт только «Сеть», читают
 * все области с `academy.read` (ADR-063). Состав и тест меняются только в DRAFT (триггеры БД); опубликованный курс
 * неизменяем — правка через копию. Правильные ответы теста получает только управляющий.
 */
@Injectable()
export class CoursesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  manageAll(ctx: AccessContext): boolean {
    return ctx.scopeFilter(P.ACADEMY_MANAGE).kind === 'all';
  }

  canManageCourse(ctx: AccessContext, organizationId: string | null): boolean {
    return organizationId === null
      ? this.manageAll(ctx)
      : ctx.canAccess(P.ACADEMY_MANAGE, { organizationId });
  }

  private assertCanManage(ctx: AccessContext, organizationId: string | null): void {
    if (organizationId === null) assertNetworkScope(ctx, P.ACADEMY_MANAGE);
    else if (!ctx.canAccess(P.ACADEMY_MANAGE, { organizationId })) throw AppException.forbidden();
  }

  view(c: CourseRow): AcademyCourseView {
    return {
      id: c.id,
      organizationId: c.organizationId,
      scope: c.organizationId === null ? 'NETWORK' : 'ORGANIZATION',
      title: c.title,
      description: c.description,
      status: c.status,
      publishedAt: c.publishedAt?.toISOString() ?? null,
      itemsCount: c.items.length,
      hasTest: c.test !== null,
      passingPercent: c.test?.passingPercent ?? null,
      createdAt: c.createdAt.toISOString(),
    };
  }

  detail(c: CourseRow, withKey: boolean): AcademyCourseDetailView {
    return {
      ...this.view(c),
      items: c.items.map(itemView),
      test: c.test ? testView(c.test, withKey) : null,
    };
  }

  async list(ctx: AccessContext, q: CourseListQueryDto): Promise<Paginated<AcademyCourseView>> {
    const orgs = await organizationsFor(this.prisma, ctx, READ);
    const and: Prisma.AcademyCourseWhereInput[] = [
      orgs === 'all' ? {} : { OR: [{ organizationId: null }, { organizationId: { in: orgs } }] },
    ];
    if (this.manageAll(ctx)) {
      /* видит все статусы */
    } else if (ctx.has(P.ACADEMY_MANAGE)) {
      and.push({
        OR: [{ organizationId: null, status: 'PUBLISHED' }, { organizationId: { not: null } }],
      });
    } else {
      and.push({ status: 'PUBLISHED' });
    }
    if (q.status) and.push({ status: q.status });
    if (q.scope === 'NETWORK') and.push({ organizationId: null });
    if (q.scope === 'ORGANIZATION') and.push({ organizationId: { not: null } });
    if (q.organizationId) and.push({ organizationId: q.organizationId });
    if (q.q) and.push({ title: { contains: q.q, mode: 'insensitive' } });
    const where: Prisma.AcademyCourseWhereInput = { AND: and };
    const [total, rows] = await Promise.all([
      this.prisma.academyCourse.count({ where }),
      this.prisma.academyCourse.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: courseInclude,
      }),
    ]);
    return {
      items: rows.map((r) => this.view(r)),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  /** Курс, видимый пользователю (чужой/скрытый — 404). */
  async loadVisible(ctx: AccessContext, id: string): Promise<CourseRow> {
    const c = await this.prisma.academyCourse.findUnique({ where: { id }, include: courseInclude });
    if (!c) throw AppException.notFound('Курс не найден');
    if (c.organizationId !== null) {
      const orgs = await organizationsFor(this.prisma, ctx, READ);
      if (orgs !== 'all' && !orgs.includes(c.organizationId))
        throw AppException.notFound('Курс не найден');
    }
    if (c.status !== 'PUBLISHED' && !this.canManageCourse(ctx, c.organizationId))
      throw AppException.notFound('Курс не найден');
    return c;
  }

  async get(ctx: AccessContext, id: string): Promise<AcademyCourseDetailView> {
    const c = await this.loadVisible(ctx, id);
    return this.detail(c, this.canManageCourse(ctx, c.organizationId));
  }

  private async loadForManage(ctx: AccessContext, id: string): Promise<CourseRow> {
    const c = await this.prisma.academyCourse.findUnique({ where: { id }, include: courseInclude });
    if (!c || !this.canManageCourse(ctx, c.organizationId))
      throw AppException.notFound('Курс не найден');
    return c;
  }

  private async assertMaterials(materialIds: string[], organizationId: string | null) {
    if (new Set(materialIds).size !== materialIds.length)
      throw AppException.validation([
        { field: 'materialIds', messages: ['Материал указан в курсе дважды'] },
      ]);
    const rows = await this.prisma.libraryMaterial.findMany({ where: { id: { in: materialIds } } });
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const id of materialIds) {
      const m = byId.get(id);
      // Чужой, архивный и несуществующий материал — один и тот же ответ (без утечки названий).
      if (!m || m.archivedAt || (m.organizationId !== null && m.organizationId !== organizationId))
        throw AppException.validation([
          { field: 'materialIds', messages: [`Материал ${id} не найден или недоступен`] },
        ]);
    }
  }

  private assertTest(test: TestDto) {
    const errors = validateTestDraft(test);
    if (errors.length)
      throw AppException.validation(errors.map((m) => ({ field: 'test', messages: [m] })));
  }

  private testCreate(test: TestDto): Prisma.AcademyTestCreateWithoutCourseInput {
    return {
      title: test.title,
      passingPercent: test.passingPercent ?? null,
      maxAttempts: test.maxAttempts ?? null,
      questions: {
        create: test.questions.map((q, qi) => ({
          position: qi + 1,
          text: q.text,
          kind: q.kind,
          options: {
            create: q.options.map((o, oi) => ({
              position: oi + 1,
              text: o.text,
              isCorrect: o.isCorrect,
            })),
          },
        })),
      },
    };
  }

  async create(ctx: AccessContext, user: RequestUser, dto: CourseCreateDto, client: ClientInfo) {
    const organizationId = dto.organizationId ?? null;
    this.assertCanManage(ctx, organizationId);
    if (
      organizationId &&
      !(await this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { id: true },
      }))
    )
      throw AppException.notFound('Организация не найдена');
    const materialIds = dto.materialIds ?? [];
    if (materialIds.length) await this.assertMaterials(materialIds, organizationId);
    if (dto.test) this.assertTest(dto.test);
    const id = await this.prisma.$transaction(async (tx) => {
      const c = await tx.academyCourse.create({
        data: {
          organizationId,
          title: dto.title,
          description: dto.description ?? null,
          createdById: user.id,
          items: { create: materialIds.map((materialId, i) => ({ materialId, position: i + 1 })) },
          ...(dto.test ? { test: { create: this.testCreate(dto.test) } } : {}),
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'academy.course_created',
          entityType: 'AcademyCourse',
          entityId: c.id,
          organizationId,
          data: { title: c.title, items: materialIds.length, hasTest: Boolean(dto.test) },
          client,
        },
        tx,
      );
      return c.id;
    });
    return this.get(ctx, id);
  }

  private async lockDraft(tx: Prisma.TransactionClient, id: string) {
    const rows = await tx.$queryRaw<
      { status: string }[]
    >`SELECT status::text AS status FROM academy_courses WHERE id = ${id}::uuid FOR UPDATE`;
    if (rows.length === 0) throw AppException.notFound('Курс не найден');
    return rows[0]!.status;
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: CourseUpdateDto,
    client: ClientInfo,
  ) {
    const c = await this.loadForManage(ctx, id);
    if (c.status !== 'DRAFT')
      throw AppException.conflict(
        'Опубликованный курс неизменяем: создайте копию и опубликуйте её',
      );
    if (dto.materialIds) await this.assertMaterials(dto.materialIds, c.organizationId);
    if (dto.test) this.assertTest(dto.test);
    await this.prisma.$transaction(async (tx) => {
      if ((await this.lockDraft(tx, id)) !== 'DRAFT')
        throw AppException.conflict('Курс уже опубликован');
      if (dto.materialIds) {
        await tx.academyCourseItem.deleteMany({ where: { courseId: id } });
        await tx.academyCourseItem.createMany({
          data: dto.materialIds.map((materialId, i) => ({
            courseId: id,
            materialId,
            position: i + 1,
          })),
        });
      }
      if (dto.test !== undefined) {
        await tx.academyTest.deleteMany({ where: { courseId: id } });
        if (dto.test)
          await tx.academyTest.create({
            data: { ...this.testCreate(dto.test), course: { connect: { id } } },
          });
      }
      await tx.academyCourse.update({
        where: { id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'academy.course_updated',
          entityType: 'AcademyCourse',
          entityId: id,
          organizationId: c.organizationId,
          data: {
            title: dto.title ?? c.title,
            itemsChanged: Boolean(dto.materialIds),
            testChanged: dto.test !== undefined,
          },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  async publish(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    const c = await this.loadForManage(ctx, id);
    if (c.status !== 'DRAFT') throw AppException.conflict('Курс уже опубликован или в архиве');
    const problems: string[] = [];
    if (c.items.length === 0) problems.push('В курсе нет материалов');
    for (const i of c.items) {
      if (i.material.archivedAt) problems.push(`Материал «${i.material.title}» в архиве`);
      else if (i.material.versions.length === 0)
        problems.push(`У материала «${i.material.title}» нет опубликованной версии`);
    }
    if (c.test) {
      const e = validateTestDraft({
        questions: c.test.questions.map((q) => ({
          text: q.text,
          kind: q.kind,
          options: q.options.map((o) => ({ text: o.text, isCorrect: o.isCorrect })),
        })),
      });
      problems.push(...e);
    }
    if (problems.length)
      throw AppException.validation(problems.map((m) => ({ field: 'course', messages: [m] })));
    await this.prisma.$transaction(async (tx) => {
      if ((await this.lockDraft(tx, id)) !== 'DRAFT')
        throw AppException.conflict('Курс уже опубликован');
      await tx.academyCourse.update({
        where: { id },
        data: { status: 'PUBLISHED', publishedAt: new Date() },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'academy.course_published',
          entityType: 'AcademyCourse',
          entityId: id,
          organizationId: c.organizationId,
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  async archive(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    const c = await this.loadForManage(ctx, id);
    if (c.status === 'ARCHIVED') throw AppException.conflict('Курс уже в архиве');
    await this.prisma.$transaction(async (tx) => {
      await tx.academyCourse.update({
        where: { id },
        data: { status: 'ARCHIVED', archivedAt: new Date() },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'academy.course_archived',
          entityType: 'AcademyCourse',
          entityId: id,
          organizationId: c.organizationId,
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  /** Копия курса в DRAFT (для правки опубликованного): состав и тест копируются, назначения — нет. */
  async copy(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    const c = await this.loadForManage(ctx, id);
    const newId = await this.prisma.$transaction(async (tx) => {
      const copy = await tx.academyCourse.create({
        data: {
          organizationId: c.organizationId,
          title: `${c.title} (копия)`.slice(0, 255),
          description: c.description,
          copiedFromId: c.id,
          createdById: user.id,
          items: { create: c.items.map((i, n) => ({ materialId: i.materialId, position: n + 1 })) },
          ...(c.test
            ? {
                test: {
                  create: this.testCreate({
                    title: c.test.title,
                    passingPercent: c.test.passingPercent,
                    maxAttempts: c.test.maxAttempts,
                    questions: c.test.questions.map((q) => ({
                      text: q.text,
                      kind: q.kind,
                      options: q.options.map((o) => ({ text: o.text, isCorrect: o.isCorrect })),
                    })),
                  }),
                },
              }
            : {}),
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'academy.course_copied',
          entityType: 'AcademyCourse',
          entityId: copy.id,
          organizationId: c.organizationId,
          data: { copiedFromId: c.id },
          client,
        },
        tx,
      );
      return copy.id;
    });
    return this.get(ctx, newId);
  }
}
