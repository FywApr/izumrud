/**
 * Системные роли. Роль определяет набор разрешений, но НЕ область данных:
 * область (сеть / организация / филиал) задаётся назначением доступа (AccessAssignment).
 */
export const ROLE_CODES = [
  'system_admin',
  'network_manager',
  'branch_manager',
  'administrator',
  'coach',
  'sales_manager',
  'renewal_manager',
  /** Отдел учёта (Доработки 17.12.2026, Д1). */
  'accounting',
] as const;

export type RoleCode = (typeof ROLE_CODES)[number];

export const ROLE_LABELS: Record<RoleCode, string> = {
  system_admin: 'Администратор системы',
  network_manager: 'Руководитель сети',
  branch_manager: 'Руководитель филиала',
  administrator: 'Администратор филиала',
  coach: 'Тренер',
  sales_manager: 'Менеджер по продажам',
  renewal_manager: 'Менеджер продления',
  accounting: 'Отдел учёта',
};

export function isRoleCode(value: string): value is RoleCode {
  return (ROLE_CODES as readonly string[]).includes(value);
}

/**
 * Разрешения роли «Отдел учёта» (Д1, Доработки 17.12.2026; решение тех. лида, Q-FB17-02): перерасчёты (создание
 * заявлений, БЕЗ согласования), переводы, посещаемость (просмотр и отметка, без исправления), история и
 * жизненный цикл ребёнка, просмотр ваучеров/начислений, задачи (просмотр и обработка). Seed выдаёт набор
 * только при первом создании роли; роль никому не назначается. Область данных — назначение доступа.
 */
export const ACCOUNTING_ROLE_PERMISSIONS = [
  'children.read',
  'children.history.read',
  'children.lifecycle.read',
  'groups.read',
  'tariffs.read',
  'services.read',
  'services.transfer',
  'schedule.read',
  'attendance.read',
  'attendance.mark',
  'finance.charges.read',
  'finance.recalc.request',
  'tasks.read',
  'tasks.process',
] as const;
