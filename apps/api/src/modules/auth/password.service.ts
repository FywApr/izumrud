import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';

/**
 * Параметры Argon2id — не ниже рекомендаций OWASP Password Storage Cheat Sheet
 * (m = 19 MiB, t = 2, p = 1). Хэши со старыми параметрами пересчитываются при входе.
 */
export const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export const PASSWORD_MIN_LENGTH = 12;

@Injectable()
export class PasswordService {
  private dummyHash: Promise<string> | null = null;

  hash(password: string): Promise<string> {
    return argon2.hash(password, ARGON2_OPTIONS);
  }

  async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }

  needsRehash(hash: string): boolean {
    try {
      return argon2.needsRehash(hash, ARGON2_OPTIONS);
    } catch {
      return true;
    }
  }

  /**
   * Выравнивание времени ответа для несуществующего пользователя (защита от перебора email).
   */
  async verifyDummy(password: string): Promise<void> {
    this.dummyHash ??= argon2.hash('izumrud-timing-equalizer', ARGON2_OPTIONS);
    await this.verify(await this.dummyHash, password);
  }
}
