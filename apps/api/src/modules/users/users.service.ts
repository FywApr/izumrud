import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import type { User } from '../../generated/prisma/client.js';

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
