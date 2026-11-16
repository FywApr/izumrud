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
};

export function isRoleCode(value: string): value is RoleCode {
  return (ROLE_CODES as readonly string[]).includes(value);
}
