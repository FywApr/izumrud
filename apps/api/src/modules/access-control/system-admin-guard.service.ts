import { Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { activeAssignmentWhere } from './access-control.service.js';

export const SYSTEM_ADMIN_ROLE_CODE = 'system_admin';

/** Сериализует операции, которые могут убрать доступ у последнего администратора системы. */
@Injectable()
export class SystemAdminGuardService {
  async lock(tx: Prisma.TransactionClient): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('izumrud:system_admin_guard'))`;
  }

  /** Действующее назначение system_admin в области «Сеть» у активного пользователя. */
  isActiveSystemAdminAssignment(
    assignment: {
      roleCode: string;
      scopeType: string;
      validFrom: Date;
      validTo: Date | null;
    },
    userStatus: string,
    now: Date,
  ): boolean {
    return (
      assignment.roleCode === SYSTEM_ADMIN_ROLE_CODE &&
      assignment.scopeType === 'NETWORK' &&
      userStatus === 'ACTIVE' &&
      assignment.validFrom <= now &&
      (assignment.validTo === null || assignment.validTo > now)
    );
  }

  /**
   * Бросает 409, если после исключения указанного пользователя/назначения в системе не останется
   * ни одного действующего администратора. Вызывать после `lock()` в той же транзакции.
   */
  async assertAnotherRemains(
    tx: Prisma.TransactionClient,
    exclude: { userId?: string; assignmentId?: string },
    now = new Date(),
  ): Promise<void> {
    const remaining = await tx.accessAssignment.count({
      where: {
        ...activeAssignmentWhere(now),
        scopeType: 'NETWORK',
        role: { code: SYSTEM_ADMIN_ROLE_CODE },
        user: { status: 'ACTIVE', ...(exclude.userId ? { id: { not: exclude.userId } } : {}) },
        ...(exclude.assignmentId ? { id: { not: exclude.assignmentId } } : {}),
      },
    });
    if (remaining === 0) {
      throw AppException.conflict(
        'Нельзя убрать доступ у последнего администратора системы. Сначала назначьте другого.',
      );
    }
  }
}
