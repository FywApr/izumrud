import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type { AccessTokenResponse, CurrentUser } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo } from '../../common/http/request-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { AuditService } from '../audit/audit.service.js';
import { UsersService } from '../users/users.service.js';
import type { ChangePasswordDto, LoginDto } from './dto/auth.dto.js';
import { PasswordService } from './password.service.js';
import { RefreshRejectedError, SessionService } from './session.service.js';
import { TokenService } from './token.service.js';

export interface AuthResult {
  response: AccessTokenResponse;
  refreshToken: string;
  refreshExpiresAt: Date;
}

const INVALID_CREDENTIALS_MESSAGE = 'Неверный email или пароль';

/**
 * Отказ в обновлении сессии. `clearCookies=false` для гонки параллельных вкладок: браузер
 * уже получил новый cookie от соседнего запроса, и стирать его нельзя.
 */
export class SessionRejectedException extends AppException {
  constructor(readonly clearCookies: boolean) {
    super('SESSION_EXPIRED', 'Сессия истекла, войдите снова', HttpStatus.UNAUTHORIZED);
  }
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly users: UsersService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly tokens: TokenService,
    private readonly access: AccessControlService,
    private readonly audit: AuditService,
  ) {}

  async login(dto: LoginDto, client: ClientInfo): Promise<AuthResult> {
    const user = await this.users.findForAuthentication(dto.email);
    if (!user) {
      await this.passwords.verifyDummy(dto.password);
      this.logger.warn(
        { requestId: client.requestId },
        'Неудачная попытка входа: неизвестная учётная запись',
      );
      throw this.invalidCredentials();
    }

    const passwordOk = await this.passwords.verify(user.passwordHash, dto.password);
    if (!passwordOk || user.status !== 'ACTIVE') {
      this.logger.warn(
        { userId: user.id, requestId: client.requestId, blocked: user.status !== 'ACTIVE' },
        'Неудачная попытка входа',
      );
      await this.audit.record({
        actorUserId: null,
        action: 'auth.login_failed',
        entityType: 'User',
        entityId: user.id,
        data: { reason: passwordOk ? 'user_blocked' : 'invalid_password' },
        client,
      });
      throw this.invalidCredentials();
    }

    const rehash = this.passwords.needsRehash(user.passwordHash)
      ? await this.passwords.hash(dto.password)
      : undefined;
    await this.users.recordLogin(user.id, rehash);

    const session = await this.sessions.create(user.id, client);
    await this.audit.record({
      actorUserId: user.id,
      action: 'auth.login',
      entityType: 'User',
      entityId: user.id,
      data: { sessionFamilyId: session.familyId },
      client,
    });

    return this.buildResult(user.id, session.familyId, session.token, session.expiresAt);
  }

  async refresh(refreshToken: string, client: ClientInfo): Promise<AuthResult> {
    try {
      const session = await this.sessions.rotate(refreshToken, client);
      const user = await this.users.findActiveById(session.userId);
      if (!user) {
        await this.sessions.revokeFamily(session.familyId, 'user_inactive');
        throw new RefreshRejectedError('revoked', session.userId, session.familyId);
      }
      return await this.buildResult(user.id, session.familyId, session.token, session.expiresAt);
    } catch (error) {
      if (error instanceof RefreshRejectedError) {
        if (error.reason === 'reused' && error.userId) {
          await this.audit.record({
            actorUserId: error.userId,
            action: 'auth.refresh_reuse_detected',
            entityType: 'RefreshSession',
            entityId: error.familyId ?? null,
            client,
          });
        }
        throw new SessionRejectedException(error.reason !== 'race');
      }
      throw error;
    }
  }

  async logout(refreshToken: string | null, client: ClientInfo): Promise<void> {
    if (!refreshToken) return;
    const revoked = await this.sessions.revokeByToken(refreshToken, 'logout');
    if (revoked) {
      await this.audit.record({
        actorUserId: revoked.userId,
        action: 'auth.logout',
        entityType: 'RefreshSession',
        entityId: revoked.familyId,
        client,
      });
    }
  }

  async logoutAll(userId: string, client: ClientInfo): Promise<void> {
    const count = await this.sessions.revokeAllForUser(userId, 'logout_all');
    await this.audit.record({
      actorUserId: userId,
      action: 'auth.logout_all',
      entityType: 'User',
      entityId: userId,
      data: { revokedSessions: count },
      client,
    });
  }

  /**
   * Смена пароля самим пользователем: проверка текущего, новый ≠ текущему, отзыв всех остальных
   * сессий (текущая семья `currentFamilyId` сохраняется), сброс признака временного пароля.
   */
  async changePassword(
    userId: string,
    currentFamilyId: string,
    dto: ChangePasswordDto,
    client: ClientInfo,
  ): Promise<void> {
    const user = await this.users.findPasswordHashById(userId);
    if (!user) throw AppException.unauthorized();
    if (!(await this.passwords.verify(user.passwordHash, dto.currentPassword))) {
      this.logger.warn({ userId, requestId: client.requestId }, 'Неверный текущий пароль');
      throw AppException.validation([
        { field: 'currentPassword', messages: ['Неверный текущий пароль'] },
      ]);
    }
    if (dto.newPassword === dto.currentPassword) {
      throw AppException.validation([
        { field: 'newPassword', messages: ['Новый пароль должен отличаться от текущего'] },
      ]);
    }
    const hash = await this.passwords.hash(dto.newPassword);
    await this.users.setPassword(userId, hash, currentFamilyId, async (tx, count) => {
      await this.audit.record(
        {
          actorUserId: userId,
          action: 'auth.password_changed',
          entityType: 'User',
          entityId: userId,
          data: { revokedOtherSessions: count },
          client,
        },
        tx,
      );
    });
  }

  async me(userId: string): Promise<CurrentUser> {
    const user = await this.users.findActiveById(userId);
    if (!user) throw AppException.unauthorized();
    const [context, assignments] = await Promise.all([
      this.access.loadContext(userId),
      this.access.listAssignments(userId),
    ]);
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      status: user.status,
      lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
      permissions: context.permissions,
      networkPermissions: context.networkPermissions,
      assignments,
      passwordChangeRequired: user.mustChangePassword,
    };
  }

  private async buildResult(
    userId: string,
    familyId: string,
    refreshToken: string,
    refreshExpiresAt: Date,
  ): Promise<AuthResult> {
    const accessToken = await this.tokens.signAccessToken({ sub: userId, sid: familyId });
    return {
      response: { accessToken, tokenType: 'Bearer', expiresIn: this.tokens.accessTtlSeconds },
      refreshToken,
      refreshExpiresAt,
    };
  }

  private invalidCredentials(): AppException {
    return new AppException(
      'INVALID_CREDENTIALS',
      INVALID_CREDENTIALS_MESSAGE,
      HttpStatus.UNAUTHORIZED,
    );
  }
}
