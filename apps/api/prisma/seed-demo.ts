/**
 * Демо-данные для разработки и E2E (только синтетические значения, явно помеченные «Демо»).
 *  - организация и два филиала (бизнес-модуль «Филиалы» ещё не реализован, а дети требуют филиал);
 *  - роль `demo_branch_operator` (несистемная) с правами модуля «Дети и родители» без ИИН и медицины;
 *  - пользователь этой роли в первом филиале (E2E_BRANCH_USER_EMAIL / E2E_BRANCH_USER_PASSWORD);
 *  - один ребёнок во втором филиале — для проверки, что чужие данные недоступны;
 *  - десять вымышленных семей (ребёнок + родитель) для наглядного реестра.
 * Идемпотентен. Отказывается работать при NODE_ENV=production. Существующие данные не изменяет.
 */
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import argon2 from 'argon2';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { ARGON2_OPTIONS, PASSWORD_MIN_LENGTH } from '../src/modules/auth/password.service.js';
import { seedE2eFranchise } from './seed-e2e-franchise.js';

try {
  const { config: loadEnv } = await import('dotenv');
  loadEnv({
    path: [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../../.env')],
    quiet: true,
  });
} catch {
  // переменные задаёт окружение
}

const ORG_NAME = 'Демо-организация (тестовые данные)';
const BRANCH_1 = 'Демо-филиал Центральный';
const BRANCH_2 = 'Демо-филиал Северный';
const ROLE_CODE = 'demo_branch_operator';
const OPERATOR: PermissionCode[] = [
  PERMISSIONS.CHILDREN_READ,
  PERMISSIONS.CHILDREN_CREATE,
  PERMISSIONS.CHILDREN_UPDATE,
  PERMISSIONS.CHILDREN_ARCHIVE,
  PERMISSIONS.CHILDREN_HISTORY_READ,
  PERMISSIONS.PARENTS_READ,
  PERMISSIONS.PARENTS_CREATE,
  PERMISSIONS.PARENTS_UPDATE,
  PERMISSIONS.PARENTS_CONTACTS_READ,
  PERMISSIONS.DOCUMENTS_READ,
  PERMISSIONS.DOCUMENTS_UPLOAD,
  // «Зачисление и услуги»: без согласования изменений и спецусловий (они — у руководства).
  PERMISSIONS.GROUPS_READ,
  PERMISSIONS.TARIFFS_READ,
  PERMISSIONS.SERVICES_READ,
  PERMISSIONS.SERVICES_ENROLL,
  PERMISSIONS.SERVICES_CHANGE,
  PERMISSIONS.SERVICES_END,
  PERMISSIONS.SERVICES_EXPEL,
  PERMISSIONS.SERVICES_TRANSFER,
  // Доработка «Дети и родители»: задачи, документы по шаблонам, работа с семьёй (без медицины).
  PERMISSIONS.TASKS_READ,
  PERMISSIONS.TASKS_CREATE,
  PERMISSIONS.DOCUMENTS_GENERATE,
  PERMISSIONS.CHILDREN_RESPONSIBLE_ASSIGN,
  PERMISSIONS.CLIENT_WORK_MANAGE,
  // «Филиалы» (демо-роль уровня филиала): без создания филиалов и смены статуса.
  PERMISSIONS.BRANCHES_READ,
  PERMISSIONS.BRANCHES_UPDATE,
  PERMISSIONS.BRANCH_PROFILE_READ,
  PERMISSIONS.BRANCH_PROFILE_MANAGE,
  PERMISSIONS.EQUIPMENT_READ,
  PERMISSIONS.EQUIPMENT_MANAGE,
  PERMISSIONS.EQUIPMENT_MOVE,
  PERMISSIONS.BRANCHES_ANALYTICS_READ,
  // «Группы и залы»: календарь, отметки и пробные филиала; без изменения расписания и согласования.
  PERMISSIONS.SCHEDULE_READ,
  PERMISSIONS.ATTENDANCE_READ,
  PERMISSIONS.ATTENDANCE_MARK,
  PERMISSIONS.TRIALS_READ,
  PERMISSIONS.TRIALS_MANAGE,
  PERMISSIONS.TRIALS_FEEDBACK,
  // «Финансы» (демо-роль филиала): просмотр, ручная оплата и заявление на перерасчёт; без
  // согласования, возвратов, списаний, перераспределения, закрытия месяца и массовых операций.
  PERMISSIONS.FINANCE_READ,
  PERMISSIONS.FINANCE_CHARGES_READ,
  PERMISSIONS.FINANCE_PAYMENTS_CREATE,
  PERMISSIONS.FINANCE_RECALC_REQUEST,
];
/** Демо-тренер: только свои занятия (права «*.own») и заявка на перенос. */
const COACH_ROLE_CODE = 'demo_coach';
const COACH: PermissionCode[] = [
  PERMISSIONS.SCHEDULE_READ_OWN,
  PERMISSIONS.ATTENDANCE_MARK_OWN,
  PERMISSIONS.TRIALS_FEEDBACK_OWN,
  PERMISSIONS.SCHEDULE_TRANSFER_REQUEST,
];

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error('Демо-данные запрещены в production');
  const databaseUrl = process.env.DATABASE_URL;
  const email = process.env.E2E_BRANCH_USER_EMAIL?.trim().toLowerCase();
  const password = process.env.E2E_BRANCH_USER_PASSWORD ?? '';
  if (!databaseUrl || !email) throw new Error('Нужны DATABASE_URL и E2E_BRANCH_USER_EMAIL');
  if (password.length < PASSWORD_MIN_LENGTH || /CHANGE_ME/i.test(password)) {
    throw new Error(`E2E_BRANCH_USER_PASSWORD: не короче ${PASSWORD_MIN_LENGTH} символов`);
  }

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  try {
    const org =
      (await prisma.organization.findFirst({ where: { name: ORG_NAME } })) ??
      (await prisma.organization.create({ data: { name: ORG_NAME, type: 'OWN' } }));
    const branch = async (name: string) =>
      (await prisma.branch.findFirst({ where: { organizationId: org.id, name } })) ??
      (await prisma.branch.create({ data: { organizationId: org.id, name } }));
    const b1 = await branch(BRANCH_1);
    const b2 = await branch(BRANCH_2);
    // Справочник способов оплаты демо-стенда (ТЗ 2.2.7) — не денежные операции, помечены «демо».
    // Ф8: у терминала и Kaspi номер чека/перевода обязателен (методы, которыми управляет этот seed).
    for (const [name, channel, requiresReference] of [
      ['Наличные (демо)', 'Касса филиала', false],
      ['Карта через терминал (демо)', 'Терминал филиала', true],
      ['Kaspi (демо)', 'Перевод Kaspi (ручной ввод)', true],
    ] as const) {
      const exists = await prisma.paymentMethod.findFirst({
        where: { organizationId: org.id, name },
      });
      if (!exists)
        await prisma.paymentMethod.create({
          data: { organizationId: org.id, name, channel, requiresReference },
        });
      else if (requiresReference && !exists.requiresReference)
        await prisma.paymentMethod.update({
          where: { id: exists.id },
          data: { requiresReference: true },
        });
    }

    const role = await prisma.role.upsert({
      where: { code: ROLE_CODE },
      create: {
        code: ROLE_CODE,
        name: 'Демо: оператор филиала',
        description: 'Только для разработки и E2E',
        isSystem: false,
      },
      update: {},
    });
    const permissions = await prisma.permission.findMany({ where: { code: { in: OPERATOR } } });
    await prisma.rolePermission.createMany({
      data: permissions.map((p) => ({ roleId: role.id, permissionId: p.id })),
      skipDuplicates: true,
    });

    const user =
      (await prisma.user.findUnique({ where: { email } })) ??
      (await prisma.user.create({
        data: {
          email,
          fullName: 'Демо Оператор Филиала',
          passwordHash: await argon2.hash(password, ARGON2_OPTIONS),
        },
      }));
    const assigned = await prisma.accessAssignment.findFirst({
      where: { userId: user.id, roleId: role.id, branchId: b1.id, validTo: null },
    });
    if (!assigned) {
      await prisma.accessAssignment.create({
        data: {
          userId: user.id,
          roleId: role.id,
          scopeType: 'BRANCH',
          organizationId: org.id,
          branchId: b1.id,
        },
      });
    }

    // Демо-тренер — только если заданы E2E_COACH_EMAIL / E2E_COACH_PASSWORD (секреты — в .env).
    const coachEmail = process.env.E2E_COACH_EMAIL?.trim().toLowerCase();
    const coachPassword = process.env.E2E_COACH_PASSWORD ?? '';
    if (
      coachEmail &&
      coachPassword.length >= PASSWORD_MIN_LENGTH &&
      !/CHANGE_ME/i.test(coachPassword)
    ) {
      const coachRole = await prisma.role.upsert({
        where: { code: COACH_ROLE_CODE },
        create: {
          code: COACH_ROLE_CODE,
          name: 'Демо: тренер',
          description: 'Только для разработки и E2E',
          isSystem: false,
        },
        update: {},
      });
      const coachPermissions = await prisma.permission.findMany({ where: { code: { in: COACH } } });
      await prisma.rolePermission.createMany({
        data: coachPermissions.map((p) => ({ roleId: coachRole.id, permissionId: p.id })),
        skipDuplicates: true,
      });
      const coachUser =
        (await prisma.user.findUnique({ where: { email: coachEmail } })) ??
        (await prisma.user.create({
          data: {
            email: coachEmail,
            fullName: 'Демо Тренер',
            passwordHash: await argon2.hash(coachPassword, ARGON2_OPTIONS),
          },
        }));
      if (
        !(await prisma.accessAssignment.findFirst({
          where: { userId: coachUser.id, roleId: coachRole.id, branchId: b1.id, validTo: null },
        }))
      )
        await prisma.accessAssignment.create({
          data: {
            userId: coachUser.id,
            roleId: coachRole.id,
            scopeType: 'BRANCH',
            organizationId: org.id,
            branchId: b1.id,
          },
        });
      const coach =
        (await prisma.coach.findFirst({ where: { userId: coachUser.id } })) ??
        (await prisma.coach.create({
          data: {
            organizationId: org.id,
            fullName: 'Демо Тренер (тестовые данные)',
            userId: coachUser.id,
          },
        }));
      await prisma.coachBranch.createMany({
        data: [{ coachId: coach.id, branchId: b1.id, organizationId: org.id }],
        skipDuplicates: true,
      });
    }

    const foreignExists = await prisma.child.findFirst({
      where: { organizationId: org.id, lastName: 'Демо-Северный' },
    });
    if (!foreignExists) {
      await prisma.$transaction(async (tx) => {
        const child = await tx.child.create({
          data: {
            organizationId: org.id,
            lastName: 'Демо-Северный',
            firstName: 'Ребёнок',
            birthDate: new Date('2018-03-01T00:00:00.000Z'),
            status: 'COLD',
            searchName: 'демо-северный ребенок',
          },
        });
        await tx.childBranch.create({
          data: { childId: child.id, branchId: b2.id, organizationId: org.id },
        });
        await tx.childStatusHistory.create({
          data: { childId: child.id, newStatus: 'COLD', reason: 'Демо-данные' },
        });
      });
    }
    const createdFamilies = await seedDemoFamilies(prisma, org.id, [b1.id, b2.id]);
    const catalog = await seedDemoCatalog(prisma, org.id, [b1.id, b2.id]);
    const templates = await seedDemoTemplates(prisma);
    // Тестовые роли франчайзинга создаются ТОЛЬКО в БД с суффиксом `_e2e` (см. seed-e2e-franchise.ts).
    console.log(`E2E-роли франчайзинга: ${await seedE2eFranchise(prisma, databaseUrl)}`);
    console.log(
      `Демо-данные готовы: ${ORG_NAME}; пользователь ${email} (филиал «${BRANCH_1}»)` +
        (createdFamilies ? `; добавлено семей: ${createdFamilies}` : '') +
        (catalog ? `; справочники: ${catalog}` : '') +
        (templates ? `; технические образцы шаблонов: ${templates}` : ''),
    );
  } finally {
    await prisma.$disconnect();
  }
}

/**
 * Вымышленные семьи для наглядного реестра (ФИО собраны из распространённых имён, телефоны —
 * из зарезервированного диапазона +7 700 000 0xxx, e-mail — домен example.test).
 * Статусы только «Пробное занятие» и «Холодная база»: «Действующий клиент» выставляет модуль
 * «Зачисление и услуги» (ТЗ 2.1.7), которого ещё нет. Документов и ИИН нет.
 */
type DemoFamily = {
  child: [lastName: string, firstName: string, middleName: string | null, birthDate: string];
  status: 'TRIAL' | 'COLD';
  branch: 0 | 1;
  parent: [lastName: string, firstName: string, middleName: string | null];
  relation: 'MOTHER' | 'FATHER' | 'GUARDIAN';
};

const DEMO_FAMILIES: DemoFamily[] = [
  {
    child: ['Ахметова', 'Амина', 'Ерлановна', '2017-04-12'],
    status: 'TRIAL',
    branch: 0,
    parent: ['Ахметова', 'Динара', 'Сериковна'],
    relation: 'MOTHER',
  },
  {
    child: ['Иванова', 'София', 'Андреевна', '2018-09-03'],
    status: 'TRIAL',
    branch: 0,
    parent: ['Иванова', 'Ольга', 'Викторовна'],
    relation: 'MOTHER',
  },
  {
    child: ['Нурланова', 'Айлин', null, '2019-01-25'],
    status: 'COLD',
    branch: 0,
    parent: ['Нурланов', 'Бауыржан', 'Маратович'],
    relation: 'FATHER',
  },
  {
    child: ['Ким', 'Валерия', 'Сергеевна', '2016-06-30'],
    status: 'TRIAL',
    branch: 0,
    parent: ['Ким', 'Елена', 'Олеговна'],
    relation: 'MOTHER',
  },
  {
    child: ['Садыкова', 'Томирис', 'Асхатовна', '2015-11-08'],
    status: 'COLD',
    branch: 0,
    parent: ['Садыкова', 'Гульнара', 'Тимуровна'],
    relation: 'MOTHER',
  },
  {
    child: ['Петрова', 'Алиса', 'Дмитриевна', '2018-02-14'],
    status: 'TRIAL',
    branch: 0,
    parent: ['Петрова', 'Наталья', 'Игоревна'],
    relation: 'MOTHER',
  },
  {
    child: ['Жумабекова', 'Аружан', null, '2017-07-19'],
    status: 'TRIAL',
    branch: 0,
    parent: ['Жумабекова', 'Сауле', 'Кайратовна'],
    relation: 'GUARDIAN',
  },
  {
    child: ['Смирнова', 'Ева', 'Павловна', '2019-05-02'],
    status: 'COLD',
    branch: 0,
    parent: ['Смирнов', 'Павел', 'Александрович'],
    relation: 'FATHER',
  },
  {
    child: ['Оспанова', 'Камила', 'Ринатовна', '2016-10-21'],
    status: 'TRIAL',
    branch: 1,
    parent: ['Оспанова', 'Айгерим', 'Болатовна'],
    relation: 'MOTHER',
  },
  {
    child: ['Белова', 'Мария', 'Евгеньевна', '2017-12-09'],
    status: 'COLD',
    branch: 1,
    parent: ['Белова', 'Ирина', 'Сергеевна'],
    relation: 'MOTHER',
  },
];

async function seedDemoFamilies(
  prisma: PrismaClient,
  organizationId: string,
  branchIds: [string, string],
): Promise<number> {
  const search = (...parts: (string | null)[]) =>
    parts.filter(Boolean).join(' ').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
  let created = 0;
  for (const [index, family] of DEMO_FAMILIES.entries()) {
    const [lastName, firstName, middleName, birthDate] = family.child;
    const exists = await prisma.child.findFirst({
      where: {
        organizationId,
        lastName,
        firstName,
        birthDate: new Date(`${birthDate}T00:00:00.000Z`),
      },
    });
    if (exists) continue;
    const [pLast, pFirst, pMiddle] = family.parent;
    const branchId = branchIds[family.branch];
    await prisma.$transaction(async (tx) => {
      const child = await tx.child.create({
        data: {
          organizationId,
          lastName,
          firstName,
          middleName,
          birthDate: new Date(`${birthDate}T00:00:00.000Z`),
          status: family.status,
          searchName: search(lastName, firstName, middleName),
        },
      });
      await tx.childBranch.create({ data: { childId: child.id, branchId, organizationId } });
      await tx.childStatusHistory.create({
        data: { childId: child.id, newStatus: family.status, reason: 'Демо-данные' },
      });
      const parent = await tx.parent.create({
        data: {
          organizationId,
          homeBranchId: branchId,
          lastName: pLast,
          firstName: pFirst,
          middleName: pMiddle,
          phone: `+77000000${String(101 + index).padStart(3, '0')}`,
          email: `demo.parent${index + 1}@example.test`,
          searchName: search(pLast, pFirst, pMiddle),
        },
      });
      await tx.childParentRelation.create({
        data: {
          childId: child.id,
          parentId: parent.id,
          organizationId,
          relationshipType: family.relation,
          isPrimaryContact: true,
          isLegalRepresentative: true,
        },
      });
    });
    created += 1;
  }
  return created;
}

/**
 * Демо-справочники для зачисления: направление, тренеры, залы, группы с регулярным расписанием
 * и тарифы с версией цены. Только создаёт недостающее (по названию); существующее не меняет.
 */
async function seedDemoCatalog(
  prisma: PrismaClient,
  organizationId: string,
  [b1, b2]: [string, string],
): Promise<string | null> {
  const created: string[] = [];
  const direction =
    (await prisma.direction.findUnique({ where: { name: 'Художественная гимнастика' } })) ??
    (await prisma.direction.create({ data: { name: 'Художественная гимнастика' } }));

  const coach = async (fullName: string, branchIds: string[]) => {
    const found = await prisma.coach.findFirst({ where: { organizationId, fullName } });
    if (found) return found;
    created.push(`тренер ${fullName}`);
    const row = await prisma.coach.create({ data: { organizationId, fullName } });
    await prisma.coachBranch.createMany({
      data: branchIds.map((branchId) => ({ coachId: row.id, branchId, organizationId })),
    });
    return row;
  };
  const c1 = await coach('Демо Тренер Айгуль Серикова', [b1]);
  const c2 = await coach('Демо Тренер Мария Ковалёва', [b1, b2]);
  const c3 = await coach('Демо Тренер Дана Мухамедова', [b2]);

  const hall = async (branchId: string, name: string) =>
    (await prisma.hall.findUnique({ where: { branchId_name: { branchId, name } } })) ??
    (await prisma.hall.create({ data: { organizationId, branchId, name } }));
  // Демо-категории оснащения (справочник сети, ТЗ 2.1.17) — технические, переименовываются заказчиком.
  for (const [i, name] of [
    'Демо · Ковры и помосты',
    'Демо · Гимнастические снаряды',
    'Демо · Мебель',
  ].entries())
    await prisma.equipmentCategory.upsert({
      where: { name },
      create: { name, sortOrder: i },
      update: {},
    });
  const h1 = await hall(b1, 'Большой зал');
  const h2 = await hall(b1, 'Малый зал');
  const h3 = await hall(b2, 'Зал 1');

  const group = async (
    branchId: string,
    name: string,
    level: 'BEGINNER' | 'SPORT',
    coachId: string,
    hallId: string,
    days: number[],
    start: number,
  ) => {
    const found = await prisma.group.findFirst({ where: { branchId, name } });
    if (found) return;
    created.push(`группа ${name}`);
    await prisma.$transaction(async (tx) => {
      const g = await tx.group.create({
        data: { organizationId, branchId, name, directionId: direction.id, level, coachId, hallId },
      });
      await tx.groupCoachAssignment.create({
        data: { organizationId, groupId: g.id, coachId, validFrom: new Date(), source: 'CREATED' },
      });
      await tx.scheduleSlot.createMany({
        data: days.map((dayOfWeek) => ({
          groupId: g.id,
          branchId,
          hallId,
          coachId,
          dayOfWeek,
          startMinute: start,
          endMinute: start + 60,
        })),
      });
    });
  };
  await group(
    b1,
    'Начальная подготовка · Пн/Ср/Пт 17:00',
    'BEGINNER',
    c1.id,
    h1.id,
    [1, 3, 5],
    17 * 60,
  );
  await group(b1, 'Начальная подготовка · Вт/Чт 17:00', 'BEGINNER', c2.id, h2.id, [2, 4], 17 * 60);
  await group(
    b1,
    'Спортивная группа · Пн/Ср/Пт 18:30',
    'SPORT',
    c1.id,
    h1.id,
    [1, 3, 5],
    18 * 60 + 30,
  );
  await group(b2, 'Начальная подготовка · Пн/Ср 18:00', 'BEGINNER', c3.id, h3.id, [1, 3], 18 * 60);

  const tariff = async (data: {
    name: string;
    category: 'GROUP' | 'INDIVIDUAL' | 'TRIAL' | 'SINGLE' | 'VOUCHER' | 'VOUCHER_WITH_SURCHARGE';
    level?: 'BEGINNER' | 'SPORT';
    lessonsPerWeek?: number;
    lessonsPerMonth?: number;
    validityDays?: number;
    amount: string;
    surcharge?: string;
    withDirection?: boolean;
  }) => {
    const found = await prisma.tariff.findFirst({ where: { name: data.name } });
    if (found) return;
    created.push(`тариф ${data.name}`);
    await prisma.tariff.create({
      data: {
        name: data.name,
        category: data.category,
        directionId: data.withDirection === false ? null : direction.id,
        level: data.level ?? null,
        lessonsPerWeek: data.lessonsPerWeek ?? null,
        lessonsPerMonth: data.lessonsPerMonth ?? null,
        lessonDurationMinutes: 60,
        validityDays: data.validityDays ?? 30,
        priceVersions: {
          create: {
            amount: data.amount,
            surchargeAmount: data.surcharge ?? null,
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
            scope: 'NETWORK',
            comment: 'Демо-цена',
          },
        },
      },
    });
  };
  await tariff({
    name: 'Демо · Групповой 2 раза в неделю',
    category: 'GROUP',
    level: 'BEGINNER',
    lessonsPerWeek: 2,
    lessonsPerMonth: 8,
    amount: '20000',
  });
  await tariff({
    name: 'Демо · Групповой 3 раза в неделю',
    category: 'GROUP',
    level: 'BEGINNER',
    lessonsPerWeek: 3,
    lessonsPerMonth: 12,
    amount: '27000',
  });
  await tariff({
    name: 'Демо · Спортивная 3 раза в неделю',
    category: 'GROUP',
    level: 'SPORT',
    lessonsPerWeek: 3,
    lessonsPerMonth: 12,
    amount: '32000',
  });
  await tariff({
    name: 'Демо · Индивидуальное занятие',
    category: 'INDIVIDUAL',
    lessonsPerMonth: 4,
    amount: '10000',
    withDirection: false,
  });
  await tariff({
    name: 'Демо · Разовое занятие',
    category: 'SINGLE',
    level: 'BEGINNER',
    lessonsPerWeek: 1,
    lessonsPerMonth: 1,
    amount: '3000',
  });
  await tariff({
    name: 'Демо · Ваучер 2 раза в неделю',
    category: 'VOUCHER',
    level: 'BEGINNER',
    lessonsPerWeek: 2,
    lessonsPerMonth: 8,
    validityDays: 60,
    amount: '15000',
  });
  await tariff({
    name: 'Демо · Ваучер с доплатой',
    category: 'VOUCHER_WITH_SURCHARGE',
    level: 'BEGINNER',
    lessonsPerWeek: 2,
    lessonsPerMonth: 8,
    validityDays: 60,
    amount: '15000',
    surcharge: '5000',
  });
  await tariff({
    name: 'Демо · Пробное занятие',
    category: 'TRIAL',
    lessonsPerWeek: 1,
    lessonsPerMonth: 1,
    validityDays: 7,
    amount: '0',
    withDirection: false,
  });
  return created.length ? `${created.length} записей` : null;
}

/**
 * Технические образцы шаблонов (ТЗ 2.1.30) — только для демонстрации механизма подстановки.
 * Это НЕ юридический текст: утверждённые формы предоставляет заказчик (Q-D1); шаблоны помечены
 * как неутверждённые и заменяются уполномоченным сотрудником через новую версию.
 */
async function seedDemoTemplates(prisma: PrismaClient): Promise<number> {
  const notice = 'ТЕХНИЧЕСКИЙ ОБРАЗЕЦ — форма не утверждена заказчиком';
  const samples: {
    type: 'APPLICATION' | 'EXPULSION_ORDER' | 'DETACHMENT_SHEET' | 'MEMO';
    name: string;
    content: string;
  }[] = [
    {
      type: 'APPLICATION',
      name: 'Демо · Заявление (образец)',
      content: `# Заявление\n## ${notice}\nРебёнок: {{child.fullName}}, дата рождения {{child.birthDate}}, код {{child.code}}\nФилиал: {{branch.name}}\nОснование: {{basis}}\nСвязанная операция: {{operation}}\nДата: {{document.date}}\n\n[[подпись]]`,
    },
    {
      type: 'EXPULSION_ORDER',
      name: 'Демо · Приказ на отчисление (образец)',
      content: `# Приказ на отчисление\n## ${notice}\nРебёнок: {{child.fullName}} ({{child.code}})\nФилиал: {{branch.name}}, {{branch.address}}\nОперация: {{operation}}\nОснование: {{basis}}\nОтветственный: {{employee.fullName}}\nДата: {{document.date}}\n\n[[подпись]]\n[[печать]]`,
    },
    {
      type: 'DETACHMENT_SHEET',
      name: 'Демо · Открепительный лист (образец)',
      content: `# Открепительный лист\n## ${notice}\nРебёнок: {{child.fullName}}, {{child.birthDate}}\nФилиал: {{branch.name}}\nОперация: {{operation}}\nДата: {{document.date}}\n\n[[подпись]]\n[[печать]]`,
    },
    {
      type: 'MEMO',
      name: 'Демо · Докладная (образец)',
      content: `# Докладная записка\n## ${notice}\nАдресат: {{memo.addressee}}\nОт: {{author.fullName}}\nРебёнок: {{child.fullName}} ({{child.code}}), филиал {{branch.name}}\nОписание события: {{memo.event}}\nОснование: {{basis}}\nПредложения: {{memo.proposals}}\nДата: {{document.date}}\n\n[[подпись]]`,
    },
  ];
  let created = 0;
  for (const sample of samples) {
    const exists = await prisma.documentTemplate.findFirst({ where: { name: sample.name } });
    if (exists) continue;
    await prisma.documentTemplate.create({
      data: {
        type: sample.type,
        name: sample.name,
        isOfficial: false,
        versions: {
          create: {
            version: 1,
            content: sample.content,
            signatureLabel: 'Ответственный сотрудник',
            comment: notice,
          },
        },
      },
    });
    created += 1;
  }
  return created;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
