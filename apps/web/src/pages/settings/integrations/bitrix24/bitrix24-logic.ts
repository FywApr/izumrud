import {
  BITRIX24_CHILD_STATUSES,
  BITRIX24_EVENT_TYPES,
  BITRIX24_MAPPING_KEYS,
  type Bitrix24ConnectionView,
  type Bitrix24EventType,
} from '@izumrud/shared';
import { z } from 'zod';
import type {
  Bitrix24ConnectionUpdate,
  Bitrix24DryRunInput,
  Bitrix24SettingsInput,
} from '@/shared/api/bitrix24-api';

export const REST_URL_PATTERN = /^https:\/\/[^\s/]+\/rest\/\d+\/[A-Za-z0-9]+\/?$/;
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
export const FIELD_CODE_PATTERN = /^(contact\.)?[A-Za-z0-9_]+$/;

export interface Bitrix24FormMessages {
  restWebhookInvalid: string;
  applicationTokenInvalid: string;
  codeInvalid: string;
  valueRequired: string;
  valueDuplicate: string;
  targetRequired: string;
  fieldRequired: string;
}

export function bitrix24FormSchema(m: Bitrix24FormMessages) {
  const code = z
    .string()
    .trim()
    .max(100, m.codeInvalid)
    .refine((v) => v === '' || FIELD_CODE_PATTERN.test(v), m.codeInvalid);
  return z
    .object({
      restWebhookUrl: z
        .string()
        .trim()
        .max(300, m.restWebhookInvalid)
        .refine((v) => v === '' || REST_URL_PATTERN.test(v), m.restWebhookInvalid),
      applicationToken: z
        .string()
        .trim()
        .refine((v) => v === '' || TOKEN_PATTERN.test(v), m.applicationTokenInvalid),
      enabled: z.boolean(),
      eventTypes: z.array(z.enum(BITRIX24_EVENT_TYPES)),
      mapping: z.object(
        Object.fromEntries(BITRIX24_MAPPING_KEYS.map((k) => [k, code])) as Record<
          (typeof BITRIX24_MAPPING_KEYS)[number],
          typeof code
        >,
      ),
      branchField: code,
      branchRows: z.array(
        z.object({
          value: z.string().trim().min(1, m.valueRequired).max(200),
          branchId: z.string().min(1, m.targetRequired),
        }),
      ),
      defaultBranchId: z.string(),
      childDefaultStatus: z.enum(BITRIX24_CHILD_STATUSES),
    })
    .superRefine((v, ctx) => {
      const seen = new Set<string>();
      v.branchRows.forEach((row, index) => {
        const key = row.value.trim();
        if (key && seen.has(key))
          ctx.addIssue({
            code: 'custom',
            path: ['branchRows', index, 'value'],
            message: m.valueDuplicate,
          });
        seen.add(key);
      });
      if (v.branchRows.length > 0 && v.branchField === '')
        ctx.addIssue({ code: 'custom', path: ['branchField'], message: m.fieldRequired });
    });
}

export type Bitrix24FormValues = z.infer<ReturnType<typeof bitrix24FormSchema>>;

/** Начальные значения: секреты не подставляются (API их не возвращает). */
export function initialBitrix24Form(view: Bitrix24ConnectionView): Bitrix24FormValues {
  const s = view.settings;
  return {
    restWebhookUrl: '',
    applicationToken: '',
    enabled: view.status !== 'DISABLED',
    eventTypes: [...s.eventTypes],
    mapping: Object.fromEntries(
      BITRIX24_MAPPING_KEYS.map((k) => [k, s.mapping[k] ?? '']),
    ) as Bitrix24FormValues['mapping'],
    branchField: s.branch.field ?? '',
    branchRows: Object.entries(s.branch.map).map(([value, branchId]) => ({ value, branchId })),
    defaultBranchId: s.branch.defaultBranchId ?? '',
    childDefaultStatus: s.childDefaultStatus,
  };
}

/** Настройки из формы (в том числе несохранённые): пустое соответствие — null (очистить). */
export function buildBitrix24Settings(values: Bitrix24FormValues): Bitrix24SettingsInput {
  const mapping: Record<string, string | null> = {};
  for (const key of BITRIX24_MAPPING_KEYS) mapping[key] = values.mapping[key].trim() || null;
  const map: Record<string, string> = {};
  for (const row of values.branchRows) map[row.value.trim()] = row.branchId;
  return {
    eventTypes: BITRIX24_EVENT_TYPES.filter((t) => values.eventTypes.includes(t)),
    mapping,
    branch: {
      field: values.branchField.trim() || null,
      map,
      defaultBranchId: values.defaultBranchId || null,
    },
    childDefaultStatus: values.childDefaultStatus,
  };
}

/** Тело PUT: только изменения; секреты — только если введены; null — менять нечего. */
export function buildBitrix24Update(
  view: Bitrix24ConnectionView,
  values: Bitrix24FormValues,
): Bitrix24ConnectionUpdate | null {
  const initial = initialBitrix24Form(view);
  const body: Bitrix24ConnectionUpdate = { organizationId: view.organizationId };
  let changed = false;
  if (values.restWebhookUrl.trim()) {
    body.restWebhookUrl = values.restWebhookUrl.trim();
    changed = true;
  }
  if (values.applicationToken.trim()) {
    body.applicationToken = values.applicationToken.trim();
    changed = true;
  }
  if (values.enabled !== initial.enabled) {
    body.enabled = values.enabled;
    changed = true;
  }
  const settings = buildBitrix24Settings(values);
  if (JSON.stringify(settings) !== JSON.stringify(buildBitrix24Settings(initial))) {
    body.settings = settings;
    changed = true;
  }
  return changed ? body : null;
}

/** Нейтральный образец с вымышленными данными для проверки соответствия. */
export const DEFAULT_SAMPLE = JSON.stringify(
  {
    fields: {
      TITLE: 'Тестовая заявка',
      NAME: 'Анна',
      LAST_NAME: 'Тестова',
      PHONE: [{ VALUE: '+70000000000', VALUE_TYPE: 'WORK' }],
      UF_CRM_CHILD_NAME: 'Тест Тестов',
      UF_CRM_CHILD_BIRTHDATE: '2018-01-01',
      UF_CRM_BRANCH: 'Тестовый филиал',
    },
  },
  null,
  2,
);

export type SampleParse =
  { ok: true; sample: Bitrix24DryRunInput['sample'] } | { ok: false; error: 'json' | 'shape' };

export function parseSample(text: string): SampleParse {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'json' };
  }
  const isObject = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);
  if (!isObject(data) || !isObject(data.fields)) return { ok: false, error: 'shape' };
  const contact = data.contact;
  if (contact !== undefined && contact !== null && !isObject(contact))
    return { ok: false, error: 'shape' };
  return {
    ok: true,
    sample: { fields: data.fields, ...(contact !== undefined ? { contact } : {}) },
  };
}

export const EVENT_GROUPS: {
  entity: 'LEAD' | 'DEAL' | 'CONTACT';
  add: Bitrix24EventType;
  update: Bitrix24EventType;
}[] = [
  { entity: 'LEAD', add: 'ONCRMLEADADD', update: 'ONCRMLEADUPDATE' },
  { entity: 'DEAL', add: 'ONCRMDEALADD', update: 'ONCRMDEALUPDATE' },
  { entity: 'CONTACT', add: 'ONCRMCONTACTADD', update: 'ONCRMCONTACTUPDATE' },
];

/** Границы дня в зоне Asia/Almaty (UTC+5) для ISO-фильтров API. */
export const dayStart = (d: string) => (d ? `${d}T00:00:00+05:00` : undefined);
export const dayEnd = (d: string) => (d ? `${d}T23:59:59.999+05:00` : undefined);
