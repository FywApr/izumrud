import {
  dateOnly,
  normalizePhone,
  normalizeSearch,
  buildSearchName,
} from '../children-parents/shared/normalize.js';
import type { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AuditService } from '../audit/audit.service.js';

/** Название должности для созданных сотрудников-тренеров (кадровое название, прав не даёт). */
export const COACH_POSITION_NAME = 'Тренер';
export const COACH_ASSIGNMENT_REASON = 'Создано из справочника тренеров';

export const MAPPING_ACTIONS = [
  'LINK_EXISTING',
  'CREATE_EMPLOYEE',
  'SKIP_ARCHIVED',
  'SKIP_AMBIGUOUS',
  'SKIP_NO_BRANCH',
  'SKIP_INCOMPLETE_NAME',
] as const;
export type MappingAction = (typeof MAPPING_ACTIONS)[number];

export interface MappingItem {
  coachId: string;
  organizationId: string;
  action: MappingAction;
  matchedBy?: 'USER' | 'NAME';
  employeeId?: string;
  /** Для SKIP_AMBIGUOUS: сколько кандидатов найдено. */
  candidates?: number;
}

export interface MappingResult {
  mode: 'DRY_RUN' | 'APPLY';
  total: number;
  summary: Record<MappingAction, number>;
  /** Только в режиме APPLY: сколько записей реально изменено. */
  applied: { linked: number; created: number };
  items: MappingItem[];
}

type Db = Pick<PrismaService, '$transaction'> & Prisma.TransactionClient;

/**
 * Идемпотентное сопоставление `coaches ↔ employees` (docs/employees-payroll-delta.md, §3.1, M1).
 * Обрабатываются только тренеры с пустым `employee_id`, поэтому повторный запуск ничего не меняет.
 * Правила:
 *  1) есть `coaches.user_id` и у сотрудника той же организации тот же `user_id` — связываем (USER);
 *  2) иначе по точному совпадению ФИО среди сотрудников организации без тренера: один кандидат —
 *     связываем (NAME), несколько или у нескольких тренеров одно ФИО — SKIP_AMBIGUOUS, вручную;
 *  3) иначе создаём сотрудника: должность «Тренер», назначения по филиалам тренера (первый — основной),
 *     дата приёма — дата создания записи тренера (настоящая дата приёма неизвестна);
 *  4) архивные тренеры, тренеры без филиала и с неполным ФИО (меньше двух слов) пропускаются.
 * Каждое изменение — в отдельной транзакции с записью аудита; ничего не удаляется.
 */
export async function mapCoachesToEmployees(
  prisma: Db,
  audit: Pick<AuditService, 'record'>,
  options: { apply: boolean; organizationId?: string },
): Promise<MappingResult> {
  const coaches = await prisma.coach.findMany({
    where: {
      employeeId: null,
      ...(options.organizationId ? { organizationId: options.organizationId } : {}),
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      organizationId: true,
      fullName: true,
      phone: true,
      userId: true,
      status: true,
      createdAt: true,
      branches: {
        orderBy: [{ createdAt: 'asc' }, { branchId: 'asc' }],
        select: { branchId: true },
      },
    },
  });

  const organizationIds = [...new Set(coaches.map((coach) => coach.organizationId))];
  const employees = organizationIds.length
    ? await prisma.employee.findMany({
        where: { organizationId: { in: organizationIds } },
        select: {
          id: true,
          organizationId: true,
          userId: true,
          searchName: true,
          coach: { select: { id: true } },
        },
      })
    : [];
  const free = employees.filter((employee) => employee.coach === null);
  const nameGroups = new Map<string, number>();
  for (const coach of coaches) {
    const key = `${coach.organizationId}|${normalizeSearch(coach.fullName)}`;
    nameGroups.set(key, (nameGroups.get(key) ?? 0) + 1);
  }

  const items: MappingItem[] = [];
  const claimed = new Set<string>();
  for (const coach of coaches) {
    const base = { coachId: coach.id, organizationId: coach.organizationId };
    if (coach.status === 'ARCHIVED') {
      items.push({ ...base, action: 'SKIP_ARCHIVED' });
      continue;
    }
    const byUser = coach.userId
      ? free.find(
          (employee) =>
            employee.organizationId === coach.organizationId &&
            employee.userId === coach.userId &&
            !claimed.has(employee.id),
        )
      : undefined;
    if (byUser) {
      claimed.add(byUser.id);
      items.push({ ...base, action: 'LINK_EXISTING', matchedBy: 'USER', employeeId: byUser.id });
      continue;
    }
    const normalized = normalizeSearch(coach.fullName);
    const candidates = free.filter(
      (employee) =>
        employee.organizationId === coach.organizationId && employee.searchName === normalized,
    );
    const sameNameCoaches = nameGroups.get(`${coach.organizationId}|${normalized}`) ?? 1;
    if (candidates.length > 0 && (candidates.length > 1 || sameNameCoaches > 1)) {
      items.push({ ...base, action: 'SKIP_AMBIGUOUS', candidates: candidates.length });
      continue;
    }
    if (candidates.length === 1) {
      const candidate = candidates[0] as (typeof candidates)[number];
      if (claimed.has(candidate.id)) {
        items.push({ ...base, action: 'SKIP_AMBIGUOUS', candidates: 1 });
        continue;
      }
      claimed.add(candidate.id);
      items.push({ ...base, action: 'LINK_EXISTING', matchedBy: 'NAME', employeeId: candidate.id });
      continue;
    }
    if (coach.fullName.trim().split(/\s+/).filter(Boolean).length < 2) {
      items.push({ ...base, action: 'SKIP_INCOMPLETE_NAME' });
      continue;
    }
    if (coach.branches.length === 0) {
      items.push({ ...base, action: 'SKIP_NO_BRANCH' });
      continue;
    }
    items.push({ ...base, action: 'CREATE_EMPLOYEE' });
  }

  const summary = Object.fromEntries(MAPPING_ACTIONS.map((a) => [a, 0])) as Record<
    MappingAction,
    number
  >;
  for (const item of items) summary[item.action] += 1;
  const result: MappingResult = {
    mode: options.apply ? 'APPLY' : 'DRY_RUN',
    total: items.length,
    summary,
    applied: { linked: 0, created: 0 },
    items,
  };
  if (!options.apply) return result;

  const byId = new Map(coaches.map((coach) => [coach.id, coach]));
  for (const item of items) {
    if (item.action !== 'LINK_EXISTING' && item.action !== 'CREATE_EMPLOYEE') continue;
    const coach = byId.get(item.coachId);
    if (!coach) continue;
    await prisma.$transaction(async (tx) => {
      // Идемпотентность и защита от гонки: связываем только тренера, который всё ещё без сотрудника.
      let employeeId = item.employeeId;
      if (item.action === 'CREATE_EMPLOYEE') {
        const parts = coach.fullName.trim().split(/\s+/);
        const lastName = parts[0] as string;
        const firstName = parts[1] as string;
        const middleName = parts.length > 2 ? parts.slice(2).join(' ') : null;
        const position =
          (await tx.position.findUnique({
            where: {
              organizationId_name: {
                organizationId: coach.organizationId,
                name: COACH_POSITION_NAME,
              },
            },
            select: { id: true },
          })) ??
          (await tx.position.create({
            data: { organizationId: coach.organizationId, name: COACH_POSITION_NAME },
            select: { id: true },
          }));
        const hiredOn = new Date(`${dateOnly(coach.createdAt)}T00:00:00.000Z`);
        const created = await tx.employee.create({
          data: {
            organizationId: coach.organizationId,
            lastName,
            firstName,
            middleName,
            searchName: buildSearchName(lastName, firstName, middleName),
            phone: coach.phone ? normalizePhone(coach.phone) : null,
            userId: coach.userId,
            hiredOn,
          },
          select: { id: true },
        });
        employeeId = created.id;
        for (const [index, branch] of coach.branches.entries()) {
          await tx.employeeAssignment.create({
            data: {
              organizationId: coach.organizationId,
              employeeId: created.id,
              branchId: branch.branchId,
              positionId: position.id,
              isPrimary: index === 0,
              validFrom: hiredOn,
              reason: COACH_ASSIGNMENT_REASON,
            },
          });
        }
        await audit.record(
          {
            actorUserId: null,
            action: 'employee.created_from_coach',
            entityType: 'Employee',
            entityId: created.id,
            organizationId: coach.organizationId,
            branchId: coach.branches[0]?.branchId ?? null,
            data: { coachId: coach.id, branches: coach.branches.length },
          },
          tx,
        );
      }
      const linked = await tx.coach.updateMany({
        where: { id: coach.id, employeeId: null },
        data: { employeeId: employeeId as string },
      });
      if (linked.count !== 1)
        throw new Error(`Тренер ${coach.id} уже сопоставлен (параллельный запуск)`);
      await audit.record(
        {
          actorUserId: null,
          action: 'coach.linked_to_employee',
          entityType: 'Coach',
          entityId: coach.id,
          organizationId: coach.organizationId,
          data: { employeeId, matchedBy: item.matchedBy ?? 'CREATED' },
        },
        tx,
      );
    });
    if (item.action === 'CREATE_EMPLOYEE') result.applied.created += 1;
    else result.applied.linked += 1;
  }
  return result;
}
