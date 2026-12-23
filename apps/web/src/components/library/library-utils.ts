import {
  LIBRARY_FILE_MIME_TYPES,
  LIBRARY_LIMITS,
  MAX_UPLOAD_BYTES,
  type LibraryMaterialView,
} from '@izumrud/shared';

export const libraryKeys = {
  all: ['library'] as const,
  materials: ['library', 'materials'] as const,
  material: (id: string) => ['library', 'material', id] as const,
  categories: ['library', 'categories'] as const,
};

/** Материал сети редактирует только область «Сеть»; материал организации — по обычному праву. */
export function canEditMaterial(
  m: Pick<LibraryMaterialView, 'scope'>,
  can: boolean,
  canNetwork: boolean,
): boolean {
  return m.scope === 'NETWORK' ? canNetwork : can;
}

const FILE_TYPES: readonly string[] = LIBRARY_FILE_MIME_TYPES;

export type FileCheck = 'ok' | 'type' | 'size';

/** Предварительная проверка файла в браузере; окончательно тип по содержимому проверяет сервер. */
export function checkLibraryFile(file: { type: string; size: number }): FileCheck {
  if (!FILE_TYPES.includes(file.type)) return 'type';
  if (file.size > MAX_UPLOAD_BYTES) return 'size';
  return 'ok';
}

/** https-ссылка без логина/пароля и без IP-адреса в имени хоста (как требует сервер). */
export function isHttpsLink(value: string): boolean {
  if (value.length > LIBRARY_LIMITS.externalUrlMax) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  const host = url.hostname;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) return false;
  return host.includes('.');
}

export function hostOf(value: string): string {
  try {
    return new URL(value).hostname;
  } catch {
    return value;
  }
}

export type ViewKind = 'pdf' | 'image' | 'video' | 'none';

export function viewKind(contentType: string): ViewKind {
  if (contentType === 'application/pdf') return 'pdf';
  if (contentType.startsWith('image/')) return 'image';
  if (contentType === 'video/mp4') return 'video';
  return 'none';
}

const EXTENSIONS: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
};

/** Имя файла для скачивания: если у названия нет расширения, оно берётся из типа ответа сервера. */
export function withExtension(name: string, mime: string): string {
  const ext = EXTENSIONS[mime];
  if (!ext || /\.[a-z0-9]{2,5}$/i.test(name)) return name;
  return `${name}${ext}`;
}
