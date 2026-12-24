import { lookup as dnsLookup } from 'node:dns';
import { request } from 'node:https';
import { isIP } from 'node:net';

/** Максимальный размер ответа Битрикс24, читаемый в память. */
export const BITRIX24_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

/** Адрес не должен быть внутренним: loopback, частные сети, link-local, CGNAT, multicast, зарезервированные. */
export function isForbiddenAddress(address: string): boolean {
  const v = isIP(address);
  if (v === 4) return forbiddenV4(address.split('.').map(Number));
  if (v === 6) return forbiddenV6(address);
  return true;
}

function forbiddenV4(p: number[]): boolean {
  const [a = 0, b = 0, c = 0] = p;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function expandV6(address: string): number[] | null {
  let text = address.split('%')[0]!.toLowerCase();
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (tail) {
    const o = tail[1]!.split('.').map(Number);
    text =
      text.slice(0, -tail[1]!.length) +
      `${((o[0]! << 8) | o[1]!).toString(16)}:${((o[2]! << 8) | o[3]!).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves[1] !== undefined && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const groups = [...head, ...Array<string>(fill).fill('0'), ...rest].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff)
    ? groups
    : null;
}

function forbiddenV6(address: string): boolean {
  const g = expandV6(address);
  if (!g) return true;
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = g;
  // ::, ::1 и вся зона ::/96 (совместимые IPv4)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0) return true;
  // ::ffff:a.b.c.d — IPv4-mapped: проверяется как IPv4
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff)
    return forbiddenV4([g6 >> 8, g6 & 255, g7 >> 8, g7 & 255]);
  return (
    (g0 & 0xfe00) === 0xfc00 || // fc00::/7 unique local
    (g0 & 0xffc0) === 0xfe80 || // fe80::/10 link-local
    (g0 & 0xffc0) === 0xfec0 || // fec0::/10 site-local
    (g0 & 0xff00) === 0xff00 || // ff00::/8 multicast
    (g0 === 0x0064 && g1 === 0xff9b) || // 64:ff9b::/96 NAT64
    g0 === 0x2002 || // 6to4
    (g0 === 0x2001 && g1 === 0x0db8) || // документация
    (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) // discard-only
  );
}

type LookupCb = (
  err: NodeJS.ErrnoException | null,
  address: string | { address: string; family: number }[],
  family?: number,
) => void;

/**
 * `lookup` для сокета: разрешает имя и отклоняет подключение, если ХОТЯ БЫ один адрес внутренний.
 * Проверка выполняется на тех же адресах, к которым подключается сокет (нет окна подмены DNS).
 */
export function guardedLookup(
  hostname: string,
  options: { all?: boolean; family?: number | 'IPv4' | 'IPv6'; hints?: number },
  callback: LookupCb,
): void {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, []);
    if (addresses.length === 0 || addresses.some((a) => isForbiddenAddress(a.address))) {
      const e: NodeJS.ErrnoException = new Error('Адрес портала разрешается во внутреннюю сеть');
      e.code = 'EBITRIX24_FORBIDDEN_ADDRESS';
      return callback(e, []);
    }
    if (options.all) return callback(null, addresses);
    const first = addresses[0]!;
    return callback(null, first.address, first.family);
  });
}

/**
 * HTTP-клиент по умолчанию для REST Битрикс24: без редиректов, DNS-проверка на подключении,
 * ограничение размера ответа и таймаут. Возвращает стандартный `Response`.
 */
export function guardedFetch(
  url: string,
  init: RequestInit,
  maxBytes = BITRIX24_MAX_RESPONSE_BYTES,
): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    const target = new URL(url);
    if (target.protocol !== 'https:') return reject(new Error('Разрешён только https'));
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => (headers[key] = value));
    const req = request(
      target,
      { method: init.method ?? 'GET', headers, lookup: guardedLookup as never },
      (res) => {
        const declared = Number(res.headers['content-length'] ?? 0);
        if (declared > maxBytes) {
          res.destroy();
          return reject(new Error('Ответ Битрикс24 слишком большой'));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            res.destroy();
            req.destroy();
            return reject(new Error('Ответ Битрикс24 слишком большой'));
          }
          chunks.push(chunk);
        });
        res.on('end', () =>
          resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 502 })),
        );
        res.on('error', reject);
      },
    );
    init.signal?.addEventListener('abort', () => req.destroy(new Error('Таймаут запроса')), {
      once: true,
    });
    req.on('error', reject);
    if (typeof init.body === 'string') req.write(init.body);
    req.end();
  });
}
