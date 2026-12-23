import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  FakeStorage,
  createFranchiseOrganization,
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/** Академия (ТЗ 2.5.6, 2.5.12; ADR-072): курсы, назначения, прогресс, тесты, сертификаты, аттестация. Реальная PostgreSQL *_test. */
const P = PERMISSIONS;
const api = '/api/v1';
const pdf = (tag: string) =>
  Buffer.from(`%PDF-1.4\n% ${tag}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF`);

const LEARNER: PermissionCode[] = [P.ACADEMY_READ, P.LIBRARY_READ];
const FR_ADMIN: PermissionCode[] = [P.ACADEMY_READ, P.ACADEMY_ASSIGN, P.LIBRARY_READ];
const FR_MANAGER: PermissionCode[] = [
  P.ACADEMY_READ,
  P.ACADEMY_ASSIGN,
  P.ACADEMY_MANAGE,
  P.ACADEMY_ATTEST,
  P.LIBRARY_READ,
  P.LIBRARY_MANAGE,
];

describe('Академия (integration, PostgreSQL)', () => {
  let t: TestApp;
  const storage = new FakeStorage();
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string, m: 'get' | 'post' | 'patch' | 'put' | 'delete', url: string) =>
    http()[m](`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`);

  beforeAll(async () => {
    t = await createTestApp({ storage });
  });
  afterAll(async () => {
    await t.close();
  });

  async function addUser(key: string, p: Omit<Parameters<typeof createUser>[1], 'email'>) {
    const email = `${key.toLowerCase()}@test.local`;
    const u = await createUser(t.prisma, { ...p, email });
    f[`user${key}`] = u.id;
    tokens[key] = (await login(t.app, email)).accessToken;
    return u;
  }

  async function addEmployee(
    key: string,
    orgKey: string,
    branchKey: string,
    userId: string | null,
    name: string,
  ) {
    const org = f[`org${orgKey}`]!;
    const e = await t.prisma.employee.create({
      data: {
        organizationId: org,
        lastName: name,
        firstName: 'Тест',
        searchName: `${name} тест`.toLowerCase(),
        hiredOn: new Date('2026-01-01T00:00:00Z'),
        userId,
      },
    });
    const position = await t.prisma.position.upsert({
      where: { organizationId_name: { organizationId: org, name: 'Должность' } },
      update: {},
      create: { organizationId: org, name: 'Должность' },
    });
    await t.prisma.employeeAssignment.create({
      data: {
        organizationId: org,
        employeeId: e.id,
        branchId: f[`br${branchKey}`]!,
        positionId: position.id,
        validFrom: new Date('2026-01-01T00:00:00Z'),
      },
    });
    f[`emp${key}`] = e.id;
    return e;
  }

  beforeEach(async () => {
    storage.objects.clear();
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      coach: LEARNER,
      administrator: FR_ADMIN,
      branch_manager: FR_MANAGER,
      network_manager: [P.ACADEMY_READ, P.ACADEMY_ATTEST],
    });
    f.hqOrg = (await t.prisma.organization.create({ data: { name: 'ГО', type: 'OWN' } })).id;
    for (const k of ['1', '2']) {
      const org = await createFranchiseOrganization(t.prisma, {
        data: { name: `Франчайзи ${k}`, type: 'FRANCHISE' },
      });
      f[`org${k}`] = org.id;
      f[`br${k}`] = (
        await t.prisma.branch.create({
          data: { organizationId: org.id, name: `Филиал ${k}`, city: 'Астана' },
        })
      ).id;
      await addUser(`adm${k}`, {
        role: 'administrator',
        scopeType: 'ORGANIZATION',
        organizationId: org.id,
      });
      await addUser(`mgr${k}`, {
        role: 'branch_manager',
        scopeType: 'ORGANIZATION',
        organizationId: org.id,
      });
      const coach = await addUser(`coach${k}`, {
        role: 'coach',
        scopeType: 'BRANCH',
        organizationId: org.id,
        branchId: f[`br${k}`]!,
      });
      await addEmployee(`Coach${k}`, k, k, coach.id, `Тренеров${k}`);
      const second = await addUser(`coachB${k}`, {
        role: 'coach',
        scopeType: 'BRANCH',
        organizationId: org.id,
        branchId: f[`br${k}`]!,
      });
      await addEmployee(`CoachB${k}`, k, k, second.id, `Второй${k}`);
      await addEmployee(`Plain${k}`, k, k, null, `Безучётки${k}`);
    }
    await addUser('hq', { role: 'system_admin' });
    await addUser('netAttest', { role: 'network_manager', scopeType: 'NETWORK' });
  });

  // ------------------------------------------------------------------ helpers

  async function networkMaterial(title: string) {
    const r = await as('hq', 'post', '/library/materials').send({ kind: 'INSTRUCTION', title });
    expect(r.status).toBe(201);
    const v = await as('hq', 'post', `/library/materials/${r.body.id}/versions`).attach(
      'file',
      pdf(title),
      `${title}.pdf`,
    );
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    return r.body.id as string;
  }

  const TEST_2Q = (passingPercent: number | null) => ({
    title: 'Проверка знаний',
    passingPercent,
    questions: [
      {
        text: 'Один ответ',
        kind: 'SINGLE',
        options: [
          { text: 'верно', isCorrect: true },
          { text: 'неверно', isCorrect: false },
        ],
      },
      {
        text: 'Несколько',
        kind: 'MULTI',
        options: [
          { text: 'a', isCorrect: true },
          { text: 'b', isCorrect: true },
          { text: 'c', isCorrect: false },
        ],
      },
    ],
  });

  async function publishedCourse(
    opts: {
      passingPercent?: number | null;
      withTest?: boolean;
      materials?: number;
      who?: string;
      organizationId?: string;
    } = {},
  ) {
    const who = opts.who ?? 'hq';
    const mats: string[] = [];
    for (let i = 0; i < (opts.materials ?? 2); i++)
      mats.push(
        await networkMaterial(`Материал ${i + 1}-${Math.random().toString(16).slice(2, 6)}`),
      );
    const body: Record<string, unknown> = { title: 'Адаптация тренера', materialIds: mats };
    if (opts.organizationId) body.organizationId = opts.organizationId;
    if (opts.withTest !== false)
      body.test = TEST_2Q(opts.passingPercent === undefined ? null : opts.passingPercent);
    const c = await as(who, 'post', '/academy/courses').send(body);
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const p = await as(who, 'post', `/academy/courses/${c.body.id}/publish`);
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    return { id: c.body.id as string, mats };
  }

  async function assignTo(courseId: string, employeeIds: string[], who = 'hq') {
    const r = await as(who, 'post', '/academy/assignments').send({
      courseId,
      targetType: 'EMPLOYEE',
      employeeIds,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const list = await as(who, 'get', `/academy/assignments?courseId=${courseId}`);
    return list.body.items as { id: string; employee: { id: string } }[];
  }

  async function myAssignment(who: string) {
    const r = await as(who, 'get', '/academy/my/assignments');
    expect(r.status).toBe(200);
    return r.body[0] as { id: string };
  }

  async function answersFor(who: string, assignmentId: string, correct: boolean) {
    const d = await as(who, 'get', `/academy/my/assignments/${assignmentId}`);
    const course = await as('hq', 'get', `/academy/courses/${d.body.courseId}`);
    return course.body.test.questions.map(
      (q: { id: string; options: { id: string; text: string; isCorrect: boolean }[] }) => ({
        questionId: q.id,
        optionIds: q.options
          .filter((o) => o.isCorrect === correct)
          .map((o) => o.id)
          .slice(0, correct ? 9 : 1),
      }),
    );
  }

  // ------------------------------------------------------------------ tests

  it('курс: публикация проверяет состав; опубликованный курс неизменяем (сервис и БД); копия — черновик; порог только от администратора', async () => {
    const m = await networkMaterial('Основа');
    const empty = await as('hq', 'post', '/academy/courses').send({ title: 'Пустой' });
    expect(empty.status).toBe(201);
    expect((await as('hq', 'post', `/academy/courses/${empty.body.id}/publish`)).status).toBe(400);

    const bad = await as('hq', 'post', '/academy/courses').send({
      title: 'Плохой тест',
      materialIds: [m],
      test: {
        title: 'T',
        questions: [
          {
            text: 'q',
            kind: 'SINGLE',
            options: [
              { text: 'a', isCorrect: true },
              { text: 'b', isCorrect: true },
            ],
          },
        ],
      },
    });
    expect(bad.status).toBe(400);

    const { id } = await publishedCourse({ passingPercent: 70 });
    const detail = await as('hq', 'get', `/academy/courses/${id}`);
    expect(detail.body.status).toBe('PUBLISHED');
    expect(detail.body.passingPercent).toBe(70);
    expect(detail.body.test.questions[0].options[0]).toHaveProperty('isCorrect');
    expect(
      (await as('hq', 'patch', `/academy/courses/${id}`).send({ title: 'Новое' })).status,
    ).toBe(409);
    await expect(
      t.prisma.$executeRawUnsafe(`UPDATE academy_courses SET title = 'x' WHERE id = '${id}'`),
    ).rejects.toThrow();
    await expect(
      t.prisma.$executeRawUnsafe(
        `UPDATE academy_tests SET passing_percent = 1 WHERE course_id = '${id}'`,
      ),
    ).rejects.toThrow();
    await expect(
      t.prisma.$executeRawUnsafe(`DELETE FROM academy_course_items WHERE course_id = '${id}'`),
    ).rejects.toThrow();

    const copy = await as('hq', 'post', `/academy/courses/${id}/copy`);
    expect(copy.status).toBe(201);
    expect(copy.body.status).toBe('DRAFT');
    expect(
      (await as('hq', 'patch', `/academy/courses/${copy.body.id}`).send({ title: 'Версия 2' }))
        .status,
    ).toBe(200);

    // франчайзи не ведёт сетевые курсы; читает только опубликованные сетевые
    expect((await as('mgr1', 'post', '/academy/courses').send({ title: 'Сетевой' })).status).toBe(
      403,
    );
    expect((await as('adm1', 'get', `/academy/courses/${id}`)).status).toBe(200);
    const asLearner = await as('adm1', 'get', `/academy/courses/${id}`);
    expect(asLearner.body.test.questions[0].options[0]).not.toHaveProperty('isCorrect');
    expect((await as('adm1', 'get', `/academy/courses/${copy.body.id}`)).status).toBe(404);
    // порог теста без права academy.manage не задать
    expect((await as('adm1', 'post', '/academy/courses').send({ title: 'x' })).status).toBe(403);
  });

  it('назначения: по сотруднику, роли, филиалу, организации; повтор пропускается; изоляция организаций', async () => {
    const { id } = await publishedCourse({ withTest: false, materials: 1 });
    const byEmp = await as('adm1', 'post', '/academy/assignments').send({
      courseId: id,
      targetType: 'EMPLOYEE',
      employeeIds: [f.empCoach1!],
    });
    expect(byEmp.body).toMatchObject({ created: 1, skipped: 0 });
    const again = await as('adm1', 'post', '/academy/assignments').send({
      courseId: id,
      targetType: 'EMPLOYEE',
      employeeIds: [f.empCoach1!, f.empPlain1!],
    });
    expect(again.body).toMatchObject({ created: 1, skipped: 1 });

    // чужая организация — 404 и ничего не создаётся
    const cross = await as('adm1', 'post', '/academy/assignments').send({
      courseId: id,
      targetType: 'EMPLOYEE',
      employeeIds: [f.empCoach2!],
    });
    expect(cross.status).toBe(404);
    expect(
      (
        await as('adm1', 'post', '/academy/assignments').send({
          courseId: id,
          targetType: 'ORGANIZATION',
          organizationId: f.org2,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await as('adm1', 'post', '/academy/assignments').send({
          courseId: id,
          targetType: 'BRANCH',
          branchId: f.br2,
        })
      ).status,
    ).toBe(404);

    const role = await as('adm2', 'post', '/academy/assignments').send({
      courseId: id,
      targetType: 'ROLE',
      roleCode: 'coach',
    });
    expect(role.status, JSON.stringify(role.body)).toBe(201);
    expect(role.body.created).toBe(2); // только тренеры своей организации
    const branch = await as('hq', 'post', '/academy/assignments').send({
      courseId: id,
      targetType: 'BRANCH',
      branchId: f.br1,
    });
    expect(branch.body).toMatchObject({ created: 1, skipped: 2 }); // Второй1 — новый; Тренеров1, Безучётки1 уже назначены
    const org = await as('hq', 'post', '/academy/assignments').send({
      courseId: id,
      targetType: 'ORGANIZATION',
      organizationId: f.org2,
    });
    expect(org.body.created).toBe(1);

    const l1 = await as('adm1', 'get', '/academy/assignments');
    expect(l1.body.meta.total).toBe(3);
    expect(
      l1.body.items.every((a: { organizationId: string }) => a.organizationId === f.org1),
    ).toBe(true);
    expect((await as('hq', 'get', '/academy/assignments')).body.meta.total).toBe(6);
    // нет права назначать
    expect(
      (
        await as('coach1', 'post', '/academy/assignments').send({
          courseId: id,
          targetType: 'EMPLOYEE',
          employeeIds: [f.empCoach1!],
        })
      ).status,
    ).toBe(403);
    // курс организации нельзя назначить сотрудникам другой организации; организация-владелец ведёт его сама
    const net = await networkMaterial('Для курса организации');
    const orgCourse = await as('mgr1', 'post', '/academy/courses').send({
      title: 'Курс франчайзи 1',
      organizationId: f.org1,
      materialIds: [net],
    });
    expect(orgCourse.status, JSON.stringify(orgCourse.body)).toBe(201);
    await as('mgr1', 'post', `/academy/courses/${orgCourse.body.id}/publish`).expect(200);
    expect(
      (
        await as('hq', 'post', '/academy/assignments').send({
          courseId: orgCourse.body.id,
          targetType: 'EMPLOYEE',
          employeeIds: [f.empCoach2!],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await as('hq', 'post', '/academy/assignments').send({
          courseId: orgCourse.body.id,
          targetType: 'ORGANIZATION',
          organizationId: f.org2,
        })
      ).status,
    ).toBe(400);
    expect((await as('adm2', 'get', `/academy/courses/${orgCourse.body.id}`)).status).toBe(404);
    expect(
      (
        await as('adm1', 'post', '/academy/assignments').send({
          courseId: orgCourse.body.id,
          targetType: 'EMPLOYEE',
          employeeIds: [f.empCoach1!],
        })
      ).status,
    ).toBe(201);
    // org-курс с материалом другой организации не создать
    const otherMat = await as('mgr2', 'post', '/library/materials').send({
      kind: 'PDF',
      title: 'Чужой',
      organizationId: f.org2,
    });
    expect(
      (
        await as('mgr1', 'post', '/academy/courses').send({
          title: 'x',
          organizationId: f.org1,
          materialIds: [otherMat.body.id],
        })
      ).status,
    ).toBe(400);
  });

  it('прогресс → попытка теста → сертификат только при реальном завершении (порог задан)', async () => {
    const { id, mats } = await publishedCourse({ passingPercent: 100 });
    const [a] = await assignTo(id, [f.empCoach1!]);
    expect(a).toBeDefined();
    const mine = await myAssignment('coach1');
    let d = (await as('coach1', 'get', `/academy/my/assignments/${mine.id}`)).body;
    expect(d.status).toBe('NOT_STARTED');
    expect(d.certificateId).toBeNull();
    expect((await as('coach1', 'get', '/academy/my/certificates')).body).toHaveLength(0);

    // чужой не видит назначение
    expect((await as('coachB1', 'get', `/academy/my/assignments/${mine.id}`)).status).toBe(404);
    expect(
      (
        await as(
          'coach2',
          'post',
          `/academy/my/assignments/${mine.id}/items/${d.items[0].id}/complete`,
        )
      ).status,
    ).toBe(404);

    // скачивание материала по назначению
    const dl = await as(
      'coach1',
      'get',
      `/academy/my/assignments/${mine.id}/items/${d.items[0].id}/download`,
    );
    expect(dl.status).toBe(200);
    expect(
      (
        await as(
          'coach2',
          'get',
          `/academy/my/assignments/${mine.id}/items/${d.items[0].id}/download`,
        )
      ).status,
    ).toBe(404);

    // попытка с неверными ответами: порог 100% не достигнут → курс НЕ завершён, сертификата нет
    const bad = await as('coach1', 'post', `/academy/my/assignments/${mine.id}/test/attempts`).send(
      { answers: await answersFor('coach1', mine.id, false) },
    );
    expect(bad.status, JSON.stringify(bad.body)).toBe(201);
    expect(bad.body.attempt.passed).toBe(false);
    expect(bad.body.assignment.status).toBe('IN_PROGRESS');

    // все материалы изучены, но тест не сдан → не завершён
    for (const item of d.items) {
      const r = await as(
        'coach1',
        'post',
        `/academy/my/assignments/${mine.id}/items/${item.id}/complete`,
      );
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
    d = (await as('coach1', 'get', `/academy/my/assignments/${mine.id}`)).body;
    expect(d.status).toBe('IN_PROGRESS');
    expect(d.certificateId).toBeNull();
    expect(d.items.every((i: { completedAt: string | null }) => i.completedAt)).toBe(true);
    // идемпотентно
    expect(
      (
        await as(
          'coach1',
          'post',
          `/academy/my/assignments/${mine.id}/items/${d.items[0].id}/complete`,
        )
      ).status,
    ).toBe(200);
    expect(await t.prisma.academyCertificate.count()).toBe(0);

    // успешная попытка → COMPLETED + сертификат (в одной транзакции)
    const ok = await as('coach1', 'post', `/academy/my/assignments/${mine.id}/test/attempts`).send({
      answers: await answersFor('coach1', mine.id, true),
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.attempt).toMatchObject({ attemptNo: 2, passed: true, scorePercent: '100.00' });
    expect(ok.body.assignment.status).toBe('COMPLETED');
    expect(ok.body.assignment.certificateId).toBeTruthy();
    const certs = (await as('coach1', 'get', '/academy/my/certificates')).body;
    expect(certs).toHaveLength(1);
    expect(certs[0].number).toMatch(/^C-\d{6}$/);
    expect(certs[0].notice).toContain('Внутренний');
    const pdfRes = await as('coach1', 'get', `/academy/certificates/${certs[0].id}/download`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(Buffer.from(pdfRes.body).subarray(0, 5).toString()).toBe('%PDF-');
    // сертификат видит руководитель организации, но не чужой
    expect((await as('adm1', 'get', `/academy/certificates/${certs[0].id}/download`)).status).toBe(
      200,
    );
    expect((await as('adm2', 'get', `/academy/certificates/${certs[0].id}/download`)).status).toBe(
      404,
    );
    expect(
      (await as('coachB1', 'get', `/academy/certificates/${certs[0].id}/download`)).status,
    ).toBe(404);
    // завершённое нельзя ни дополнять, ни отменять
    expect(
      (
        await as('coach1', 'post', `/academy/my/assignments/${mine.id}/test/attempts`).send({
          answers: await answersFor('coach1', mine.id, true),
        })
      ).status,
    ).toBe(409);
    expect((await as('adm1', 'post', `/academy/assignments/${a!.id}/cancel`)).status).toBe(409);
    // иммутабельность на уровне БД
    await expect(
      t.prisma.$executeRawUnsafe(`UPDATE academy_certificates SET course_title = 'x'`),
    ).rejects.toThrow();
    await expect(t.prisma.$executeRawUnsafe(`DELETE FROM academy_test_attempts`)).rejects.toThrow();
    expect(mats).toHaveLength(2);
  });

  it('БД не допускает завершение и сертификат без выполнения условий', async () => {
    const { id } = await publishedCourse({ passingPercent: 60 });
    const [a] = await assignTo(id, [f.empCoach1!]);
    await expect(
      t.prisma.$executeRawUnsafe(
        `UPDATE academy_assignments SET status = 'COMPLETED', completed_at = now() WHERE id = '${a!.id}'`,
      ),
    ).rejects.toThrow();
    await expect(
      t.prisma.$executeRawUnsafe(
        `INSERT INTO academy_certificates (id, assignment_id, organization_id, employee_id, course_id, course_title, employee_name, completed_at)
         VALUES (gen_random_uuid(), '${a!.id}', '${f.org1}', '${f.empCoach1}', '${id}', 'x', 'y', now())`,
      ),
    ).rejects.toThrow();
    expect(await t.prisma.academyCertificate.count()).toBe(0);
    const row = await t.prisma.academyAssignment.findUniqueOrThrow({ where: { id: a!.id } });
    expect(row.status).toBe('NOT_STARTED');
  });

  it('порог не задан — тест информационный: нет «сдал/не сдал», курс завершается после попытки; сертификат без вердикта', async () => {
    const { id } = await publishedCourse({ passingPercent: null, materials: 1 });
    await assignTo(id, [f.empCoach1!]);
    const mine = await myAssignment('coach1');
    const d = (await as('coach1', 'get', `/academy/my/assignments/${mine.id}`)).body;
    expect(d.test.passingPercent).toBeNull();
    await as(
      'coach1',
      'post',
      `/academy/my/assignments/${mine.id}/items/${d.items[0].id}/complete`,
    ).expect(200);
    // материалы изучены, тест не взят — не завершено
    expect((await as('coach1', 'get', `/academy/my/assignments/${mine.id}`)).body.status).toBe(
      'IN_PROGRESS',
    );
    // неверные ответы: результат информационный (passed = null), но попытка засчитана
    const r = await as('coach1', 'post', `/academy/my/assignments/${mine.id}/test/attempts`).send({
      answers: await answersFor('coach1', mine.id, false),
    });
    expect(r.status).toBe(201);
    expect(r.body.attempt.passed).toBeNull();
    expect(Number(r.body.attempt.scorePercent)).toBeLessThan(100);
    expect(r.body.assignment.status).toBe('COMPLETED');
    const cert = (await as('coach1', 'get', '/academy/my/certificates')).body[0];
    expect(cert.passed).toBeNull();
    // БД: вердикт без порога запрещён
    const attemptRow = await t.prisma.academyTestAttempt.findFirstOrThrow();
    expect(attemptRow.passed).toBeNull();
  });

  it('валидация попытки: неполные/чужие ответы — 400; лимит попыток — 409', async () => {
    const { id } = await publishedCourse({ passingPercent: 50, materials: 1 });
    await as('hq', 'get', `/academy/courses/${id}`);
    await assignTo(id, [f.empCoach1!]);
    const mine = await myAssignment('coach1');
    expect(
      (
        await as('coach1', 'post', `/academy/my/assignments/${mine.id}/test/attempts`).send({
          answers: [],
        })
      ).status,
    ).toBe(400);
    const good = await answersFor('coach1', mine.id, true);
    expect(
      (
        await as('coach1', 'post', `/academy/my/assignments/${mine.id}/test/attempts`).send({
          answers: [{ ...good[0], optionIds: ['00000000-0000-4000-8000-000000000000'] }, good[1]],
        })
      ).status,
    ).toBe(400);
    // лимит попыток
    const limited = await as('hq', 'post', '/academy/courses').send({
      title: 'С лимитом',
      materialIds: [(await as('hq', 'get', `/academy/courses/${id}`)).body.items[0].material.id],
      test: { ...TEST_2Q(90), maxAttempts: 1 },
    });
    await as('hq', 'post', `/academy/courses/${limited.body.id}/publish`).expect(200);
    await assignTo(limited.body.id, [f.empCoachB1!]);
    const m2 = await myAssignment('coachB1');
    const wrong = await answersFor('coachB1', m2.id, false);
    expect(
      (
        await as('coachB1', 'post', `/academy/my/assignments/${m2.id}/test/attempts`).send({
          answers: wrong,
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await as('coachB1', 'post', `/academy/my/assignments/${m2.id}/test/attempts`).send({
          answers: wrong,
        })
      ).status,
    ).toBe(409);
  });

  it('аттестация: только уполномоченный ГО (область «Сеть»), запись неизменяема, видна по области', async () => {
    const body = {
      employeeId: f.empCoach1,
      result: 'PASSED',
      comment: 'Собеседование пройдено',
      attestedOn: '2026-12-10',
    };
    // право есть, но область — организация → отказ
    expect((await as('mgr1', 'post', '/academy/attestations').send(body)).status).toBe(403);
    // нет права
    expect((await as('adm1', 'post', '/academy/attestations').send(body)).status).toBe(403);
    expect(
      (
        await as('netAttest', 'post', '/academy/attestations').send({
          ...body,
          attestedOn: '2999-01-01',
        })
      ).status,
    ).toBe(400);
    expect(
      (await as('netAttest', 'post', '/academy/attestations').send({ ...body, result: 'MAYBE' }))
        .status,
    ).toBe(400);
    const ok = await as('netAttest', 'post', '/academy/attestations').send(body);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body).toMatchObject({
      result: 'PASSED',
      comment: 'Собеседование пройдено',
      organizationId: f.org1,
    });
    // видимость
    expect((await as('adm1', 'get', '/academy/attestations')).body.meta.total).toBe(1);
    expect((await as('adm2', 'get', '/academy/attestations')).body.meta.total).toBe(0);
    expect((await as('coach1', 'get', '/academy/attestations')).status).toBe(403);
    expect((await as('coach1', 'get', '/academy/my/attestations')).body).toHaveLength(1);
    expect((await as('coach2', 'get', '/academy/my/attestations')).body).toHaveLength(0);
    await expect(
      t.prisma.$executeRawUnsafe(`UPDATE academy_attestations SET result = 'FAILED'`),
    ).rejects.toThrow();
    await expect(t.prisma.$executeRawUnsafe(`DELETE FROM academy_attestations`)).rejects.toThrow();
    expect(
      await t.prisma.auditLog.count({ where: { action: 'academy.attestation_recorded' } }),
    ).toBe(1);
  });

  it('сводка: факты по организациям/филиалам, просроченные; область по правам; отмена назначения', async () => {
    const { id } = await publishedCourse({ withTest: false, materials: 1 });
    const due = new Date(Date.now() - 86_400_000).toISOString();
    await as('hq', 'post', '/academy/assignments')
      .send({ courseId: id, targetType: 'ORGANIZATION', organizationId: f.org1, dueAt: due })
      .expect(201);
    await as('hq', 'post', '/academy/assignments')
      .send({ courseId: id, targetType: 'ORGANIZATION', organizationId: f.org2 })
      .expect(201);
    // org1: тренер завершает курс
    const mine = await myAssignment('coach1');
    const d = (await as('coach1', 'get', `/academy/my/assignments/${mine.id}`)).body;
    await as(
      'coach1',
      'post',
      `/academy/my/assignments/${mine.id}/items/${d.items[0].id}/complete`,
    ).expect(200);

    const hq = (await as('hq', 'get', '/academy/summary')).body;
    expect(hq.totals).toMatchObject({
      assignments: 6,
      completed: 1,
      notStarted: 5,
      inProgress: 0,
      overdue: 2,
    });
    expect(hq.rows).toHaveLength(2);
    const fr1 = (await as('adm1', 'get', '/academy/summary')).body;
    expect(fr1.rows.map((r: { organizationId: string }) => r.organizationId)).toEqual([f.org1]);
    expect(fr1.totals.assignments).toBe(3);
    const branchRow = (await as('coach1', 'get', '/academy/summary')).body; // филиальная область
    expect(branchRow.rows.every((r: { branchId: string }) => r.branchId === f.br1)).toBe(true);
    expect(
      (await as('adm1', 'get', `/academy/summary?organizationId=${f.org2}`)).body.rows,
    ).toHaveLength(0);
    // отмена
    const list = (await as('adm1', 'get', '/academy/assignments?status=NOT_STARTED')).body.items;
    const victim = list[0];
    expect((await as('adm2', 'post', `/academy/assignments/${victim.id}/cancel`)).status).toBe(404);
    const cancelled = await as('adm1', 'post', `/academy/assignments/${victim.id}/cancel`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.cancelledAt).toBeTruthy();
    expect((await as('adm1', 'get', '/academy/summary')).body.totals.assignments).toBe(2);
  });
});
