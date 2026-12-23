/**
 * Единая библиотека материалов (ТЗ 2.5.6, 2.5.12; этап 7, пакет K; ADR-071).
 * Сетевой ресурс (`organizationId = null`) виден франчайзи при наличии `library.read` (ADR-063);
 * материал организации виден только её области. Файлы — приватное хранилище, отдача только через API.
 */

export const LIBRARY_MATERIAL_KINDS = [
  'BRANDBOOK',
  'SERVICE_STANDARD',
  'REGULATION',
  'INSTRUCTION',
  'TEMPLATE',
  'MARKETING',
  'METHODICAL',
  'SCENARIO',
  'VIDEO',
  'PRESENTATION',
  'PDF',
] as const;
export type LibraryMaterialKind = (typeof LIBRARY_MATERIAL_KINDS)[number];

export const LIBRARY_MATERIAL_KIND_LABELS: Record<LibraryMaterialKind, string> = {
  BRANDBOOK: 'Брендбук',
  SERVICE_STANDARD: 'Стандарты сервиса',
  REGULATION: 'Регламент',
  INSTRUCTION: 'Инструкция',
  TEMPLATE: 'Шаблон',
  MARKETING: 'Маркетинговый материал',
  METHODICAL: 'Методический материал',
  SCENARIO: 'Сценарий',
  VIDEO: 'Видео',
  PRESENTATION: 'Презентация',
  PDF: 'PDF-документ',
};

/** Разделы по аудитории (ТЗ 2.5.6: тренеры, администраторы, продажи, руководители, франчайзи). */
export const LIBRARY_AUDIENCES = ['COACHES', 'ADMINS', 'SALES', 'MANAGERS', 'FRANCHISEES'] as const;
export type LibraryAudience = (typeof LIBRARY_AUDIENCES)[number];

export const LIBRARY_AUDIENCE_LABELS: Record<LibraryAudience, string> = {
  COACHES: 'Тренеры',
  ADMINS: 'Администраторы',
  SALES: 'Отдел продаж',
  MANAGERS: 'Руководители',
  FRANCHISEES: 'Франчайзи',
};

/**
 * Соответствие системных ролей аудиториям (предложено разработкой, Q-AC-02): `coach` → COACHES,
 * `administrator` → ADMINS, `sales_manager`/`renewal_manager` → SALES, `branch_manager`/`network_manager` → MANAGERS.
 * FRANCHISEES — любой пользователь с действующим доступом в организации-франчайзи.
 */
export const LIBRARY_ROLE_AUDIENCES: Record<string, LibraryAudience> = {
  coach: 'COACHES',
  administrator: 'ADMINS',
  sales_manager: 'SALES',
  renewal_manager: 'SALES',
  branch_manager: 'MANAGERS',
  network_manager: 'MANAGERS',
};

export const LIBRARY_LIMITS = {
  /** Файл версии — общий лимит загрузок (MAX_UPLOAD_BYTES); более крупное видео — внешней ссылкой. */
  titleMax: 255,
  descriptionMax: 2000,
  externalUrlMax: 1000,
  versionsPerMaterial: 200,
} as const;

/** Допустимые типы файлов библиотеки (определяются по содержимому). */
export const LIBRARY_FILE_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
] as const;

export interface LibraryCategoryView {
  id: string;
  organizationId: string | null;
  title: string;
  sortOrder: number;
  archived: boolean;
  materialsCount: number;
}

export interface LibraryVersionView {
  id: string;
  version: number;
  /** FILE — файл в приватном хранилище; LINK — внешняя https-ссылка (видео и пр.). */
  contentType: 'FILE' | 'LINK';
  externalUrl: string | null;
  file: { originalName: string; contentType: string; sizeBytes: number } | null;
  changeNote: string | null;
  publishedAt: string;
}

export interface LibraryMaterialView {
  id: string;
  organizationId: string | null;
  scope: 'NETWORK' | 'ORGANIZATION';
  category: { id: string; title: string } | null;
  kind: LibraryMaterialKind;
  title: string;
  description: string | null;
  audiences: LibraryAudience[];
  archived: boolean;
  createdAt: string;
  /** Дата обновления — публикации последней версии. */
  updatedAt: string;
  currentVersion: LibraryVersionView | null;
  versionsCount: number;
}

export interface LibraryMaterialDetailView extends LibraryMaterialView {
  versions: LibraryVersionView[];
}
