import type { AuditFactsView, CurrentUser, ChecklistAnswerType } from '@izumrud/shared';
import { CHECKLIST_SIGNATURE_NOTICE } from '@izumrud/shared';
import type {
  RunAnswerView,
  RunDetail,
  RunItemView,
  RunListItem,
  TemplateDetail,
} from '@/shared/api/checklists-api';
import { testUser } from '@/test/render';

export type Perms = CurrentUser['permissions'];

export const auth = (permissions: Perms, networkPermissions?: Perms) => ({
  status: 'authenticated' as const,
  user: { ...testUser, permissions, ...(networkPermissions ? { networkPermissions } : {}) },
});

export const page = <T>(items: T[]) => ({
  items,
  meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1 },
});

export const facts = (over: Partial<AuditFactsView> = {}): AuditFactsView => ({
  itemsTotal: 3,
  requiredTotal: 2,
  answered: 1,
  requiredAnswered: 1,
  passed: 0,
  failed: 0,
  notApplicable: 0,
  findingsTotal: 0,
  findingsBySeverity: { MINOR: 0, MAJOR: 0, CRITICAL: 0 },
  openFindings: 0,
  openCriticalFindings: 0,
  rating: {
    value: null,
    status: 'NOT_DEFINED',
    reason: 'Формула аудит-рейтинга в ТЗ не определена; показаны только факты',
  },
  ...over,
});

export const answer = (over: Partial<RunAnswerView> = {}): RunAnswerView => ({
  valueBool: null,
  valueText: null,
  valueDate: null,
  valueOption: null,
  comment: null,
  verdict: null,
  answeredBy: { id: 'u-1', fullName: 'Исполнитель Тестов' },
  answeredAt: '2026-12-17T08:00:00.000Z',
  signature: null,
  ...over,
});

export const item = (
  id: string,
  answerType: ChecklistAnswerType,
  over: Partial<RunItemView> = {},
): RunItemView => ({
  id,
  title: `Пункт ${id}`,
  description: null,
  answerType,
  required: false,
  options: [],
  answer: null,
  ...over,
});

export const ID1 = '11111111-1111-4111-8111-111111111111';
export const ID2 = '22222222-2222-4222-8222-222222222222';
export const ID3 = '33333333-3333-4333-8333-333333333333';

export const run = (over: Partial<RunDetail> = {}): RunDetail => ({
  id: 'run-1',
  purpose: 'GENERAL',
  status: 'IN_PROGRESS',
  organizationId: 'org-1',
  branch: { id: 'br-1', name: 'Филиал Центральный' },
  executor: { id: testUser.id, fullName: 'Исполнитель Тестов' },
  performedOn: '2026-12-17',
  startedAt: '2026-12-17T07:00:00.000Z',
  completedAt: null,
  cancelledAt: null,
  cancelReason: null,
  template: {
    id: 'tpl-1',
    title: 'Открытие зала',
    version: 1,
    standard: null,
    standardVersion: null,
  },
  canEdit: true,
  canCancel: true,
  signatureNotice: CHECKLIST_SIGNATURE_NOTICE,
  sections: [
    {
      id: 'sec-1',
      title: 'Перед занятиями',
      items: [
        item(ID1, 'CHECKBOX', { title: 'Проверить мат', required: true }),
        item(ID2, 'SIGNATURE', { title: 'Подпись ответственного', required: true }),
        item(ID3, 'PHOTO', { title: 'Фото зала' }),
      ],
    },
  ],
  files: [],
  findings: [],
  events: [],
  facts: facts(),
  ...over,
});

export const runListItem = (over: Partial<RunListItem> = {}): RunListItem => ({
  id: 'run-1',
  purpose: 'GENERAL',
  status: 'IN_PROGRESS',
  organizationId: 'org-1',
  branch: { id: 'br-1', name: 'Филиал Центральный' },
  executor: { id: testUser.id, fullName: 'Исполнитель Тестов' },
  templateId: 'tpl-1',
  title: 'Открытие зала',
  version: 1,
  performedOn: '2026-12-17',
  startedAt: '2026-12-17T07:00:00.000Z',
  completedAt: null,
  findingsTotal: 0,
  openCriticalFindings: 0,
  ...over,
});

const version = (v: number, status: 'DRAFT' | 'PUBLISHED') => ({
  id: `ver-${v}`,
  version: v,
  status,
  title: 'Открытие зала',
  description: null,
  publishedAt: status === 'PUBLISHED' ? '2026-12-01T00:00:00.000Z' : null,
  sections: [
    {
      id: 'sec-a',
      position: 0,
      title: 'Раздел A',
      items: [
        {
          id: 'it-a1',
          position: 0,
          title: 'Первый пункт',
          description: null,
          answerType: 'CHECKBOX' as const,
          required: true,
          options: [],
          weight: '2.50',
        },
        {
          id: 'it-a2',
          position: 1,
          title: 'Второй пункт',
          description: null,
          answerType: 'SELECT' as const,
          required: false,
          options: ['Да', 'Нет'],
          weight: null,
        },
      ],
    },
  ],
});

export const template = (over: Partial<TemplateDetail> = {}): TemplateDetail => ({
  id: 'tpl-1',
  organizationId: null,
  purpose: 'GENERAL',
  standard: null,
  archived: false,
  canManage: true,
  versions: [
    { id: 'ver-1', version: 1, status: 'PUBLISHED', publishedAt: '2026-12-01T00:00:00.000Z' },
  ],
  published: version(1, 'PUBLISHED'),
  draft: null,
  ...over,
});

export const draftVersion = () => version(2, 'DRAFT');
