import {
  PERMISSIONS,
  type ChildListItem,
  type CoachDashboard,
  type CoachMetricsReport,
  type Paginated,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { todayIso } from '../src/modules/children-parents/shared/normalize.js';
import {
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
  createFranchiseOrganization,
} from './support/test-app.js';

/**
 * Дашборды тренеров (ТЗ 2.3.8–2.3.9, фаза B13) и фильтр реестра детей по ответственному администратору
 * на реальной PostgreSQL (*_test). Данные синтетические. Период — относительно текущей даты
 * (сегодня −20 … +10 дней), чтобы были и проведённые, и предстоящие занятия.
 */
const P = PERMISSIONS;
const DAY = 86_400_000;
const shift = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const TODAY = todayIso();
const FROM = shift(TODAY, -20);
const TO = shift(TODAY, 10);
const base = '/api/v1/analytics';
const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe('Дашборды тренеров (integration, B13)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const uid: Record<string, string> = {};
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const get = (who: string, url: string) =>
    http().get(url).set('Authorization', `Bearer ${tokens[who]}`);
  async function ok<T>(p: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await p;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const status = async (p: PromiseLike<request.Response>) => (await p).status;
  const period = `from=${FROM}&to=${TO}`;

  async function mkChild(last: string, branchId: string, st: 'ACTIVE' | 'EXPELLED' = 'ACTIVE') {
    const child = await t.prisma.child.create({
      data: {
        organizationId: f.orgA!,
        lastName: last,
        firstName: 'Тест',
        searchName: `${last} тест`.toLowerCase(),
        birthDate: d('2018-05-05'),
        status: st,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    });
    await t.prisma.childBranch.create({
      data: { childId: child.id, branchId, organizationId: f.orgA! },
    });
    await t.prisma.childStatusHistory.create({
      data: { childId: child.id, newStatus: 'ACTIVE', changedAt: new Date('2026-01-02T00:00:00Z') },
    });
    if (st === 'EXPELLED')
      await t.prisma.childStatusHistory.create({
        data: {
          childId: child.id,
          previousStatus: 'ACTIVE',
          newStatus: 'EXPELLED',
          changedAt: d(shift(TODAY, -5)),
        },
      });
    return child;
  }

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      network_manager: [
        P.COACHES_ANALYTICS_READ,
        P.COACHES_ANALYTICS_FINANCE_READ,
        P.EMPLOYEES_READ,
        P.EMPLOYEES_DOCUMENTS_MEDICAL_READ,
        P.CHILDREN_READ,
      ],
      branch_manager: [P.COACHES_ANALYTICS_READ, P.CHILDREN_READ],
      administrator: [P.CHILDREN_READ],
      coach: [P.SCHEDULE_READ_OWN, P.PAYROLL_READ_OWN],
    });
    const orgA = await t.prisma.organization.create({ data: { name: 'Сеть A', type: 'OWN' } });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи B', type: 'FRANCHISE' },
    });
    const mk = (organizationId: string, name: string) =>
      t.prisma.branch.create({
        data: { organizationId, name, city: 'Алматы', timeZone: 'Asia/Almaty' },
      });
    const a1 = await mk(orgA.id, 'Центральный');
    const a2 = await mk(orgA.id, 'Второй');
    await mk(orgB.id, 'Франчайзи');
    Object.assign(f, { orgA: orgA.id, orgB: orgB.id, a1: a1.id, a2: a2.id });
    const users: [string, Parameters<typeof createUser>[1]][] = [
      [
        'fin',
        {
          email: 'fin@test.local',
          role: 'network_manager',
          scopeType: 'ORGANIZATION',
          organizationId: orgA.id,
        },
      ],
      [
        'mgr',
        {
          email: 'mgr@test.local',
          role: 'branch_manager',
          scopeType: 'ORGANIZATION',
          organizationId: orgA.id,
        },
      ],
      [
        'mgrA2',
        {
          email: 'mgra2@test.local',
          role: 'branch_manager',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a2.id,
        },
      ],
      [
        'adm1',
        {
          email: 'adm1@test.local',
          role: 'administrator',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
      [
        'adm2',
        {
          email: 'adm2@test.local',
          role: 'administrator',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
      [
        'admA2',
        {
          email: 'adma2@test.local',
          role: 'administrator',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a2.id,
        },
      ],
      [
        'coachU',
        {
          email: 'coach1@test.local',
          role: 'coach',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
      [
        'coach2U',
        {
          email: 'coach2@test.local',
          role: 'coach',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
      ['nobody', { email: 'nobody@test.local' }],
    ];
    for (const [k, params] of users) {
      uid[k] = (await createUser(t.prisma, params)).id;
      tokens[k] = (await login(t.app, params.email)).accessToken;
    }
  });

  /** Тренеры, кадры, справки, задачи, группа, дети, занятия, разряды. */
  async function seedCoaches() {
    const orgA = f.orgA!;
    const a1 = f.a1!;
    const position = await t.prisma.position.create({
      data: { organizationId: orgA, name: 'Тренер' },
    });
    const dep1 = await t.prisma.department.create({
      data: { organizationId: orgA, name: 'Спортивный отдел' },
    });
    const dep2 = await t.prisma.department.create({
      data: { organizationId: orgA, name: 'Второй отдел' },
    });
    const depB = await t.prisma.department.create({
      data: { organizationId: f.orgB!, name: 'Чужой отдел' },
    });
    const mkEmployee = async (last: string, userId: string, departmentId: string) => {
      const e = await t.prisma.employee.create({
        data: {
          organizationId: orgA,
          lastName: last,
          firstName: 'Тренер',
          searchName: `${last} тренер`.toLowerCase(),
          hiredOn: d('2025-01-01'),
          userId,
        },
      });
      await t.prisma.employeeAssignment.create({
        data: {
          organizationId: orgA,
          employeeId: e.id,
          branchId: a1,
          departmentId,
          positionId: position.id,
          validFrom: d('2025-01-01'),
        },
      });
      return e;
    };
    const e1 = await mkEmployee('Первый', uid.coachU!, dep1.id);
    const e2 = await mkEmployee('Второй', uid.coach2U!, dep2.id);
    const coach1 = await t.prisma.coach.create({
      data: {
        organizationId: orgA,
        fullName: 'Тренер Один',
        userId: uid.coachU!,
        employeeId: e1.id,
      },
    });
    const coach2 = await t.prisma.coach.create({
      data: {
        organizationId: orgA,
        fullName: 'Тренер Два',
        userId: uid.coach2U!,
        employeeId: e2.id,
      },
    });
    // Тренер без учётной записи и карточки, без данных — входит в сводный дашборд филиала a2.
    const coach3 = await t.prisma.coach.create({
      data: { organizationId: orgA, fullName: 'Тренер Три' },
    });
    for (const [coachId, branchId] of [
      [coach1.id, a1],
      [coach2.id, a1],
      [coach3.id, f.a2!],
    ] as const)
      await t.prisma.coachBranch.create({ data: { coachId, branchId, organizationId: orgA } });

    // Справки тренера 1: истекла, истекает, действует; справки о несудимости нет.
    let n = 0;
    const doc = async (employeeId: string, type: string, validUntil: string | null) => {
      const file = await t.prisma.storedFile.create({
        data: {
          organizationId: orgA,
          storageKey: `test/doc-${++n}`,
          originalName: 'doc.pdf',
          contentType: 'application/pdf',
          sizeBytes: 10,
          checksumSha256: 'a'.repeat(64),
          category: 'employee-documents',
        },
      });
      await t.prisma.employeeDocument.create({
        data: {
          organizationId: orgA,
          employeeId,
          type: type as 'TB_CERT',
          validUntil: validUntil ? d(validUntil) : null,
          fileId: file.id,
        },
      });
    };
    await doc(e1.id, 'TB_CERT', shift(TODAY, -1));
    await doc(e1.id, 'NARCO_CERT', shift(TODAY, 5));
    await doc(e1.id, 'PSYCHONEURO_CERT', '2099-01-01');

    // Задачи учётной записи тренера 1: одна просрочена, одна в срок; закрытая не считается.
    const task = (status: 'IN_PROGRESS' | 'SUBMITTED' | 'DONE', dueDays: number) =>
      t.prisma.task.create({
        data: {
          organizationId: orgA,
          branchId: a1,
          kind: 'GENERAL',
          title: 'Задача',
          basis: 'тест',
          assigneeId: uid.coachU!,
          status,
          dueAt: new Date(Date.now() + dueDays * DAY),
        },
      });
    await task('IN_PROGRESS', -2);
    await task('SUBMITTED', 3);
    await task('DONE', -10);

    // Группа тренера 1 (лимит 10): ребёнок A занимается; B отчислен 5 дней назад.
    const direction = await t.prisma.direction.create({ data: { name: 'Гимнастика' } });
    const hall = await t.prisma.hall.create({
      data: { organizationId: orgA, branchId: a1, name: 'Зал' },
    });
    const group = await t.prisma.group.create({
      data: {
        organizationId: orgA,
        branchId: a1,
        name: 'Группа 1',
        directionId: direction.id,
        level: 'BEGINNER',
        coachId: coach1.id,
        hallId: hall.id,
        capacity: 10,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    });
    const tariff = await t.prisma.tariff.create({
      data: { name: 'Групповой (тест)', category: 'GROUP' },
    });
    const svc = (childId: string, endedOn?: string) =>
      t.prisma.childService.create({
        data: {
          organizationId: orgA,
          childId,
          branchId: a1,
          groupId: group.id,
          tariffId: tariff.id,
          category: 'GROUP',
          startDate: d('2026-01-01'),
          plannedEndDate: null,
          ...(endedOn
            ? { endedOn: d(endedOn), status: 'ENDED' as const, endReason: 'COMPLETED' as const }
            : {}),
        },
      });
    const a = await mkChild('Занимается', a1);
    const aService = await svc(a.id);
    const b = await mkChild('Ушёл', a1, 'EXPELLED');
    await svc(b.id, shift(TODAY, -5));

    // Занятия тренера 1: проведённое (с отметкой), отменённое, предстоящее.
    // ПО1 (ADR-088): «проведено» — все дети состава отмечены; состав задаёт версия условий со слотом группы.
    const heldDate = shift(TODAY, -3);
    const heldDow = new Date(`${heldDate}T00:00:00Z`).getUTCDay() || 7;
    const slot = await t.prisma.scheduleSlot.create({
      data: {
        groupId: group.id,
        branchId: a1,
        hallId: hall.id,
        coachId: coach1.id,
        dayOfWeek: heldDow,
        startMinute: 660,
        endMinute: 720,
        effectiveFrom: d('2026-01-01'),
      },
    });
    const priceVersion = await t.prisma.tariffPriceVersion.create({
      data: {
        tariffId: tariff.id,
        amount: '30000',
        effectiveFrom: d('2026-01-01'),
        scope: 'NETWORK',
      },
    });
    await t.prisma.childServiceCondition.create({
      data: {
        serviceId: aService.id,
        version: 1,
        kind: 'CREATED',
        validFrom: d('2026-01-01'),
        branchId: a1,
        groupId: group.id,
        coachId: coach1.id,
        tariffId: tariff.id,
        priceVersionId: priceVersion.id,
        tariffSnapshot: {},
        durationMonths: 1,
        basePrice: '30000',
        finalPrice: '30000',
        parentAmount: '30000',
        slots: {
          create: [{ slotId: slot.id, dayOfWeek: heldDow, startMinute: 660, endMinute: 720 }],
        },
      },
    });
    const lesson = async (
      date: string,
      st: 'SCHEDULED' | 'CANCELLED',
      hourUtc = 3,
      slotId?: string,
    ) => {
      const startsAt = new Date(`${date}T0${hourUtc}:00:00Z`);
      return t.prisma.lesson.create({
        data: {
          organizationId: orgA,
          branchId: a1,
          hallId: hall.id,
          coachId: coach1.id,
          groupId: group.id,
          kind: 'REGULAR',
          status: st,
          ...(slotId ? { slotId } : {}),
          date: d(date),
          startMinute: 480 + hourUtc * 60,
          endMinute: 540 + hourUtc * 60,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 3_600_000),
          ...(st === 'CANCELLED' ? { cancelKind: 'OTHER' as const, cancelReason: 'тест' } : {}),
        },
      });
    };
    const held = await lesson(heldDate, 'SCHEDULED', 3, slot.id);
    await lesson(shift(TODAY, -2), 'CANCELLED');
    await lesson(shift(TODAY, 3), 'SCHEDULED');
    await t.prisma.attendanceMark.create({
      data: {
        organizationId: orgA,
        branchId: a1,
        lessonId: held.id,
        childId: a.id,
        status: 'PRESENT',
      },
    });

    // Заявка на разряды тренера 1: двое детей, по одному присвоен разряд.
    const app = await t.prisma.rankApplication.create({
      data: { organizationId: orgA, branchId: a1, coachId: coach1.id },
    });
    const item = (childId: string) =>
      t.prisma.rankApplicationItem.create({
        data: {
          applicationId: app.id,
          organizationId: orgA,
          childId,
          competitionName: 'Турнир',
          result: '1 место',
          requestedRank: 'III юношеский',
        },
      });
    const i1 = await item(a.id);
    await item(b.id);
    const at = new Date(Date.now() - 4 * DAY);
    await t.prisma.rankApplication.update({
      where: { id: app.id },
      data: { status: 'SUBMITTED', submittedAt: at, submittedById: uid.coachU! },
    });
    await t.prisma.rankApplication.update({
      where: { id: app.id },
      data: { status: 'IN_REVIEW', reviewStartedAt: at },
    });
    await t.prisma.rankApplication.update({
      where: { id: app.id },
      data: { status: 'FILED', filedAt: at },
    });
    await t.prisma.rankApplicationItem.update({
      where: { id: i1.id },
      data: {
        outcome: 'RANK_ASSIGNED',
        assignedRank: 'III юношеский',
        decidedOn: d(shift(TODAY, -1)),
        decidedAt: new Date(),
      },
    });
    await t.prisma.childRankRecord.create({
      data: {
        organizationId: orgA,
        childId: a.id,
        rank: 'III юношеский',
        assignedOn: d(shift(TODAY, -1)),
        itemId: i1.id,
      },
    });

    // Цель удержания организации — 90 % (не «зашитые» 95 %).
    await t.prisma.organizationAnalyticsSettings.create({
      data: { organizationId: orgA, retentionTargetPercent: '90' },
    });
    Object.assign(f, {
      coach1: coach1.id,
      coach2: coach2.id,
      coach3: coach3.id,
      e1: e1.id,
      dep1: dep1.id,
      dep2: dep2.id,
      depB: depB.id,
    });
  }

  describe('сводный дашборд (ТЗ 2.3.9)', () => {
    it('цель удержания организации, зона внимания с причинами, финансы и справки — по правам', async () => {
      await seedCoaches();
      const url = `${base}/coaches?${period}&organizationId=${f.orgA}`;
      const rep = await ok<CoachMetricsReport>(get('fin', url));
      expect(rep.retentionTargetPercent).toBe('90.0');
      expect(rep.financeVisible).toBe(true);
      expect(rep.items.map((i) => i.coach.id).sort()).toEqual(
        [f.coach1, f.coach2, f.coach3].sort(),
      );
      const c1 = rep.items.find((i) => i.coach.id === f.coach1)!;
      expect(c1.employeeId).toBe(f.e1);
      expect(c1.retention).toMatchObject({
        status: 'OK',
        percent: '50.0',
        targetPercent: '90.0',
        meetsTarget: false,
      });
      expect(c1.churn).toMatchObject({ count: 1, percent: '50.0', status: 'OK' });
      expect(c1.debts).toEqual({ children: 0, amount: '0.00' });
      expect(c1.turnover).toEqual({ status: 'METHOD_NOT_APPROVED', amount: null });
      expect(c1.certificatesChecked).toBe(true);
      expect(c1.attention).toEqual([
        'RETENTION_BELOW_TARGET',
        'CERTIFICATE_EXPIRED',
        'CERTIFICATE_EXPIRING',
        'CERTIFICATE_MISSING',
        'TASKS_OVERDUE',
      ]);
      const c2 = rep.items.find((i) => i.coach.id === f.coach2)!;
      expect(c2.attention).toEqual(['RETENTION_NO_DATA', 'CERTIFICATE_MISSING']);
      const c3 = rep.items.find((i) => i.coach.id === f.coach3)!;
      expect(c3).toMatchObject({ employeeId: null, certificatesChecked: false, children: 0 });
      expect(c3.attention).toEqual(['RETENTION_NO_DATA']);

      // Руководитель без финансового и медицинского права: долги/оборот скрыты, справки не оцениваются.
      const mgr = await ok<CoachMetricsReport>(get('mgr', url));
      expect(mgr.financeVisible).toBe(false);
      const m1 = mgr.items.find((i) => i.coach.id === f.coach1)!;
      expect(m1.debts).toBeNull();
      expect(m1.turnover).toBeNull();
      expect(m1.certificatesChecked).toBe(false);
      expect(m1.attention).toEqual(['RETENTION_BELOW_TARGET', 'TASKS_OVERDUE']);
    });

    it('фильтры подразделения и тренера; чужое подразделение → 404', async () => {
      await seedCoaches();
      const url = `${base}/coaches?${period}&organizationId=${f.orgA}`;
      const ids = async (extra: string) =>
        (await ok<CoachMetricsReport>(get('fin', url + extra))).items.map((i) => i.coach.id);
      expect(await ids(`&departmentId=${f.dep1}`)).toEqual([f.coach1]);
      expect(await ids(`&departmentId=${f.dep2}`)).toEqual([f.coach2]);
      expect(await ids(`&coachId=${f.coach2}`)).toEqual([f.coach2]);
      expect(await ids(`&departmentId=${f.dep1}&coachId=${f.coach2}`)).toEqual([]);
      expect(await status(get('fin', `${url}&departmentId=${f.depB}`))).toBe(404);
      // Руководитель филиала a2 видит только тренеров своего филиала.
      const a2 = await ok<CoachMetricsReport>(get('mgrA2', url));
      expect(a2.items.map((i) => i.coach.id)).toEqual([f.coach3]);
    });
  });

  describe('индивидуальный дашборд (ТЗ 2.3.8)', () => {
    it('тренер видит только себя: /coaches/me; чужой id → 404; финансы скрыты; справки — статусы', async () => {
      await seedCoaches();
      const me = await ok<CoachDashboard>(get('coachU', `${base}/coaches/me?${period}`));
      expect(me.coach).toMatchObject({ id: f.coach1, employeeId: f.e1 });
      expect(me.coach.branches.map((b) => b.id)).toEqual([f.a1]);
      expect(me.financeVisible).toBe(false);
      expect(me.metrics.debts).toBeNull();
      expect(me.metrics.turnover).toBeNull();
      expect(me.retentionTargetPercent).toBe('90.0');
      expect(me.groups).toEqual([
        expect.objectContaining({
          name: 'Группа 1',
          children: 1,
          capacity: 10,
          freePlaces: 9,
          fillPercent: '10.0',
          attendance: expect.objectContaining({ percent: '100.0', numerator: 1, denominator: 1 }),
        }),
      ]);
      expect(me.load).toMatchObject({ status: 'OK', percent: '10.0' });
      expect(me.lessons).toEqual({ held: 1, upcoming: 1, cancelled: 1 });
      expect(me.ranks).toEqual({ submitted: 2, assigned: 1, pending: 1 });
      expect(me.tasks).toEqual({ open: 2, overdue: 1 });
      expect(me.payroll).toEqual({ link: 'OWN' });
      expect(me.certificates.visible).toBe(true);
      expect(me.certificates.items!.map((c) => [c.type, c.status])).toEqual([
        ['PSYCHONEURO_CERT', 'VALID'],
        ['TB_CERT', 'EXPIRED'],
        ['NARCO_CERT', 'EXPIRING'],
        ['NO_CRIMINAL_RECORD', 'MISSING'],
      ]);
      expect(JSON.stringify(me)).not.toMatch(/fileId|storageKey|documentId/);
      expect(me.metrics.attention).toContain('CERTIFICATE_EXPIRED');

      // Свой id — 200, чужой — 404 (существование не раскрывается); чужой в фильтре списка — 404.
      expect(await status(get('coachU', `${base}/coaches/${f.coach1}/dashboard?${period}`))).toBe(
        200,
      );
      expect(await status(get('coachU', `${base}/coaches/${f.coach2}/dashboard?${period}`))).toBe(
        404,
      );
      expect(await status(get('coachU', `${base}/coaches/${f.coach2}?${period}`))).toBe(404);
      expect(await status(get('coachU', `${base}/coaches?${period}&coachId=${f.coach2}`))).toBe(
        404,
      );
      const list = await ok<CoachMetricsReport>(get('coachU', `${base}/coaches?${period}`));
      expect(list.items.map((i) => i.coach.id)).toEqual([f.coach1]);

      // Без записи тренера — 404; без прав — 403.
      expect(await status(get('fin', `${base}/coaches/me?${period}`))).toBe(404);
      expect(await status(get('nobody', `${base}/coaches/me?${period}`))).toBe(403);
      expect(await status(get('nobody', `${base}/coaches/${f.coach1}/dashboard?${period}`))).toBe(
        403,
      );
    });

    it('руководство: справки только с медицинским правом; финансы только с финансовым; область филиала', async () => {
      await seedCoaches();
      const url = `${base}/coaches/${f.coach1}/dashboard?${period}&organizationId=${f.orgA}`;
      const mgr = await ok<CoachDashboard>(get('mgr', url));
      expect(mgr.certificates).toEqual({ visible: false, items: null });
      expect(mgr.metrics.debts).toBeNull();
      expect(mgr.payroll).toEqual({ link: null });
      expect(mgr.tasks).toEqual({ open: 2, overdue: 1 });
      const fin = await ok<CoachDashboard>(get('fin', url));
      expect(fin.certificates.visible).toBe(true);
      expect(fin.metrics.debts).not.toBeNull();
      // Тренер без данных, но в области — дашборд с «Нет данных»; тренер вне филиала области — 404.
      const c3 = await ok<CoachDashboard>(
        get('mgrA2', `${base}/coaches/${f.coach3}/dashboard?${period}&organizationId=${f.orgA}`),
      );
      expect(c3.metrics.retention.status).toBe('NO_DATA');
      expect(c3.tasks).toBeNull();
      expect(c3.groups).toEqual([]);
      expect(await status(get('mgrA2', url))).toBe(404);
    });
  });

  describe('реестр детей: фильтр по ответственному администратору', () => {
    it('только текущие закрепления, область доступа не расширяется', async () => {
      const mkAssign = (childId: string, userId: string, branchId: string, ended = false) =>
        t.prisma.childResponsibleAdmin.create({
          data: {
            childId,
            branchId,
            organizationId: f.orgA!,
            userId,
            validFrom: new Date('2026-01-01T00:00:00Z'),
            validTo: ended ? new Date('2026-02-01T00:00:00Z') : null,
          },
        });
      const a = await mkChild('Альфа', f.a1!);
      const b = await mkChild('Бета', f.a1!);
      const c = await mkChild('Гамма', f.a1!);
      const dd = await mkChild('Дельта', f.a1!);
      const e = await mkChild('Эпсилон', f.a2!);
      await mkAssign(a.id, uid.adm1!, f.a1!);
      await mkAssign(b.id, uid.adm1!, f.a1!);
      await mkAssign(c.id, uid.adm1!, f.a1!, true); // закрепление закрыто
      await mkAssign(c.id, uid.adm2!, f.a1!);
      await mkAssign(dd.id, uid.adm2!, f.a1!);
      await mkAssign(e.id, uid.adm1!, f.a2!);
      const names = async (who: string, extra = '') =>
        (
          await ok<Paginated<ChildListItem>>(
            get(who, `/api/v1/children?responsibleAdminId=${uid.adm1}${extra}`),
          )
        ).items
          .map((i) => i.lastName)
          .sort();
      expect(await names('adm2')).toEqual(['Альфа', 'Бета']);
      expect(await names('fin')).toEqual(['Альфа', 'Бета', 'Эпсилон']);
      expect(await names('fin', `&branchId=${f.a1}`)).toEqual(['Альфа', 'Бета']);
      expect(await names('admA2')).toEqual(['Эпсилон']);
      expect(await status(get('fin', '/api/v1/children?responsibleAdminId=bad'))).toBe(400);
      expect(await status(get('nobody', `/api/v1/children?responsibleAdminId=${uid.adm1}`))).toBe(
        403,
      );
    });
  });
});
