import type {
  CurrentUser,
  FranchiseProfileView,
  LaunchPathView,
  LaunchStageCode,
  LaunchStageDetailView,
  LaunchStageView,
} from '@izumrud/shared';
import { LAUNCH_STAGE_CODES, LAUNCH_STAGE_LABELS } from '@izumrud/shared';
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

export const stage = (
  code: LaunchStageCode,
  over: Partial<LaunchStageView> = {},
): LaunchStageView => ({
  id: `st-${code}`,
  code,
  name: LAUNCH_STAGE_LABELS[code],
  position: LAUNCH_STAGE_CODES.indexOf(code) + 1,
  mandatory: true,
  status: 'NOT_STARTED',
  responsibleUserId: null,
  responsibleName: null,
  plannedDate: null,
  startedAt: null,
  reviewRequestedAt: null,
  agreedAt: null,
  completedAt: null,
  tasksCount: 0,
  filesCount: 0,
  actions: [],
  blockedBy: [],
  ...over,
});

export const pathView = (over: Partial<LaunchPathView> = {}): LaunchPathView => ({
  organizationId: 'org-1',
  organizationName: 'Изумруд Тест',
  started: true,
  launched: false,
  launchedAt: null,
  stages: LAUNCH_STAGE_CODES.map((c) => stage(c)),
  ...over,
});

export const stageDetail = (
  code: LaunchStageCode,
  over: Partial<LaunchStageDetailView> = {},
): LaunchStageDetailView => ({
  ...stage(code),
  tasks: [],
  files: [],
  events: [],
  ...over,
});

export const profile = (): FranchiseProfileView => ({
  organizationId: 'org-1',
  organizationName: 'Изумруд Тест',
  status: 'ACTIVE',
  legalForm: 'TOO',
  legalName: 'ТОО Тестовая Гимнастика',
  bin: '123456789012',
  city: 'Астана',
  address: null,
  phone: null,
  workingHours: null,
  contractNumber: null,
  contractDate: null,
  territory: null,
  exclusiveZone: false,
  responsibleAdminUserId: null,
  responsibleAdminName: null,
  bank: null,
  licenses: [],
  head: null,
  contacts: [],
  logoFileId: null,
  hasLogo: false,
  hallsCount: 1,
  branchesCount: 1,
  currentPackage: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
});
