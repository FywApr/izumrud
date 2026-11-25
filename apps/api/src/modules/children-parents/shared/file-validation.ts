import { ALLOWED_UPLOAD_MIME_TYPES, MAX_UPLOAD_BYTES } from '@izumrud/shared';
import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../../common/errors/app.exception.js';

export type AllowedMime = (typeof ALLOWED_UPLOAD_MIME_TYPES)[number];

/** Тип файла определяется по сигнатуре содержимого, а не по заявленному Content-Type. */
export function detectMime(buffer: Buffer): AllowedMime | null {
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('latin1') === '%PDF-')
    return 'application/pdf';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)
    return 'image/jpeg';
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('latin1') === 'RIFF' &&
    buffer.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/** Имя файла без путей и управляющих символов (для Content-Disposition и отображения). */
export function sanitizeFileName(name: string | undefined, fallback: string): string {
  const base = (name ?? '').split(/[\\/]/).pop() ?? '';
  const forbidden = new Set(['"', '<', '>', '|', ':', '*', '?']);
  const cleaned = Array.from(base)
    .filter((char) => {
      const code = char.charCodeAt(0);
      return code > 0x1f && code !== 0x7f && !forbidden.has(char);
    })
    .join('')
    .trim()
    .slice(0, 200);
  return cleaned.length > 0 ? cleaned : fallback;
}

export interface UploadedFileLike {
  buffer: Buffer;
  size: number;
  originalname?: string;
}

export function assertUpload(
  file: UploadedFileLike | undefined,
  allowed: readonly AllowedMime[] = ALLOWED_UPLOAD_MIME_TYPES,
): AllowedMime {
  if (!file || file.size === 0) throw AppException.badRequest('Файл не передан или пуст');
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new AppException(
      'PAYLOAD_TOO_LARGE',
      `Файл превышает допустимый размер ${MAX_UPLOAD_BYTES / 1024 / 1024} МБ`,
      HttpStatus.PAYLOAD_TOO_LARGE,
    );
  }
  const mime = detectMime(file.buffer);
  if (!mime || !allowed.includes(mime)) {
    throw new AppException(
      'UNSUPPORTED_MEDIA_TYPE',
      `Допустимые форматы: ${allowed.map((m) => m.split('/')[1]?.toUpperCase()).join(', ')}`,
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    );
  }
  return mime;
}
