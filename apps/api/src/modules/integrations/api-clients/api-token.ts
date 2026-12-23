import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Формат токена: `izk_<8 hex префикс>_<43 символа base64url>`. В БД — префикс и SHA-256 всего токена. */
export const TOKEN_PATTERN = /^izk_([0-9a-f]{8})_([A-Za-z0-9_-]{43})$/;

export function generateApiToken(): { token: string; prefix: string; hash: string } {
  const prefix = randomBytes(4).toString('hex');
  const token = `izk_${prefix}_${randomBytes(32).toString('base64url')}`;
  return { token, prefix, hash: hashApiToken(token) };
}

export function hashApiToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function parseApiToken(raw: string | undefined): { token: string; prefix: string } | null {
  if (!raw) return null;
  const m = TOKEN_PATTERN.exec(raw.trim());
  return m ? { token: raw.trim(), prefix: m[1] as string } : null;
}

export function hashesEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && ba.length > 0 && timingSafeEqual(ba, bb);
}

/** Курсор `(время изменения, тип, id)` — непрозрачная строка base64url. */
export interface ChangeCursor {
  at: string;
  type: string;
  id: string;
}
export function encodeCursor(c: ChangeCursor): string {
  return Buffer.from(JSON.stringify(c)).toString('base64url');
}
export function decodeCursor(raw: string): ChangeCursor | null {
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<ChangeCursor>;
    if (
      typeof v.at === 'string' &&
      !Number.isNaN(Date.parse(v.at)) &&
      typeof v.type === 'string' &&
      typeof v.id === 'string' &&
      /^[0-9a-f-]{36}$/.test(v.id)
    )
      return { at: v.at, type: v.type, id: v.id };
  } catch {
    // невалидный курсор
  }
  return null;
}
