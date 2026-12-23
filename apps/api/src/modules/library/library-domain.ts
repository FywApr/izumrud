import { isIP } from 'node:net';
import {
  LIBRARY_ROLE_AUDIENCES,
  type LibraryAudience,
  type LibraryMaterialKind,
} from '@izumrud/shared';

/** Аудитории пользователя по его действующим назначениям доступа (Q-AC-02). */
export function audiencesOfAssignments(
  assignments: readonly { roleCode: string; organizationType: 'OWN' | 'FRANCHISE' | null }[],
): Set<LibraryAudience> {
  const result = new Set<LibraryAudience>();
  for (const a of assignments) {
    const audience = LIBRARY_ROLE_AUDIENCES[a.roleCode];
    if (audience) result.add(audience);
    if (a.organizationType === 'FRANCHISE') result.add('FRANCHISEES');
  }
  return result;
}

/**
 * Видимость материала по аудитории: пустой список — виден всем с library.read;
 * иначе — нужна хотя бы одна общая аудитория. Управляющие библиотекой видят всё.
 */
export function isVisibleToAudiences(
  materialAudiences: readonly LibraryAudience[],
  userAudiences: ReadonlySet<LibraryAudience>,
  canManage: boolean,
): boolean {
  if (canManage || materialAudiences.length === 0) return true;
  return materialAudiences.some((a) => userAudiences.has(a));
}

const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|.*\.localdomain)$/i;

/**
 * Внешняя ссылка (видео и пр.): только https, без логина/пароля, без IP-адресов и внутренних имён —
 * чтобы ссылка не вела в закрытый контур (защита от SSRF-подобных подстановок на клиенте). Возвращает причину отказа.
 */
export function validateExternalUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'Некорректная ссылка';
  }
  if (url.protocol !== 'https:') return 'Допустимы только ссылки https://';
  if (url.username || url.password) return 'Ссылка не должна содержать логин и пароль';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) !== 0) return 'Укажите доменное имя, а не IP-адрес';
  if (PRIVATE_HOST.test(host) || !host.includes('.')) return 'Недопустимый адрес ссылки';
  return null;
}

/**
 * MP4 (ISO-BMFF): разбор верхнеуровневых боксов в пределах буфера (size/type с проверкой границ).
 * Первым должен идти `ftyp`; среди боксов должен встретиться `moov` или `mdat`. Бокс, выходящий за буфер,
 * допустим только как последний (читаем лишь начало файла) — дальше разбор прекращается.
 */
export function isMp4(buffer: Buffer): boolean {
  let offset = 0;
  let index = 0;
  let hasMedia = false;
  while (offset + 8 <= buffer.length) {
    let size = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('latin1');
    let header = 8;
    if (size === 1) {
      if (offset + 16 > buffer.length) break;
      const big = buffer.readBigUInt64BE(offset + 8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) return false;
      size = Number(big);
      header = 16;
    } else if (size === 0) {
      size = buffer.length - offset; // бокс до конца файла
    }
    if (size < header) return false;
    if (index === 0 && type !== 'ftyp') return false;
    if (index === 0 && size < 16) return false;
    if (type === 'moov' || type === 'mdat') hasMedia = true;
    index += 1;
    if (hasMedia && index > 1) return true;
    offset += size;
  }
  return index > 0 && hasMedia;
}

/** Допустимое содержимое для вида материала: видео — MP4 или ссылка; прочие виды — PDF/изображения. */
export function mimeAllowedForKind(kind: LibraryMaterialKind, mime: string): boolean {
  if (mime === 'video/mp4') return kind === 'VIDEO' || kind === 'SCENARIO';
  return true;
}
