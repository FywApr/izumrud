/** Путь запуска франчайзи и исполнение пакета «положено / передано / получено» (ТЗ 2.5.17; этап 7, пакет I; ADR-069). */

export const LAUNCH_STAGE_CODES = [
  'CONTRACT_PACKAGE',
  'DOCUMENTS',
  'PREMISES',
  'TRAINING',
  'PACKAGE_SUPPLY',
  'READINESS_CHECK',
  'LAUNCH',
] as const;
export type LaunchStageCode = (typeof LAUNCH_STAGE_CODES)[number];
export const LAUNCH_STAGE_LABELS: Record<LaunchStageCode, string> = {
  CONTRACT_PACKAGE: 'Договор и пакет',
  DOCUMENTS: 'Документы',
  PREMISES: 'Подготовка помещения',
  TRAINING: 'Обучение',
  PACKAGE_SUPPLY: 'Обеспечение по пакету',
  READINESS_CHECK: 'Проверка готовности',
  LAUNCH: 'Запуск',
};

export const LAUNCH_STAGE_STATUSES = [
  'NOT_STARTED',
  'IN_PROGRESS',
  'IN_REVIEW',
  'AGREED',
  'COMPLETED',
] as const;
export type LaunchStageStatus = (typeof LAUNCH_STAGE_STATUSES)[number];
export const LAUNCH_STAGE_STATUS_LABELS: Record<LaunchStageStatus, string> = {
  NOT_STARTED: 'Не начат',
  IN_PROGRESS: 'В работе',
  IN_REVIEW: 'На проверке',
  AGREED: 'Согласован',
  COMPLETED: 'Завершён',
};

export const LAUNCH_STAGE_ACTIONS = [
  'start',
  'submit_review',
  'agree',
  'complete',
  'return',
] as const;
export type LaunchStageAction = (typeof LAUNCH_STAGE_ACTIONS)[number];

export interface LaunchStageTaskView {
  id: string;
  number: string;
  title: string;
  status: string;
  dueAt: string | null;
  assigneeName: string | null;
}

export interface LaunchStageFileView {
  id: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface LaunchStageEventView {
  id: string;
  kind: string;
  fromStatus: LaunchStageStatus | null;
  toStatus: LaunchStageStatus | null;
  comment: string | null;
  actorName: string | null;
  createdAt: string;
}

export interface LaunchStageView {
  id: string;
  code: LaunchStageCode;
  name: string;
  position: number;
  mandatory: boolean;
  status: LaunchStageStatus;
  responsibleUserId: string | null;
  responsibleName: string | null;
  plannedDate: string | null;
  startedAt: string | null;
  reviewRequestedAt: string | null;
  agreedAt: string | null;
  completedAt: string | null;
  tasksCount: number;
  filesCount: number;
  /** Действия, доступные текущему пользователю в текущем статусе (сервер проверяет повторно). */
  actions: LaunchStageAction[];
  /** Для этапа «Запуск»: обязательные этапы, которые ещё не завершены. */
  blockedBy: LaunchStageCode[];
}

export interface LaunchPathView {
  organizationId: string;
  organizationName: string;
  started: boolean;
  /** «Запуск» завершён. */
  launched: boolean;
  launchedAt: string | null;
  stages: LaunchStageView[];
}

export interface LaunchStageDetailView extends LaunchStageView {
  tasks: LaunchStageTaskView[];
  files: LaunchStageFileView[];
  events: LaunchStageEventView[];
}

export const FULFILLMENT_ITEM_KINDS = [
  'MATERIAL',
  'EQUIPMENT',
  'SERVICE',
  'DIGITAL_ACCESS',
] as const;
export type FulfillmentItemKind = (typeof FULFILLMENT_ITEM_KINDS)[number];
export const FULFILLMENT_ITEM_KIND_LABELS: Record<FulfillmentItemKind, string> = {
  MATERIAL: 'Материалы',
  EQUIPMENT: 'Оборудование',
  SERVICE: 'Услуги',
  DIGITAL_ACCESS: 'Цифровой доступ',
};

/** Позиция пакета (часть версии). Количество — строка NUMERIC(12,3). */
export interface PackageItemView {
  id: string;
  position: number;
  kind: FulfillmentItemKind;
  name: string;
  unit: string;
  quantity: string;
  dueOffsetDays: number | null;
  responsible: string | null;
}

export interface FulfillmentDeliveryView {
  id: string;
  itemId: string;
  itemName: string;
  itemKind: FulfillmentItemKind;
  unit: string;
  quantity: string;
  deliveredOn: string;
  senderName: string;
  recipientName: string;
  basis: string;
  confirmed: boolean;
  confirmedAt: string | null;
  confirmedByName: string | null;
  confirmationComment: string | null;
  voided: boolean;
  voidReason: string | null;
  createdAt: string;
  createdByName: string | null;
}

export interface FulfillmentChangeView {
  id: string;
  itemId: string;
  itemName: string;
  delta: string;
  reason: string;
  fileId: string | null;
  createdAt: string;
  createdByName: string | null;
}

/** Строка «положено / передано / получено / остаток» по позиции. Все количества — строки. */
export interface FulfillmentItemRow extends PackageItemView {
  /** Срок: дата начала назначения + dueOffsetDays; null — срок не задан. */
  dueDate: string | null;
  entitled: string;
  delivered: string;
  received: string;
  /** Остаток к получению = положено − получено. */
  remaining: string;
  /** Позиция версии пакета, которая больше не действует (по ней были передачи). */
  fromPreviousVersion: boolean;
}

export interface FulfillmentSummaryView {
  organizationId: string;
  organizationName: string;
  packageVersionId: string | null;
  items: FulfillmentItemRow[];
}

export interface TransferActView {
  id: string;
  number: string;
  organizationId: string;
  deliveryIds: string[];
  fileName: string;
  createdAt: string;
  generatedByName: string | null;
  /** Версия шаблона акта, по которой сформирован PDF (null — акты, созданные до появления шаблона). */
  templateVersion: number | null;
  /** Форма не утверждена заказчиком: в PDF стоит пометка «Примерная форма, не утверждена заказчиком». */
  isSampleForm: boolean;
}

/** Сетевые настройки обязательности этапов по умолчанию (ТЗ 2.5.17): применяются при старте пути запуска. */
export interface LaunchStageDefaultView {
  code: LaunchStageCode;
  label: string;
  mandatory: boolean;
  /** Строка настройки есть в БД (иначе действует значение по умолчанию «обязательный»). */
  explicit: boolean;
  updatedAt: string | null;
  updatedByName: string | null;
}

export interface LaunchSettingsView {
  stages: LaunchStageDefaultView[];
}

export interface LaunchSettingsUpdateRequest {
  /** Можно передать подмножество этапов; LAUNCH всегда обязательный. */
  stages: Array<{ code: LaunchStageCode; mandatory: boolean }>;
}

// ---------------------------------------------------------------------------
// Шаблон акта передачи (ТЗ 2.5.17; Q-FR-09, Q-FR-25): версионируемый, редактируется сетью
// ---------------------------------------------------------------------------

/** Пометка на актах, сформированных по неутверждённому шаблону. */
export const TRANSFER_ACT_SAMPLE_MARK = 'Примерная форма, не утверждена заказчиком';
export const TRANSFER_ACT_ITEMS_TABLE_MARKER = '[[таблица позиций]]';
export const TRANSFER_ACT_TRANSFERS_TABLE_MARKER = '[[таблица передач]]';

/** Подстановки шаблона акта; значения подставляет сервер, кода и выражений в шаблоне нет. */
export const TRANSFER_ACT_PLACEHOLDERS = {
  'org.name': 'Организация-франчайзи',
  'org.bin': 'БИН',
  'org.legalForm': 'Организационно-правовая форма',
  'org.city': 'Город',
  'org.address': 'Адрес',
  'org.head': 'Руководитель организации',
  'package.name': 'Пакет франшизы',
  'package.version': 'Версия пакета',
  'act.number': 'Номер акта',
  'act.date': 'Дата формирования акта',
  'act.deliveriesCount': 'Число передач в акте',
  'transfers.senders': 'Передали (по записям передач)',
  'transfers.recipients': 'Получатели (по записям передач)',
  'transfers.period': 'Период передач',
  'responsible.persons': 'Ответственные по позициям пакета',
  'responsible.admin': 'Ответственный администратор организации',
  'author.fullName': 'Сформировал акт',
} as const;
export type TransferActPlaceholder = keyof typeof TRANSFER_ACT_PLACEHOLDERS;

export interface TransferActTemplateVersionView {
  version: number;
  signatureLabel: string | null;
  comment: string | null;
  createdByName: string | null;
  createdAt: string;
}

export interface TransferActTemplateView {
  id: string;
  name: string;
  /** false — пример; акты помечаются «Примерная форма, не утверждена заказчиком». */
  isOfficial: boolean;
  currentVersion: number;
  content: string;
  signatureLabel: string | null;
  versions: TransferActTemplateVersionView[];
  placeholders: Array<{ key: TransferActPlaceholder; label: string }>;
  markers: Array<{ marker: string; label: string }>;
  sampleMark: string;
  updatedAt: string;
}
