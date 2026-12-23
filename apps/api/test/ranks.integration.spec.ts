import {
  PERMISSIONS,
  type PermissionCode,
  type RankApplicationDetail,
  type RankChildOption,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestApp,
  createUser,
  FakeStorage,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
  createFranchiseOrganization,
} from './support/test-app.js';

/** Заявки на разряды и шаблоны документов (ТЗ 2.3.6–2.3.7): реальная PostgreSQL *_test. */
const P = PERMISSIONS;
const COACH_PERMS: PermissionCode[] = [P.RANKS_APPLICATIONS_CREATE];
const MANAGER_PERMS: PermissionCode[] = [P.RANKS_APPLICATIONS_READ, P.RANKS_APPLICATIONS_PROCESS];
const READER_PERMS: PermissionCode[] = [P.RANKS_APPLICATIONS_READ];

const TEST_TEMPLATE_APPLICATION =
  '# Заявление (тестовый образец)\n{{child.fullName}}, {{child.birthDate}}, {{rank.competition}} ({{rank.competitionDate}}), {{rank.result}}, разряд {{rank.requested}}\nАдресат: {{rank.addressee}}\nШкола: {{school.name}}, {{school.address}}\nРуководитель: {{school.directorName}}\n[[подпись]]';
const TEST_TEMPLATE_PETITION =
  '# Ходатайство / Қолдау хат (тестовый образец)\n{{rank.addressee}}\nПросим присвоить {{rank.requested}} разряд: {{child.fullName}}, {{child.birthDate}}. {{rank.competition}}: {{rank.result}}.\n{{school.directorName}}\n[[подпись]]';

describe('Заявки на разряды (integration)', () => {
  const storage = new FakeStorage();
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const child: Record<string, string> = {};
  let orgA: string;
  let orgB: string;
  let branchA1: string;
  let branchA2: string;
  let branchB1: string;
  let coach1Id: string;
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) => http().post(url).set('Authorization', `Bearer ${tokens[who]}`),
    patch: (url: string) => http().patch(url).set('Authorization', `Bearer ${tokens[who]}`),
    put: (url: string) => http().put(url).set('Authorization', `Bearer ${tokens[who]}`),
  });
  const r = (path: string) => `/api/v1/ranks/${path}`;

  async function ok<T>(promise: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await promise;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }

  const fullItem = (childKey: string, extra: object = {}) => ({
    childId: child[childKey],
    competitionName: 'Кубок города (тест)',
    competitionDate: '2026-11-15',
    result: '2 место, многоборье',
    requestedRank: 'II юношеский',
    ...extra,
  });

  const draft = (items: object[] = [fullItem('c1')], extra: object = {}) =>
    ok<RankApplicationDetail>(
      as('coach1')
        .post(r('applications'))
        .send({ items, ...extra }),
      201,
    );

  async function submitted(items: object[] = [fullItem('c1')]) {
    const app = await draft(items);
    return ok<RankApplicationDetail>(as('coach1').post(r(`applications/${app.id}/submit`)), 200);
  }

  async function inReview(items: object[] = [fullItem('c1')]) {
    const app = await submitted(items);
    return ok<RankApplicationDetail>(as('manager').post(r(`applications/${app.id}/start-review`)));
  }

  async function createTemplates(
    which: ('RANK_APPLICATION' | 'RANK_PETITION')[] = ['RANK_APPLICATION', 'RANK_PETITION'],
  ) {
    for (const type of which)
      await ok(
        as('admin')
          .post('/api/v1/document-templates')
          .send({
            type,
            name: `${type} (тестовый образец)`,
            content:
              type === 'RANK_APPLICATION' ? TEST_TEMPLATE_APPLICATION : TEST_TEMPLATE_PETITION,
            signatureLabel: 'Директор школы',
          }),
        201,
      );
  }

  const fields = {
    'rank.addressee': 'Председателю комиссии (тест)',
    'school.directorName': 'Директор Тестов Т.Т.',
  };

  beforeAll(async () => {
    t = await createTestApp({ storage });
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    storage.objects.clear();
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      coach: COACH_PERMS,
      branch_manager: MANAGER_PERMS,
      administrator: READER_PERMS,
    });
    orgA = (await t.prisma.organization.create({ data: { name: 'Школа A', type: 'OWN' } })).id;
    orgB = (
      await createFranchiseOrganization(t.prisma, {
        data: { name: 'Франчайзи B', type: 'FRANCHISE' },
      })
    ).id;
    const mkBranch = async (organizationId: string, name: string) =>
      (
        await t.prisma.branch.create({
          data: { organizationId, name, city: 'Алматы', address: 'ул. Тестовая, 1' },
        })
      ).id;
    branchA1 = await mkBranch(orgA, 'Центральный');
    branchA2 = await mkBranch(orgA, 'Северный');
    branchB1 = await mkBranch(orgB, 'Франчайзи');

    const users: [string, Parameters<typeof createUser>[1]][] = [
      ['admin', { email: 'admin@test.local', role: 'system_admin' }],
      [
        'coach1',
        {
          email: 'coach1@test.local',
          fullName: 'Тренер Первый',
          role: 'coach',
          scopeType: 'BRANCH',
          organizationId: orgA,
          branchId: branchA1,
        },
      ],
      [
        'coach2',
        {
          email: 'coach2@test.local',
          fullName: 'Тренер Второй',
          role: 'coach',
          scopeType: 'BRANCH',
          organizationId: orgA,
          branchId: branchA1,
        },
      ],
      [
        'nocoach',
        {
          email: 'nocoach@test.local',
          role: 'coach',
          scopeType: 'BRANCH',
          organizationId: orgA,
          branchId: branchA1,
        },
      ],
      [
        'manager',
        {
          email: 'manager@test.local',
          fullName: 'Менеджер Разрядов',
          role: 'branch_manager',
          scopeType: 'ORGANIZATION',
          organizationId: orgA,
        },
      ],
      [
        'managerB',
        {
          email: 'managerb@test.local',
          role: 'branch_manager',
          scopeType: 'ORGANIZATION',
          organizationId: orgB,
        },
      ],
      [
        'reader',
        {
          email: 'reader@test.local',
          role: 'administrator',
          scopeType: 'BRANCH',
          organizationId: orgA,
          branchId: branchA1,
        },
      ],
    ];
    for (const [key, params] of users) {
      ids[key] = (await createUser(t.prisma, params)).id;
      tokens[key] = (await login(t.app, params.email)).accessToken;
    }
    const direction = await t.prisma.direction.create({ data: { name: 'Гимнастика (тест)' } });
    const mkCoach = async (key: string) =>
      (
        await t.prisma.coach.create({
          data: {
            organizationId: orgA,
            fullName: `Тренер ${key}`,
            userId: ids[key]!,
            branches: { create: { branchId: branchA1 } },
          },
        })
      ).id;
    coach1Id = await mkCoach('coach1');
    const coach2Id = await mkCoach('coach2');
    const hall = await t.prisma.hall.create({
      data: { organizationId: orgA, branchId: branchA1, name: 'Большой' },
    });
    const mkGroup = async (name: string, coachId: string) =>
      (
        await t.prisma.group.create({
          data: {
            organizationId: orgA,
            branchId: branchA1,
            name,
            directionId: direction.id,
            level: 'BEGINNER',
            coachId,
            hallId: hall.id,
          },
        })
      ).id;
    const group1 = await mkGroup('Группа 1', coach1Id);
    const group2 = await mkGroup('Группа 2', coach2Id);
    const tariff = await t.prisma.tariff.create({
      data: { name: 'Групповой (тест)', category: 'GROUP' },
    });
    const mkChild = async (
      key: string,
      organizationId: string,
      last: string,
      branchId: string,
      groupId?: string,
    ) => {
      const c = await t.prisma.child.create({
        data: {
          organizationId,
          lastName: last,
          firstName: 'Тестовый',
          birthDate: new Date('2016-05-20'),
          status: 'ACTIVE',
          searchName: `${last.toLowerCase()} тестовый`,
          branches: { create: { branchId } },
        },
      });
      child[key] = c.id;
      if (groupId)
        await t.prisma.childService.create({
          data: {
            organizationId,
            childId: c.id,
            branchId,
            groupId,
            tariffId: tariff.id,
            category: 'GROUP',
            startDate: new Date('2026-09-01'),
          },
        });
    };
    await mkChild('c1', orgA, 'Алиев', branchA1, group1);
    await mkChild('c2', orgA, 'Борисов', branchA1, group1);
    await mkChild('c3', orgA, 'Волков', branchA1, group2);
    await mkChild('c4', orgA, 'Гришин', branchA2);
    await mkChild('c5', orgB, 'Дарьин', branchB1);
  });

  describe('поиск детей', () => {
    it('own — только дети групп тренера; all — вся область, но не чужие филиалы и организации', async () => {
      const own = await ok<RankChildOption[]>(as('coach1').get(r('children-search')));
      expect(own.map((c) => c.fullName)).toEqual(['Алиев Тестовый', 'Борисов Тестовый']);
      expect(own.every((c) => c.inOwnGroup)).toBe(true);
      expect(Object.keys(own[0]!).sort()).toEqual(
        ['birthDate', 'branchNames', 'code', 'fullName', 'id', 'inOwnGroup'].sort(),
      );
      expect(own[0]!.birthDate).toBe('2016-05-20');
      const all = await ok<RankChildOption[]>(as('coach1').get(r('children-search?scope=all')));
      expect(all.map((c) => c.fullName)).toEqual([
        'Алиев Тестовый',
        'Борисов Тестовый',
        'Волков Тестовый',
      ]);
      expect(all.find((c) => c.fullName.startsWith('Волков'))!.inOwnGroup).toBe(false);
      const byName = await ok<RankChildOption[]>(
        as('coach1').get(r('children-search?scope=all&q=вол')),
      );
      expect(byName).toHaveLength(1);
      const code = own[0]!.code;
      const byCode = await ok<RankChildOption[]>(
        as('coach1').get(
          r(`children-search?scope=all&q=${encodeURIComponent(code.toLowerCase())}`),
        ),
      );
      expect(byCode.map((c) => c.id)).toEqual([own[0]!.id]);
    });

    it('без права или без профиля тренера — 403', async () => {
      expect((await as('manager').get(r('children-search'))).status).toBe(403);
      expect((await as('reader').get(r('children-search'))).status).toBe(403);
      expect((await as('nocoach').get(r('children-search'))).status).toBe(403);
      expect((await http().get(r('children-search'))).status).toBe(401);
    });
  });

  describe('черновик и отправка', () => {
    it('создание, область детей, дубль, идемпотентность по requestKey', async () => {
      const a = await draft([fullItem('c1'), fullItem('c3')], { requestKey: 'rk-1' });
      expect(a.status).toBe('DRAFT');
      expect(a.items).toHaveLength(2);
      expect(a.items[0]!.birthDate).toBe('2016-05-20');
      expect(a.actions).toMatchObject({ edit: true, submit: true, startReview: false });
      const again = await ok<RankApplicationDetail>(
        as('coach1')
          .post(r('applications'))
          .send({ items: [fullItem('c1')], requestKey: 'rk-1' }),
        201,
      );
      expect(again.id).toBe(a.id);
      expect(await t.prisma.rankApplication.count()).toBe(1);
      // чужой ключ
      expect(
        (await as('coach2').post(r('applications')).send({ items: [], requestKey: 'rk-1' })).status,
      ).toBe(409);
      // вне области: другой филиал, другая организация — 404; дубль — 400
      expect(
        (
          await as('coach1')
            .post(r('applications'))
            .send({ items: [fullItem('c4')] })
        ).status,
      ).toBe(404);
      expect(
        (
          await as('coach1')
            .post(r('applications'))
            .send({ items: [fullItem('c5')] })
        ).status,
      ).toBe(404);
      expect(
        (
          await as('coach1')
            .post(r('applications'))
            .send({ items: [fullItem('c1'), fullItem('c1')] })
        ).status,
      ).toBe(400);
      expect((await as('manager').post(r('applications')).send({ items: [] })).status).toBe(403);
      expect((await as('nocoach').post(r('applications')).send({ items: [] })).status).toBe(403);
      expect(await t.prisma.auditLog.count({ where: { action: 'rank_application.created' } })).toBe(
        1,
      );
    });

    it('отправка: неполная заявка отклоняется, затем SUBMITTED, правка заблокирована (сервис и БД)', async () => {
      const a = await draft([fullItem('c1', { result: undefined })]);
      const bad = await as('coach1').post(r(`applications/${a.id}/submit`));
      expect(bad.status).toBe(400);
      expect(
        (await ok<RankApplicationDetail>(as('coach1').get(r(`applications/${a.id}`)))).status,
      ).toBe('DRAFT');
      const empty = await draft([]);
      expect((await as('coach1').post(r(`applications/${empty.id}/submit`))).status).toBe(400);

      const fixed = await ok<RankApplicationDetail>(
        as('coach1')
          .patch(r(`applications/${a.id}`))
          .send({ note: 'Подтверждаю', items: [fullItem('c1', { notes: 'Протокол приложен' })] }),
      );
      expect(fixed.items[0]!.result).toBe('2 место, многоборье');
      const sent = await ok<RankApplicationDetail>(
        as('coach1').post(r(`applications/${a.id}/submit`)),
      );
      expect(sent.status).toBe('SUBMITTED');
      expect(sent.actions).toMatchObject({ edit: false, submit: false });
      // Подача не присваивает разряд.
      expect(sent.items[0]!.outcome).toBe('PENDING');
      expect(await t.prisma.childRankRecord.count()).toBe(0);

      expect(
        (
          await as('coach1')
            .patch(r(`applications/${a.id}`))
            .send({ note: 'Поздно' })
        ).status,
      ).toBe(409);
      expect((await as('coach1').post(r(`applications/${a.id}/submit`))).status).toBe(409);
      // Триггеры БД: прямая правка позиции и заявки после отправки невозможна.
      await expect(
        t.prisma
          .$executeRaw`UPDATE rank_application_items SET result = 'подмена' WHERE application_id = ${a.id}::uuid`,
      ).rejects.toThrow();
      await expect(
        t.prisma
          .$executeRaw`UPDATE rank_applications SET note = 'подмена' WHERE id = ${a.id}::uuid`,
      ).rejects.toThrow();
      await expect(
        t.prisma
          .$executeRaw`DELETE FROM rank_application_items WHERE application_id = ${a.id}::uuid`,
      ).rejects.toThrow();

      const actions = (
        await t.prisma.auditLog.findMany({
          where: { entityId: a.id },
          orderBy: { createdAt: 'asc' },
        })
      ).map((l) => l.action);
      expect(actions).toEqual([
        'rank_application.created',
        'rank_application.updated',
        'rank_application.submitted',
      ]);
      // Менеджер получил уведомление; автор — нет.
      expect(
        await t.prisma.notification.count({
          where: { recipientUserId: ids.manager!, kind: 'ranks.application_submitted' },
        }),
      ).toBe(1);
      expect(
        await t.prisma.notification.count({
          where: { recipientUserId: ids.coach1!, kind: 'ranks.application_submitted' },
        }),
      ).toBe(0);
    });

    it('параллельная отправка: ровно одна успешна', async () => {
      const a = await draft();
      const results = await Promise.all([
        as('coach1').post(r(`applications/${a.id}/submit`)),
        as('coach1').post(r(`applications/${a.id}/submit`)),
        as('coach1').post(r(`applications/${a.id}/submit`)),
      ]);
      expect(results.map((x) => x.status).sort()).toEqual([200, 409, 409]);
      expect(
        await t.prisma.rankApplicationEvent.count({
          where: { applicationId: a.id, action: 'submitted' },
        }),
      ).toBe(1);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'rank_application.submitted', entityId: a.id },
        }),
      ).toBe(1);
    });
  });

  describe('доступ к заявкам', () => {
    it('видимость: автор, read/process в области; чужие и другая организация — 404', async () => {
      const a = await submitted();
      expect((await as('coach1').get(r(`applications/${a.id}`))).status).toBe(200);
      expect((await as('manager').get(r(`applications/${a.id}`))).status).toBe(200);
      expect((await as('reader').get(r(`applications/${a.id}`))).status).toBe(200);
      expect((await as('coach2').get(r(`applications/${a.id}`))).status).toBe(404);
      expect((await as('managerB').get(r(`applications/${a.id}`))).status).toBe(404);
      const list = (who: string) =>
        ok<{ items: { id: string }[]; meta: { total: number } }>(as(who).get(r('applications')));
      expect((await list('coach1')).meta.total).toBe(1);
      expect((await list('manager')).meta.total).toBe(1);
      expect((await list('reader')).meta.total).toBe(1);
      expect((await list('coach2')).meta.total).toBe(0);
      expect((await list('managerB')).meta.total).toBe(0);
      expect((await as('nocoach').get(r('applications'))).status).toBe(200);
      // Регрессия: область «вся сеть» (system_admin) не должна теряться в OR-фильтре списка.
      expect((await list('admin')).items.some((i) => i.id === a.id)).toBe(true);
    });

    it('переходы менеджера требуют process; автор и читатель не могут', async () => {
      const a = await submitted();
      for (const who of ['coach1', 'reader', 'coach2', 'nocoach']) {
        expect((await as(who).post(r(`applications/${a.id}/start-review`))).status).toBe(403);
        expect(
          (
            await as(who)
              .post(r(`applications/${a.id}/return`))
              .send({ reason: 'x' })
          ).status,
        ).toBe(403);
      }
      expect((await as('managerB').post(r(`applications/${a.id}/start-review`))).status).toBe(404);
      // менеджер соседней организации с process, но без области: 404 на чтение заявки
      expect((await as('managerB').get(r(`applications/${a.id}`))).status).toBe(404);
      const reviewed = await ok<RankApplicationDetail>(
        as('manager').post(r(`applications/${a.id}/start-review`)),
      );
      expect(reviewed.status).toBe('IN_REVIEW');
      expect((await as('manager').post(r(`applications/${a.id}/start-review`))).status).toBe(409);
    });
  });

  describe('запрос изменений (возврат в черновик)', () => {
    it('причина обязательна, история сохраняется, тренер правит и отправляет повторно', async () => {
      const a = await submitted();
      expect(
        (
          await as('manager')
            .post(r(`applications/${a.id}/return`))
            .send({})
        ).status,
      ).toBe(400);
      const back = await ok<RankApplicationDetail>(
        as('manager')
          .post(r(`applications/${a.id}/return`))
          .send({ reason: 'Уточнить результат' }),
      );
      expect(back.status).toBe('DRAFT');
      expect(back.returnCount).toBe(1);
      expect(back.events.map((e) => e.action)).toEqual(['created', 'submitted', 'returned']);
      expect(back.events.at(-1)!.reason).toBe('Уточнить результат');
      expect(
        await t.prisma.notification.count({
          where: { recipientUserId: ids.coach1!, kind: 'ranks.application_returned' },
        }),
      ).toBe(1);
      await ok(
        as('coach1')
          .patch(r(`applications/${a.id}`))
          .send({ items: [fullItem('c1', { result: '1 место' })] }),
      );
      const again = await ok<RankApplicationDetail>(
        as('coach1').post(r(`applications/${a.id}/submit`)),
      );
      expect(again.status).toBe('SUBMITTED');
      expect(again.events.map((e) => e.action)).toEqual([
        'created',
        'submitted',
        'returned',
        'updated',
        'submitted',
      ]);
      // История неизменяема на уровне БД.
      await expect(
        t.prisma
          .$executeRaw`DELETE FROM rank_application_events WHERE application_id = ${a.id}::uuid`,
      ).rejects.toThrow();
      await expect(
        t.prisma
          .$executeRaw`UPDATE rank_application_events SET reason = 'x' WHERE application_id = ${a.id}::uuid`,
      ).rejects.toThrow();
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'rank_application.returned', entityId: a.id },
        }),
      ).toBe(1);
    });
  });

  describe('документы (шаблоны)', () => {
    it('нет шаблона — 409 «Шаблон не загружен», ничего не создаётся; один шаблон из двух — тоже 409', async () => {
      const a = await inReview();
      const item = a.items[0]!.id;
      const prev = await as('manager')
        .post(r(`applications/${a.id}/items/${item}/preview`))
        .send({});
      expect(prev.status).toBe(409);
      expect(JSON.stringify(prev.body)).toContain('Шаблон не загружен');
      expect((prev.body as { code: string }).code).toBe('TEMPLATE_NOT_UPLOADED');
      const gen = await as('manager')
        .post(r(`applications/${a.id}/items/${item}/documents`))
        .send({ allowMissing: true });
      expect(gen.status).toBe(409);
      expect(JSON.stringify(gen.body)).toContain('Шаблон не загружен');
      expect((gen.body as { code: string }).code).toBe('TEMPLATE_NOT_UPLOADED');
      await createTemplates(['RANK_APPLICATION']);
      const half = await as('manager')
        .post(r(`applications/${a.id}/items/${item}/documents`))
        .send({ allowMissing: true });
      expect(half.status).toBe(409);
      expect((half.body as { code: string }).code).toBe('TEMPLATE_NOT_UPLOADED');
      expect(await t.prisma.generatedDocument.count()).toBe(0);
      expect(storage.objects.size).toBe(0);
    });

    it('пара документов за одно действие: предпросмотр, ручные поля, скачивание, пересоздание', async () => {
      const a = await inReview();
      const item = a.items[0]!.id;
      await createTemplates();
      const preview = await ok<{
        application: { content: string; missing: string[] };
        petition: { content: string; missing: string[] };
      }>(
        as('manager')
          .post(r(`applications/${a.id}/items/${item}/preview`))
          .send({}),
      );
      expect(preview.application.content).toContain(
        'Алиев Тестовый, 20.05.2016, Кубок города (тест) (15.11.2026), 2 место, многоборье, разряд II юношеский',
      );
      expect(preview.application.content).toContain('Школа A, ул. Тестовая, 1');
      expect(preview.application.missing.sort()).toEqual(['rank.addressee', 'school.directorName']);
      const withFields = await ok<typeof preview>(
        as('manager')
          .post(r(`applications/${a.id}/items/${item}/preview`))
          .send({ fields }),
      );
      expect(withFields.petition.missing).toEqual([]);
      expect(withFields.petition.content).toContain('Председателю комиссии (тест)');
      expect(await t.prisma.generatedDocument.count()).toBe(0);

      // Не заполнены поля — формирование блокируется, пока менеджер не дополнит или не подтвердит.
      expect(
        (
          await as('manager')
            .post(r(`applications/${a.id}/items/${item}/documents`))
            .send({})
        ).status,
      ).toBe(400);
      expect(
        (
          await as('coach1')
            .post(r(`applications/${a.id}/items/${item}/documents`))
            .send({ fields })
        ).status,
      ).toBe(403);
      expect(
        (
          await as('reader')
            .post(r(`applications/${a.id}/items/${item}/documents`))
            .send({ fields })
        ).status,
      ).toBe(403);
      // неизвестный ключ отклоняется
      expect(
        (
          await as('manager')
            .post(r(`applications/${a.id}/items/${item}/documents`))
            .send({ fields: { 'child.iin': '1' } })
        ).status,
      ).toBe(400);

      const done = await ok<RankApplicationDetail>(
        as('manager')
          .post(r(`applications/${a.id}/items/${item}/documents`))
          .send({ fields }),
        201,
      );
      const doc = done.items[0]!;
      expect(doc.applicationDocument).toBeTruthy();
      expect(doc.petitionDocument).toBeTruthy();
      expect(doc.overrides).toMatchObject(fields);
      expect(await t.prisma.generatedDocument.count({ where: { type: 'RANK_APPLICATION' } })).toBe(
        1,
      );
      expect(await t.prisma.generatedDocument.count({ where: { type: 'RANK_PETITION' } })).toBe(1);
      const rows = await t.prisma.generatedDocument.findMany();
      expect(
        rows.every(
          (d) => d.relatedOperationRef === `rank-application:${a.id}` && d.childId === child.c1,
        ),
      ).toBe(true);

      const pdf = async (who: string, kind: string, status = 200) => {
        const res = await as(who)
          .get(r(`applications/${a.id}/items/${item}/documents/${kind}/content?inline=true`))
          .buffer(true)
          .parse((rs, cb) => {
            const chunks: Buffer[] = [];
            rs.on('data', (c: Buffer) => chunks.push(c));
            rs.on('end', () => cb(null, Buffer.concat(chunks)));
          });
        expect(res.status).toBe(status);
        return res;
      };
      const app = await pdf('manager', 'application');
      expect((app.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
      expect(app.headers['content-disposition']).toContain('inline');
      await pdf('reader', 'petition');
      // Автор заявки (тренер-владелец) скачивает документы своей заявки (security review L7).
      const own = await pdf('coach1', 'application');
      expect((own.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
      await pdf('coach2', 'application', 404);
      await pdf('managerB', 'application', 404);
      await pdf('manager', 'zzz', 404);

      // Пересоздание: новая пара, прежняя уходит в архив журнала.
      const regenerated = await ok<RankApplicationDetail>(
        as('manager')
          .post(r(`applications/${a.id}/items/${item}/documents`))
          .send({ fields: { 'rank.addressee': 'Другой адресат' } }),
        201,
      );
      expect(regenerated.items[0]!.applicationDocument!.id).not.toBe(doc.applicationDocument!.id);
      expect(await t.prisma.generatedDocument.count({ where: { status: 'ARCHIVED' } })).toBe(2);
      expect(await t.prisma.generatedDocument.count({ where: { status: 'ACTIVE' } })).toBe(2);
      const audit = await t.prisma.auditLog.count({
        where: { action: 'rank_application.documents_generated', entityId: a.id },
      });
      expect(audit).toBe(2);
    });

    it('общее действие «Сформировать» не принимает шаблоны разрядов; сохранение полей — только IN_REVIEW', async () => {
      await createTemplates();
      const tpl = await t.prisma.documentTemplate.findFirstOrThrow({
        where: { type: 'RANK_PETITION' },
      });
      const res = await as('admin')
        .post('/api/v1/documents/generate')
        .send({ templateId: tpl.id, childId: child.c1 });
      expect(res.status).toBe(400);
      const a = await submitted();
      expect(
        (
          await as('manager')
            .put(r(`applications/${a.id}/document-fields`))
            .send({ application: fields })
        ).status,
      ).toBe(409);
      await as('manager').post(r(`applications/${a.id}/start-review`));
      const saved = await ok<RankApplicationDetail>(
        as('manager')
          .put(r(`applications/${a.id}/document-fields`))
          .send({ application: fields }),
      );
      expect(saved.overrides).toMatchObject(fields);
      expect(
        (
          await as('manager')
            .put(r(`applications/${a.id}/document-fields`))
            .send({ application: { bogus: 'x' } })
        ).status,
      ).toBe(400);
    });
  });

  describe('подача и решения по разрядам', () => {
    it('FILED требует документов по всем детям; решения; запись о разряде у ребёнка; закрытие', async () => {
      const a = await inReview([fullItem('c1'), fullItem('c2')]);
      await createTemplates();
      const [i1, i2] = a.items.map((i) => i.id) as [string, string];
      expect((await as('manager').post(r(`applications/${a.id}/file`))).status).toBe(409);
      await ok(
        as('manager')
          .post(r(`applications/${a.id}/items/${i1}/documents`))
          .send({ fields }),
        201,
      );
      expect((await as('manager').post(r(`applications/${a.id}/file`))).status).toBe(409);
      await ok(
        as('manager')
          .post(r(`applications/${a.id}/items/${i2}/documents`))
          .send({ fields }),
        201,
      );
      // Решение до подачи невозможно.
      expect(
        (
          await as('manager')
            .post(r(`applications/${a.id}/items/${i1}/decision`))
            .send({ outcome: 'RANK_ASSIGNED', decidedOn: '2026-12-01' })
        ).status,
      ).toBe(409);
      const filed = await ok<RankApplicationDetail>(
        as('manager').post(r(`applications/${a.id}/file`)),
      );
      expect(filed.status).toBe('FILED');
      expect(filed.actions.decide).toBe(true);
      expect(await t.prisma.childRankRecord.count()).toBe(0);

      expect(
        (
          await as('coach1')
            .post(r(`applications/${a.id}/items/${i1}/decision`))
            .send({ outcome: 'RANK_ASSIGNED' })
        ).status,
      ).toBe(403);
      // отказ без причины
      expect(
        (
          await as('manager')
            .post(r(`applications/${a.id}/items/${i2}/decision`))
            .send({ outcome: 'REJECTED' })
        ).status,
      ).toBe(400);
      const assigned = await ok<RankApplicationDetail>(
        as('manager')
          .post(r(`applications/${a.id}/items/${i1}/decision`))
          .send({
            outcome: 'RANK_ASSIGNED',
            assignedRank: 'II юношеский',
            decidedOn: '2026-12-01',
          }),
      );
      expect(assigned.status).toBe('FILED');
      expect(assigned.items[0]).toMatchObject({
        outcome: 'RANK_ASSIGNED',
        assignedRank: 'II юношеский',
        decidedOn: '2026-12-01',
      });
      const record = await t.prisma.childRankRecord.findMany();
      expect(record).toHaveLength(1);
      expect(record[0]).toMatchObject({ childId: child.c1, rank: 'II юношеский', itemId: i1 });
      expect(record[0]!.assignedOn.toISOString().slice(0, 10)).toBe('2026-12-01');
      // повторное решение и возврат после решения
      expect(
        (
          await as('manager')
            .post(r(`applications/${a.id}/items/${i1}/decision`))
            .send({ outcome: 'REJECTED', comment: 'x' })
        ).status,
      ).toBe(409);
      expect(
        (
          await as('manager')
            .post(r(`applications/${a.id}/return`))
            .send({ reason: 'x' })
        ).status,
      ).toBe(409);
      const closed = await ok<RankApplicationDetail>(
        as('manager')
          .post(r(`applications/${a.id}/items/${i2}/decision`))
          .send({ outcome: 'REJECTED', comment: 'Результат не подтверждён' }),
      );
      expect(closed.status).toBe('CLOSED');
      expect(await t.prisma.childRankRecord.count()).toBe(1);
      expect(closed.events.map((e) => e.action)).toEqual([
        'created',
        'submitted',
        'review_started',
        'documents_generated',
        'documents_generated',
        'filed',
        'decided',
        'decided',
        'closed',
      ]);
      // Закрытая заявка и записи о разрядах неизменяемы в БД.
      await expect(
        t.prisma.$executeRaw`UPDATE child_rank_records SET rank = 'x'`,
      ).rejects.toThrow();
      await expect(t.prisma.$executeRaw`DELETE FROM child_rank_records`).rejects.toThrow();
      await expect(
        t.prisma
          .$executeRaw`UPDATE rank_applications SET status = 'DRAFT' WHERE id = ${a.id}::uuid`,
      ).rejects.toThrow();
      const actions = new Set(
        (await t.prisma.auditLog.findMany({ where: { entityId: a.id } })).map((l) => l.action),
      );
      for (const x of [
        'created',
        'submitted',
        'review_started',
        'documents_generated',
        'filed',
        'decided',
        'closed',
      ])
        expect(actions.has(`rank_application.${x}`)).toBe(true);
    });

    it('параллельное решение по одному ребёнку: одна запись о разряде', async () => {
      const a = await inReview();
      await createTemplates();
      const item = a.items[0]!.id;
      await ok(
        as('manager')
          .post(r(`applications/${a.id}/items/${item}/documents`))
          .send({ fields }),
        201,
      );
      await ok(as('manager').post(r(`applications/${a.id}/file`)));
      const results = await Promise.all(
        [1, 2, 3].map(() =>
          as('manager')
            .post(r(`applications/${a.id}/items/${item}/decision`))
            .send({ outcome: 'RANK_ASSIGNED', decidedOn: '2026-12-01' }),
        ),
      );
      expect(results.map((x) => x.status).sort()).toEqual([200, 409, 409]);
      expect(await t.prisma.childRankRecord.count()).toBe(1);
    });

    it('возврат на рассмотрении снимает ссылки на документы; документы остаются в журнале', async () => {
      const a = await inReview();
      await createTemplates();
      await ok(
        as('manager')
          .post(r(`applications/${a.id}/items/${a.items[0]!.id}/documents`))
          .send({ fields }),
        201,
      );
      const back = await ok<RankApplicationDetail>(
        as('manager')
          .post(r(`applications/${a.id}/return`))
          .send({ reason: 'Ошибка в разряде' }),
      );
      expect(back.items[0]!.applicationDocument).toBeNull();
      expect(await t.prisma.generatedDocument.count()).toBe(2);
    });
  });

  describe('флаг временного пароля (замена маркера 1970-01-01)', () => {
    it('колонка must_change_password: по умолчанию false; перенос маркера из миграции', async () => {
      const u = await createUser(t.prisma, { email: 'marker@test.local' });
      expect(
        (await t.prisma.user.findUniqueOrThrow({ where: { id: u.id } })).mustChangePassword,
      ).toBe(false);
      await t.prisma
        .$executeRaw`UPDATE users SET password_changed_at = '1970-01-01T00:00:00Z' WHERE id = ${u.id}::uuid`;
      // тот же оператор, что в миграции 20261211120000_users_must_change_password
      await t.prisma
        .$executeRaw`UPDATE users SET must_change_password = true WHERE password_changed_at = TIMESTAMPTZ '1970-01-01 00:00:00+00'`;
      const rows = await t.prisma.user.findMany({
        select: { email: true, mustChangePassword: true },
      });
      expect(rows.filter((x) => x.mustChangePassword).map((x) => x.email)).toEqual([
        'marker@test.local',
      ]);
      void coach1Id;
    });
  });
});
