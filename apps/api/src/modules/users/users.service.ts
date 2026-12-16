import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma, User } from '../../generated/prisma/client.js';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Безопасное представление пользователя (без passwordHash). */
export type SafeUser = Omit<User, 'passwordHash'>;

const SAFE_USER_SELECT = {
  id: true,
  email: true,
  fullName: true,
  status: true,
  lastLoginAt: true,
  passwordChangedAt: true,
  mustChangePassword: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /** Только для аутентификации: возвращает хэш пароля. Не использовать для ответов API. */
  findForAuthentication(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { email: normalizeEmail(email) } });
  }

  /** Только для смены пароля: возвращает хэш. */
  findPasswordHashById(id: string): Promise<{ id: string; passwordHash: string } | null> {
    return this.prisma.user.findUnique({ where: { id }, select: { id: true, passwordHash: true } });
  }

  /**
   * Смена пароля владельцем: пишет хэш, снимает признак временного пароля и отзывает все сессии,
   * кроме текущей, в одной транзакции (`onDone` — запись аудита в ней же).
   */
  async setPassword(
    userId: string,
    passwordHash: string,
    keepFamilyId: string,
    onDone: (tx: Prisma.TransactionClient, revokedSessions: number) => Promise<void>,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash, passwordChangedAt: now, mustChangePassword: false },
      });
      const revoked = await tx.refreshSession.updateMany({
        where: { userId, revokedAt: null, familyId: { not: keepFamilyId } },
        data: { revokedAt: now, revokedReason: 'password_changed' },
      });
      await onDone(tx, revoked.count);
    });
  }

  findById(id: string): Promise<SafeUser | null> {
    return this.prisma.user.findUnique({ where: { id }, select: SAFE_USER_SELECT });
  }

  async findActiveById(id: string): Promise<SafeUser | null> {
    const user = await this.findById(id);
    return user?.status === 'ACTIVE' ? user : null;
  }

  async recordLogin(id: string, rehashedPassword?: string): Promise<void> {
    await this.prisma.user.update({
      where: { id },
      data: {
        lastLoginAt: new Date(),
        ...(rehashedPassword ? { passwordHash: rehashedPassword } : {}),
      },
    });
  }
}
