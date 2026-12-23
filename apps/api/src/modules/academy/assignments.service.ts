import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type AcademyAssignmentDetailView,
  type AcademyAssignmentView,
  type AcademyAttemptView,
  type Paginated,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { activeAssignmentWhere } from '../access-control/access-control.service.js';
import { AuditService } from '../audit/audit.service.js';
import { dateOnly } from '../franchise/franchise-scope.js';
import { todayIso, scopeWhere } from '../checklists/checklist-scope.js';
import { LibraryService } from '../library/library.service.js';
import {
  attemptPassed,
  formatHundredths,
  gradeAttempt,
  isCourseComplete,
  isOverdue,
  validateAnswerShape,
} from './academy-domain.js';
import type { AssignDto, AssignmentListQueryDto, AttemptSubmitDto } from './academy.dto.js';
import { courseInclude, itemView, testView } from './courses.service.js';

const P = PERMISSIONS;

const assignmentInclude = {
  course: {
    select: { title: true, _count: { select: { items: true } }, test: { select: { id: true } } },
  },
  employee: { select: { id: true, lastName: true, firstName: true, middleName: true } },
  certificate: { select: { id: true } },
  _count: { select: { completions: true, attempts: true } },
} satisfies Prisma.AcademyAssignmentInclude;
type AssignmentRow = Prisma.AcademyAssignmentGetPayload<{ include: typeof assignmentInclude }>;

export function employeeName(e: {
  lastName: string;
  firstName: string;
  middleName: string | null;
}): string {
  return [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' ');
}

function attemptView(a: {
  id: string;
  attemptNo: number;
  submittedAt: Date;
  correctCount: number;
  totalCount: number;
  scorePercent: Prisma.Decimal;
  passed: boolean | null;
}): AcademyAttemptView {
  return {
    id: a.id,
    attemptNo: a.attemptNo,
    submittedAt: a.submittedAt.toISOString(),
    correctCount: a.correctCount,
    totalCount: a.totalCount,
    scorePercent: a.scorePercent.toFixed(2),
    passed: a.passed,
  };
}

/**
 * Назначения, прогресс и тесты (ТЗ 2.5.6, 2.5.12; ADR-072). Статус назначения меняется только фактами:
 * материал изучен (отметка обучающегося), попытка теста оценена сервером. Завершение и сертификат — в одной
 * транзакции; триггер БД не допускает COMPLETED без выполненных условий и сертификат без завершения.
 */
@Injectable()
export class AssignmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly library: LibraryService,
  ) {}

  private view(a: AssignmentRow, now = new Date()): AcademyAssignmentView {
    return {
      id: a.id,
      courseId: a.courseId,
      courseTitle: a.course.title,
      organizationId: a.organizationId,
      branchId: a.branchId,
      employee: { id: a.employee.id, fullName: employeeName(a.employee) },
      source: a.source,
      status: a.status,
      dueAt: a.dueAt?.toISOString() ?? null,
      overdue: isOverdue(a.dueAt, a.status, a.cancelledAt !== null, now),
      assignedAt: a.assignedAt.toISOString(),
      startedAt: a.startedAt?.toISOString() ?? null,
      completedAt: a.completedAt?.toISOString() ?? null,
      cancelledAt: a.cancelledAt?.toISOString() ?? null,
      itemsTotal: a.course._count.items,
      itemsCompleted: a._count.completions,
      hasTest: a.course.test !== null,
      attemptsCount: a._count.attempts,
      certificateId: a.certificate?.id ?? null,
    };
  }

  // ------------------------------------------------------------------ назначение

  private async currentBranches(employeeIds: string[]): Promise<Map<string, string>> {
    const today = dateOnly(todayIso())!;
    const rows = await this.prisma.employeeAssignment.findMany({
      where: {
        employeeId: { in: employeeIds },
        validFrom: { lte: today },
        OR: [{ validTo: null }, { validTo: { gte: today } }],
      },
      orderBy: [{ isPrimary: 'desc' }, { validFrom: 'desc' }],
      select: { employeeId: true, branchId: true },
    });
    const map = new Map<string, string>();
    for (const r of rows) if (!map.has(r.employeeId)) map.set(r.employeeId, r.branchId);
    return map;
  }

  async assign(ctx: AccessContext, user: RequestUser, dto: AssignDto, client: ClientInfo) {
    const course = await this.prisma.academyCourse.findUnique({ where: { id: dto.courseId } });
    if (!course) throw AppException.notFound('Курс не найден');
    if (
      course.organizationId &&
      !ctx.canAccess(P.ACADEMY_ASSIGN, { organizationId: course.organizationId })
    )
      throw AppException.notFound('Курс не найден');
    if (course.status !== 'PUBLISHED')
      throw AppException.conflict('Назначать можно только опубликованный курс');
    if (dto.dueAt && Number.isNaN(Date.parse(dto.dueAt)))
      throw AppException.validation([{ field: 'dueAt', messages: ['Некорректная дата'] }]);

    type Emp = { id: string; organizationId: string };
    let candidates: Emp[] = [];
    const notDismissed = { status: { not: 'DISMISSED' as const } };
    const today = dateOnly(todayIso())!;

    switch (dto.targetType) {
      case 'EMPLOYEE': {
        if (!dto.employeeIds?.length)
          throw AppException.validation([
            { field: 'employeeIds', messages: ['Укажите сотрудников'] },
          ]);
        const ids = [...new Set(dto.employeeIds)];
        candidates = await this.prisma.employee.findMany({
          where: { id: { in: ids }, ...notDismissed },
          select: { id: true, organizationId: true },
        });
        if (candidates.length !== ids.length) throw AppException.notFound('Сотрудник не найден');
        break;
      }
      case 'BRANCH': {
        if (!dto.branchId)
          throw AppException.validation([{ field: 'branchId', messages: ['Укажите филиал'] }]);
        const branch = await this.prisma.branch.findUnique({
          where: { id: dto.branchId },
          select: { id: true, organizationId: true },
        });
        if (
          !branch ||
          !ctx.canAccess(P.ACADEMY_ASSIGN, {
            organizationId: branch.organizationId,
            branchId: branch.id,
          })
        )
          throw AppException.notFound('Филиал не найден');
        candidates = await this.prisma.employee.findMany({
          where: {
            ...notDismissed,
            assignments: {
              some: {
                branchId: branch.id,
                validFrom: { lte: today },
                OR: [{ validTo: null }, { validTo: { gte: today } }],
              },
            },
          },
          select: { id: true, organizationId: true },
        });
        break;
      }
      case 'ORGANIZATION': {
        if (!dto.organizationId)
          throw AppException.validation([
            { field: 'organizationId', messages: ['Укажите организацию'] },
          ]);
        if (!ctx.canAccess(P.ACADEMY_ASSIGN, { organizationId: dto.organizationId }))
          throw AppException.notFound('Организация не найдена');
        candidates = await this.prisma.employee.findMany({
          where: { organizationId: dto.organizationId, ...notDismissed },
          select: { id: true, organizationId: true },
        });
        break;
      }
      case 'ROLE': {
        if (!dto.roleCode)
          throw AppException.validation([{ field: 'roleCode', messages: ['Укажите роль'] }]);
        if (
          dto.organizationId &&
          !ctx.canAccess(P.ACADEMY_ASSIGN, { organizationId: dto.organizationId })
        )
          throw AppException.notFound('Организация не найдена');
        const roleUsers = await this.prisma.accessAssignment.findMany({
          where: {
            role: { code: dto.roleCode },
            user: { status: 'ACTIVE' },
            ...activeAssignmentWhere(new Date()),
          },
          select: { userId: true },
        });
        candidates = await this.prisma.employee.findMany({
          where: {
            ...notDismissed,
            userId: { in: [...new Set(roleUsers.map((r) => r.userId))] },
            ...(dto.organizationId ? { organizationId: dto.organizationId } : {}),
            ...(dto.branchId
              ? {
                  assignments: {
                    some: {
                      branchId: dto.branchId,
                      validFrom: { lte: today },
                      OR: [{ validTo: null }, { validTo: { gte: today } }],
                    },
                  },
                }
              : {}),
          },
          select: { id: true, organizationId: true },
        });
        break;
      }
    }

    const branches = await this.currentBranches(candidates.map((c) => c.id));
    const eligible: (Emp & { branchId: string | null })[] = [];
    for (const c of candidates) {
      const branchId = branches.get(c.id) ?? null;
      const inCourseOrg =
        course.organizationId === null || course.organizationId === c.organizationId;
      const inScope = ctx.canAccess(P.ACADEMY_ASSIGN, {
        organizationId: c.organizationId,
        ...(branchId ? { branchId } : {}),
      });
      if (dto.targetType === 'EMPLOYEE' && (!inScope || !inCourseOrg)) {
        // Не раскрываем существование сотрудника вне области.
        if (!inScope) throw AppException.notFound('Сотрудник не найден');
        throw AppException.badRequest(
          'Курс организации нельзя назначить сотруднику другой организации',
        );
      }
      if (inScope && inCourseOrg) eligible.push({ ...c, branchId });
    }
    if (eligible.length === 0)
      throw AppException.badRequest('Нет сотрудников, подходящих под условия назначения');
    if (eligible.length > 2000)
      throw AppException.badRequest('Слишком много сотрудников: уточните условия');

    const dueAt = dto.dueAt ? new Date(dto.dueAt) : null;
    const result = await this.prisma.$transaction(async (tx) => {
      const created = await tx.academyAssignment.createMany({
        data: eligible.map((e) => ({
          courseId: course.id,
          organizationId: e.organizationId,
          branchId: e.branchId,
          employeeId: e.id,
          source: dto.targetType,
          dueAt,
          assignedById: user.id,
        })),
        skipDuplicates: true,
      });
      const byOrg = new Map<string, number>();
      for (const e of eligible) byOrg.set(e.organizationId, (byOrg.get(e.organizationId) ?? 0) + 1);
      for (const [organizationId, count] of byOrg) {
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'academy.assigned',
            entityType: 'AcademyCourse',
            entityId: course.id,
            organizationId,
            data: { targetType: dto.targetType, targets: count, dueAt: dto.dueAt ?? null },
            client,
          },
          tx,
        );
      }
      return created.count;
    });
    return { created: result, skipped: eligible.length - result, total: eligible.length };
  }

  async list(
    ctx: AccessContext,
    q: AssignmentListQueryDto,
  ): Promise<Paginated<AcademyAssignmentView>> {
    const empty = {
      items: [],
      meta: { page: q.page, pageSize: q.pageSize, total: 0, totalPages: 0 },
    };
    const parts = scopeWhere(ctx, P.ACADEMY_ASSIGN);
    if (!parts) return empty;
    const now = new Date();
    const and: Prisma.AcademyAssignmentWhereInput[] = [{ OR: parts }];
    if (!q.includeCancelled) and.push({ cancelledAt: null });
    if (q.courseId) and.push({ courseId: q.courseId });
    if (q.employeeId) and.push({ employeeId: q.employeeId });
    if (q.organizationId) and.push({ organizationId: q.organizationId });
    if (q.branchId) and.push({ branchId: q.branchId });
    if (q.status) and.push({ status: q.status });
    if (q.overdue)
      and.push({ dueAt: { lt: now }, status: { not: 'COMPLETED' }, cancelledAt: null });
    const where: Prisma.AcademyAssignmentWhereInput = { AND: and };
    const [total, rows] = await Promise.all([
      this.prisma.academyAssignment.count({ where }),
      this.prisma.academyAssignment.findMany({
        where,
        orderBy: [{ assignedAt: 'desc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: assignmentInclude,
      }),
    ]);
    return {
      items: rows.map((r) => this.view(r, now)),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  async cancel(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    const a = await this.prisma.academyAssignment.findUnique({ where: { id } });
    if (
      !a ||
      !ctx.canAccess(P.ACADEMY_ASSIGN, {
        organizationId: a.organizationId,
        ...(a.branchId ? { branchId: a.branchId } : {}),
      })
    )
      throw AppException.notFound('Назначение не найдено');
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        { status: string; cancelled_at: Date | null }[]
      >`SELECT status::text AS status, cancelled_at FROM academy_assignments WHERE id = ${id}::uuid FOR UPDATE`;
      const cur = rows[0];
      if (!cur) throw AppException.notFound('Назначение не найдено');
      if (cur.status === 'COMPLETED')
        throw AppException.conflict('Завершённое назначение отменить нельзя');
      if (cur.cancelled_at) return;
      await tx.academyAssignment.update({ where: { id }, data: { cancelledAt: new Date() } });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'academy.assignment_cancelled',
          entityType: 'AcademyAssignment',
          entityId: id,
          organizationId: a.organizationId,
          branchId: a.branchId,
          client,
        },
        tx,
      );
    });
    return this.view(
      await this.prisma.academyAssignment.findUniqueOrThrow({
        where: { id },
        include: assignmentInclude,
      }),
    );
  }

  // ------------------------------------------------------------------ «мои» назначения

  private async myEmployeeId(userId: string): Promise<string | null> {
    return (
      (await this.prisma.employee.findUnique({ where: { userId }, select: { id: true } }))?.id ??
      null
    );
  }

  async myList(user: RequestUser): Promise<AcademyAssignmentView[]> {
    const employeeId = await this.myEmployeeId(user.id);
    if (!employeeId) return [];
    const now = new Date();
    const rows = await this.prisma.academyAssignment.findMany({
      where: { employeeId, cancelledAt: null },
      orderBy: [{ assignedAt: 'desc' }],
      include: assignmentInclude,
    });
    return rows.map((r) => this.view(r, now));
  }

  private async loadMine(user: RequestUser, id: string) {
    const employeeId = await this.myEmployeeId(user.id);
    const a = employeeId
      ? await this.prisma.academyAssignment.findFirst({
          where: { id, employeeId },
          include: assignmentInclude,
        })
      : null;
    if (!a) throw AppException.notFound('Назначение не найдено');
    return a;
  }

  async myDetail(user: RequestUser, id: string): Promise<AcademyAssignmentDetailView> {
    const a = await this.loadMine(user, id);
    const course = await this.prisma.academyCourse.findUniqueOrThrow({
      where: { id: a.courseId },
      include: courseInclude,
    });
    const [completions, attempts] = await Promise.all([
      this.prisma.academyItemCompletion.findMany({ where: { assignmentId: id } }),
      this.prisma.academyTestAttempt.findMany({
        where: { assignmentId: id },
        orderBy: { attemptNo: 'asc' },
      }),
    ]);
    const done = new Map(completions.map((c) => [c.itemId, c.completedAt]));
    return {
      ...this.view(a),
      items: course.items.map((i) => {
        const v = i.material.versions[0];
        return {
          ...itemView(i),
          completedAt: done.get(i.id)?.toISOString() ?? null,
          contentType: v ? (v.fileId ? ('FILE' as const) : ('LINK' as const)) : null,
          externalUrl: v?.externalUrl ?? null,
        };
      }),
      test: course.test ? testView(course.test, false) : null,
      attempts: attempts.map(attemptView),
    };
  }

  private async lockOpen(tx: Prisma.TransactionClient, id: string, employeeId: string) {
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM academy_assignments WHERE id = ${id}::uuid AND employee_id = ${employeeId}::uuid FOR UPDATE`;
    if (rows.length === 0) throw AppException.notFound('Назначение не найдено');
    const a = await tx.academyAssignment.findUniqueOrThrow({ where: { id } });
    if (a.cancelledAt) throw AppException.conflict('Назначение отменено');
    if (a.status === 'COMPLETED') throw AppException.conflict('Курс уже завершён');
    return a;
  }

  async completeItem(user: RequestUser, id: string, itemId: string, client: ClientInfo) {
    const mine = await this.loadMine(user, id);
    await this.prisma.$transaction(async (tx) => {
      const a = await this.lockOpen(tx, id, mine.employee.id);
      const item = await tx.academyCourseItem.findFirst({
        where: { id: itemId, courseId: a.courseId },
        include: { material: { include: { versions: { orderBy: { version: 'desc' }, take: 1 } } } },
      });
      if (!item) throw AppException.notFound('Материал курса не найден');
      const version = item.material.versions[0];
      if (!version) throw AppException.conflict('У материала нет опубликованной версии');
      const existing = await tx.academyItemCompletion.findUnique({
        where: { assignmentId_itemId: { assignmentId: id, itemId } },
      });
      if (!existing) {
        await tx.academyItemCompletion.create({
          data: { assignmentId: id, itemId, materialVersionId: version.id },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'academy.item_completed',
            entityType: 'AcademyAssignment',
            entityId: id,
            organizationId: a.organizationId,
            branchId: a.branchId,
            data: { itemId, version: version.version },
            client,
          },
          tx,
        );
      }
      await this.advance(tx, a.id, user, client);
    });
    return this.myDetail(user, id);
  }

  async submitAttempt(user: RequestUser, id: string, dto: AttemptSubmitDto, client: ClientInfo) {
    const mine = await this.loadMine(user, id);
    const test = await this.prisma.academyTest.findUnique({
      where: { courseId: mine.courseId },
      include: { questions: { include: { options: true } } },
    });
    if (!test) throw AppException.notFound('В курсе нет теста');
    const questions = test.questions.map((q) => ({
      id: q.id,
      kind: q.kind,
      options: q.options.map((o) => ({ id: o.id, isCorrect: o.isCorrect })),
    }));
    const errors = validateAnswerShape(questions, dto.answers);
    if (errors.length)
      throw AppException.validation(errors.map((m) => ({ field: 'answers', messages: [m] })));
    const graded = gradeAttempt(questions, dto.answers);
    const passed = attemptPassed(graded.scoreHundredths, test.passingPercent);

    const attempt = await this.prisma.$transaction(async (tx) => {
      const a = await this.lockOpen(tx, id, mine.employee.id);
      const count = await tx.academyTestAttempt.count({ where: { assignmentId: id } });
      if (test.maxAttempts !== null && count >= test.maxAttempts)
        throw AppException.conflict('Лимит попыток исчерпан');
      const created = await tx.academyTestAttempt.create({
        data: {
          assignmentId: id,
          testId: test.id,
          attemptNo: count + 1,
          correctCount: graded.correct,
          totalCount: graded.total,
          scorePercent: formatHundredths(graded.scoreHundredths),
          passed,
        },
      });
      await tx.academyAttemptAnswer.createMany({
        data: graded.graded.map((g) => ({
          attemptId: created.id,
          questionId: g.questionId,
          optionIds: g.optionIds,
          isCorrect: g.isCorrect,
        })),
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'academy.attempt_submitted',
          entityType: 'AcademyAssignment',
          entityId: id,
          organizationId: a.organizationId,
          branchId: a.branchId,
          data: {
            attemptNo: created.attemptNo,
            score: formatHundredths(graded.scoreHundredths),
            passed,
          },
          client,
        },
        tx,
      );
      await this.advance(tx, a.id, user, client);
      return created;
    });
    const fresh = await this.prisma.academyAssignment.findUniqueOrThrow({
      where: { id },
      include: assignmentInclude,
    });
    return { attempt: attemptView(attempt), assignment: this.view(fresh) };
  }

  /** Файл материала для обучающегося по его назначению (без требования library.read). */
  async downloadItem(user: RequestUser, id: string, itemId: string) {
    const a = await this.loadMine(user, id);
    if (a.cancelledAt) throw AppException.notFound('Назначение не найдено');
    const item = await this.prisma.academyCourseItem.findFirst({
      where: { id: itemId, courseId: a.courseId },
      include: {
        material: {
          include: { versions: { orderBy: { version: 'desc' }, take: 1, include: { file: true } } },
        },
      },
    });
    const version = item?.material.versions[0];
    if (!item || !version) throw AppException.notFound('Материал не найден');
    return this.library.openVersion(version);
  }

  // ------------------------------------------------------------------ прогресс и сертификат

  /** Пересчёт статуса под блокировкой назначения: IN_PROGRESS при первом факте, COMPLETED + сертификат — при выполнении условий. */
  private async advance(
    tx: Prisma.TransactionClient,
    assignmentId: string,
    user: RequestUser,
    client: ClientInfo,
  ) {
    const a = await tx.academyAssignment.findUniqueOrThrow({
      where: { id: assignmentId },
      include: {
        employee: { select: { lastName: true, firstName: true, middleName: true } },
        course: { select: { title: true } },
      },
    });
    const [itemsTotal, itemsDone, test, attempts] = await Promise.all([
      tx.academyCourseItem.count({ where: { courseId: a.courseId } }),
      tx.academyItemCompletion.count({ where: { assignmentId } }),
      tx.academyTest.findUnique({
        where: { courseId: a.courseId },
        select: { id: true, passingPercent: true },
      }),
      tx.academyTestAttempt.findMany({
        where: { assignmentId },
        select: { passed: true, scorePercent: true },
      }),
    ]);
    const now = new Date();
    if (a.status === 'NOT_STARTED' && (itemsDone > 0 || attempts.length > 0)) {
      await tx.academyAssignment.update({
        where: { id: assignmentId },
        data: { status: 'IN_PROGRESS', startedAt: now },
      });
    }
    const complete = isCourseComplete({
      itemsTotal,
      itemsDone,
      hasTest: test !== null,
      passingPercent: test?.passingPercent ?? null,
      attempts,
    });
    if (!complete) return;
    await tx.academyAssignment.update({
      where: { id: assignmentId },
      data: { status: 'COMPLETED', completedAt: now },
    });
    const best = attempts.reduce<Prisma.Decimal | null>(
      (m, x) => (m === null || x.scorePercent.gt(m) ? x.scorePercent : m),
      null,
    );
    const cert = await tx.academyCertificate.create({
      data: {
        assignmentId,
        organizationId: a.organizationId,
        employeeId: a.employeeId,
        courseId: a.courseId,
        courseTitle: a.course.title,
        employeeName: employeeName(a.employee),
        completedAt: now,
        scorePercent: best,
        passed: test && test.passingPercent !== null ? true : null,
      },
    });
    await this.audit.record(
      {
        actorUserId: user.id,
        action: 'academy.assignment_completed',
        entityType: 'AcademyAssignment',
        entityId: assignmentId,
        organizationId: a.organizationId,
        branchId: a.branchId,
        data: { certificateId: cert.id, certificateNumber: cert.number },
        client,
      },
      tx,
    );
  }
}
