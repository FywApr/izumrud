import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { ClientInfo } from '../../common/http/request-context.js';
import { AppConfig } from '../../config/app-config.service.js';
import { PrismaService } from '../../database/prisma.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Окно, в котором повтор только что ротированного токена считается гонкой вкладок, а не кражей. */
export const ROTATION_GRACE_MS = 10_000;

export interface IssuedSession {
  sessionId: string;
  familyId: string;
  userId: string;
  /** Значение для cookie: `<sessionId>.<secret>`. В БД хранится только SHA-256 секрета. */
  token: string;
  expiresAt: Date;
}

export type RotationFailure = 'invalid' | 'expired' | 'revoked' | 'reused' | 'race';

export class RefreshRejectedError extends Error {
  constructor(
    readonly reason: RotationFailure,
    readonly userId?: string,
    readonly familyId?: string,
  ) {
    super(`Refresh token rejected: ${reason}`);
  }
}

export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseRefreshToken(token: string): { sessionId: string; secret: string } | null {
  const [sessionId, secret, ...rest] = token.split('.');
  if (rest.length > 0 || !sessionId || !secret) return null;
  if (!UUID_PATTERN.test(sessionId) || !/^[A-Za-z0-9_-]{43}$/.test(secret)) return null;
  return { sessionId, secret };
}

function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Refresh-сессии с ротацией и обнаружением повторного использования.
 * Повтор уже ротированного токена (вне окна гонки) отзывает всё семейство сессий.
 */
@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  async create(userId: string, client: ClientInfo): Promise<IssuedSession> {
    const now = Date.now();
    const absoluteExpiresAt = new Date(now + this.config.get('SESSION_MAX_LIFETIME_DAYS') * DAY_MS);
    return this.issue(userId, randomUUID(), absoluteExpiresAt, client);
  }

  async rotate(token: string, client: ClientInfo): Promise<IssuedSession> {
    const parsed = parseRefreshToken(token);
    if (!parsed) throw new RefreshRejectedError('invalid');

    const session = await this.prisma.refreshSession.findUnique({
      where: { id: parsed.sessionId },
    });
    if (!session || !safeEqualHex(session.tokenHash, hashSecret(parsed.secret))) {
      throw new RefreshRejectedError('invalid');
    }
    const { userId, familyId } = session;
    const now = new Date();

    if (session.revokedAt) throw new RefreshRejectedError('revoked', userId, familyId);

    if (session.rotatedAt) {
      if (now.getTime() - session.rotatedAt.getTime() <= ROTATION_GRACE_MS) {
        // Параллельное обновление из другой вкладки: семейство не отзываем.
        throw new RefreshRejectedError('race', userId, familyId);
      }
      await this.revokeFamily(familyId, 'reuse_detected');
      this.logger.warn({ userId, familyId }, 'Обнаружено повторное использование refresh token');
      throw new RefreshRejectedError('reused', userId, familyId);
    }

    if (session.expiresAt <= now || session.absoluteExpiresAt <= now) {
      throw new RefreshRejectedError('expired', userId, familyId);
    }

    // Условное обновление защищает от одновременной ротации одного токена.
    const marked = await this.prisma.refreshSession.updateMany({
      where: { id: session.id, rotatedAt: null, revokedAt: null },
      data: { rotatedAt: now },
    });
    if (marked.count !== 1) throw new RefreshRejectedError('race', userId, familyId);

    return this.issue(userId, familyId, session.absoluteExpiresAt, client);
  }

  /** Отзыв семейства по предъявленному refresh token (logout). Возвращает userId при успехе. */
  async revokeByToken(
    token: string,
    reason: string,
  ): Promise<{ userId: string; familyId: string } | null> {
    const parsed = parseRefreshToken(token);
    if (!parsed) return null;
    const session = await this.prisma.refreshSession.findUnique({
      where: { id: parsed.sessionId },
    });
    if (!session || !safeEqualHex(session.tokenHash, hashSecret(parsed.secret))) return null;
    await this.revokeFamily(session.familyId, reason);
    return { userId: session.userId, familyId: session.familyId };
  }

  async revokeFamily(familyId: string, reason: string): Promise<number> {
    const result = await this.prisma.refreshSession.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    return result.count;
  }

  async revokeAllForUser(userId: string, reason: string): Promise<number> {
    const result = await this.prisma.refreshSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    return result.count;
  }

  /** Семейство активно, если в нём есть неотозванная и неистёкшая сессия. */
  async isFamilyActive(familyId: string, userId: string): Promise<boolean> {
    const now = new Date();
    const session = await this.prisma.refreshSession.findFirst({
      where: { familyId, userId, revokedAt: null, absoluteExpiresAt: { gt: now } },
      select: { id: true },
    });
    return session !== null;
  }

  private async issue(
    userId: string,
    familyId: string,
    absoluteExpiresAt: Date,
    client: ClientInfo,
  ): Promise<IssuedSession> {
    const sessionId = randomUUID();
    const secret = randomBytes(32).toString('base64url');
    const slidingExpiry = Date.now() + this.config.get('REFRESH_TOKEN_TTL_DAYS') * DAY_MS;
    const expiresAt = new Date(Math.min(slidingExpiry, absoluteExpiresAt.getTime()));

    await this.prisma.refreshSession.create({
      data: {
        id: sessionId,
        userId,
        familyId,
        tokenHash: hashSecret(secret),
        expiresAt,
        absoluteExpiresAt,
        userAgent: client.userAgent,
        ipAddress: client.ipAddress,
      },
    });

    return { sessionId, familyId, userId, token: `${sessionId}.${secret}`, expiresAt };
  }
}
