import {
  BITRIX24_CHILD_STATUSES,
  BITRIX24_DEFAULT_EVENT_TYPES,
  BITRIX24_EVENT_TYPES,
  BITRIX24_MAPPING_KEYS,
  BITRIX24_SETTINGS_VERSION,
  type Bitrix24BranchMapping,
  type Bitrix24ChildStatus,
  type Bitrix24EventType,
  type Bitrix24FieldMapping,
  type Bitrix24Settings,
} from '@izumrud/shared';

/** Код поля Битрикс24: `NAME`, `PHONE`, `UF_CRM_1700000000`, с префиксом `contact.` — поле связанного контакта. */
export const BITRIX24_FIELD_CODE = /^(contact\.)?[A-Za-z][A-Za-z0-9_]{0,63}$/;
const MAX_BRANCH_MAP = 100;
const MAX_MAP_KEY = 200;

export function emptyMapping(): Bitrix24FieldMapping {
  return Object.fromEntries(
    BITRIX24_MAPPING_KEYS.map((k) => [k, null]),
  ) as unknown as Bitrix24FieldMapping;
}

export function defaultSettings(): Bitrix24Settings {
  return {
    version: BITRIX24_SETTINGS_VERSION,
    revision: 0,
    eventTypes: [...BITRIX24_DEFAULT_EVENT_TYPES],
    mapping: emptyMapping(),
    branch: { field: null, map: {}, defaultBranchId: null },
    childDefaultStatus: 'TRIAL',
  };
}

/** Читает настройки из `integration_connections.settings`; неполные/повреждённые значения заменяются значениями по умолчанию. */
export function readSettings(raw: unknown): Bitrix24Settings {
  const base = defaultSettings();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  const mapping = emptyMapping();
  const rawMapping = (r.mapping && typeof r.mapping === 'object' ? r.mapping : {}) as Record<
    string,
    unknown
  >;
  for (const key of BITRIX24_MAPPING_KEYS) {
    const v = rawMapping[key];
    mapping[key] = typeof v === 'string' && BITRIX24_FIELD_CODE.test(v) ? v : null;
  }
  const eventTypes = Array.isArray(r.eventTypes)
    ? (r.eventTypes.filter(
        (e): e is Bitrix24EventType =>
          typeof e === 'string' && (BITRIX24_EVENT_TYPES as readonly string[]).includes(e),
      ) as Bitrix24EventType[])
    : base.eventTypes;
  const rawBranch = (r.branch && typeof r.branch === 'object' ? r.branch : {}) as Record<
    string,
    unknown
  >;
  const map: Record<string, string> = {};
  if (rawBranch.map && typeof rawBranch.map === 'object')
    for (const [k, v] of Object.entries(rawBranch.map as Record<string, unknown>))
      if (typeof v === 'string') map[k] = v;
  const branch: Bitrix24BranchMapping = {
    field:
      typeof rawBranch.field === 'string' && BITRIX24_FIELD_CODE.test(rawBranch.field)
        ? rawBranch.field
        : null,
    map,
    defaultBranchId:
      typeof rawBranch.defaultBranchId === 'string' ? rawBranch.defaultBranchId : null,
  };
  const status = r.childDefaultStatus;
  return {
    version: BITRIX24_SETTINGS_VERSION,
    revision: typeof r.revision === 'number' ? r.revision : 0,
    eventTypes: [...new Set(eventTypes)],
    mapping,
    branch,
    childDefaultStatus: (BITRIX24_CHILD_STATUSES as readonly unknown[]).includes(status)
      ? (status as Bitrix24ChildStatus)
      : 'TRIAL',
  };
}

/** Структурные ошибки входных настроек (формат кодов, размеры). Принадлежность филиалов организации проверяется в сервисе. */
export function structuralIssues(s: Pick<Bitrix24Settings, 'mapping' | 'branch'>): string[] {
  const issues: string[] = [];
  for (const key of BITRIX24_MAPPING_KEYS) {
    const v = s.mapping[key];
    if (v !== null && v !== undefined && !BITRIX24_FIELD_CODE.test(v))
      issues.push(`Поле «${key}»: недопустимый код поля Битрикс24`);
  }
  if (s.branch.field !== null && !BITRIX24_FIELD_CODE.test(s.branch.field))
    issues.push('Филиал: недопустимый код поля Битрикс24');
  const entries = Object.entries(s.branch.map);
  if (entries.length > MAX_BRANCH_MAP)
    issues.push('Слишком много значений в соответствии филиалов');
  for (const [k, v] of entries) {
    if (k.trim() === '' || k.length > MAX_MAP_KEY)
      issues.push('Филиал: пустое или слишком длинное значение поля');
    if (!UUID_RE.test(v)) issues.push('Филиал: идентификатор филиала должен быть UUID');
  }
  return issues;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Замечания к полноте соответствия: пока они есть, события не создают карточки. */
export function completenessIssues(s: Bitrix24Settings): string[] {
  const issues: string[] = [];
  const m = s.mapping;
  if (!m.childFullName && !(m.childLastName && m.childFirstName))
    issues.push('Не задано поле ФИО ребёнка (или фамилия и имя отдельно)');
  if (!m.childBirthDate) issues.push('Не задано поле даты рождения ребёнка');
  if (!m.parentFullName && !(m.parentLastName && m.parentFirstName))
    issues.push('Не задано поле ФИО родителя (или фамилия и имя отдельно)');
  if (!m.parentPhone) issues.push('Не задано поле телефона родителя');
  if (!s.branch.defaultBranchId && (!s.branch.field || Object.keys(s.branch.map).length === 0))
    issues.push(
      'Не определён филиал: задайте поле и соответствие значений либо филиал по умолчанию',
    );
  if (s.eventTypes.length === 0) issues.push('Не выбран ни один тип события');
  return issues;
}
