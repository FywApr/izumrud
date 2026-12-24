import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import { randomBytes } from 'node:crypto';
import type { RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AccessContext, type AccessGrant } from '../../access-control/access-context.js';

const ACTOR_EMAIL = 'integration-bitrix24@system.invalid';

/** Права технического пользователя интеграции — только создание/обновление карточек в одной организации. */
const GRANTED: PermissionCode[] = [
  PERMISSIONS.CHILDREN_READ,
  PERMISSIONS.CHILDREN_CREATE,
  PERMISSIONS.CHILDREN_UPDATE,
  PERMISSIONS.CHILDREN_IIN_READ,
  PERMISSIONS.PARENTS_READ,
  PERMISSIONS.PARENTS_CREATE,
];

/**
 * Технический пользователь интеграции Битрикс24 (`created_by` карточек и актор аудита, Б2). Учётная запись
 * всегда BLOCKED (войти нельзя), пароля нет. Контекст доступа ограничен организацией подключения и
 * перечнем разрешений выше: интеграция не получает доступа к чужим организациям и прочим данным.
 */
@Injectable()
export class IntegrationActorService {
  private cachedId: string | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async user(): Promise<RequestUser> {
    if (!this.cachedId) {
      const existing = await this.prisma.user.findUnique({
        where: { email: ACTOR_EMAIL },
        select: { id: true },
      });
      const row =
        existing ??
        (await this.prisma.user.upsert({
          where: { email: ACTOR_EMAIL },
          update: {},
          create: {
            email: ACTOR_EMAIL,
            fullName: 'Интеграция Битрикс24',
            status: 'BLOCKED',
            // Не является хэшем argon2 — проверка пароля никогда не пройдёт.
            passwordHash: `!disabled:${randomBytes(16).toString('hex')}`,
          },
          select: { id: true },
        }));
      this.cachedId = row.id;
    }
    return {
      id: this.cachedId,
      email: ACTOR_EMAIL,
      fullName: 'Интеграция Битрикс24',
      sessionId: 'bitrix24-integration',
    };
  }

  context(userId: string, organizationId: string): AccessContext {
    const grants: AccessGrant[] = GRANTED.map((permission) => ({
      permission,
      scope: { type: 'ORGANIZATION', organizationId },
    }));
    return new AccessContext(userId, grants);
  }
}
