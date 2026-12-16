import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import {
  AUTH_COOKIES,
  CSRF_HEADER,
  type AccessTokenResponse,
  type CurrentUser as CurrentUserView,
} from '@izumrud/shared';
import type { Request, Response } from 'express';
import { AllowPasswordChangeRequired } from '../../common/decorators/allow-password-change.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { AppException } from '../../common/errors/app.exception.js';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../common/http/request-context.js';
import { AppConfig } from '../../config/app-config.service.js';
import {
  assertAllowedOrigin,
  assertCsrf,
  clearSessionCookies,
  readRefreshCookie,
  setSessionCookies,
} from './auth-cookies.js';
import { AuthService, SessionRejectedException } from './auth.service.js';
import {
  AccessTokenResponseDto,
  ChangePasswordDto,
  CurrentUserDto,
  LoginDto,
} from './dto/auth.dto.js';

@ApiTags('auth')
@Controller('auth')
@UseGuards(ThrottlerGuard)
// Лимит `login` действует только на вход; остальные auth-endpoints ограничены лимитом `session`.
@SkipThrottle({ login: true })
@ApiTooManyRequestsResponse({ description: 'Превышен лимит запросов' })
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: AppConfig,
  ) {}

  private get cookieSettings() {
    return { secure: this.config.get('AUTH_COOKIE_SECURE') };
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @SkipThrottle({ login: false, session: true })
  @ApiOperation({
    summary: 'Вход по email и паролю',
    description: 'Возвращает access token; refresh token — в HttpOnly cookie.',
  })
  @ApiOkResponse({ type: AccessTokenResponseDto })
  @ApiUnauthorizedResponse({ description: 'Неверный email или пароль (INVALID_CREDENTIALS)' })
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Client() client: ClientInfo,
  ): Promise<AccessTokenResponse> {
    assertAllowedOrigin(request, this.config.allowedOrigins);
    const result = await this.auth.login(dto, client);
    setSessionCookies(response, result.refreshToken, result.refreshExpiresAt, this.cookieSettings);
    return result.response;
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(AUTH_COOKIES.REFRESH)
  @ApiHeader({
    name: CSRF_HEADER,
    required: true,
    description: `Значение cookie ${AUTH_COOKIES.CSRF}`,
  })
  @ApiOperation({ summary: 'Ротация refresh token и выдача нового access token' })
  @ApiOkResponse({ type: AccessTokenResponseDto })
  @ApiUnauthorizedResponse({ description: 'Сессия истекла или отозвана (SESSION_EXPIRED)' })
  @ApiForbiddenResponse({ description: 'CSRF-проверка не пройдена (CSRF_TOKEN_INVALID)' })
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Client() client: ClientInfo,
  ): Promise<AccessTokenResponse> {
    assertCsrf(request, this.config.allowedOrigins);
    const token = readRefreshCookie(request);
    if (!token) throw AppException.unauthorized('Сессия не найдена', 'SESSION_EXPIRED');
    try {
      const result = await this.auth.refresh(token, client);
      setSessionCookies(
        response,
        result.refreshToken,
        result.refreshExpiresAt,
        this.cookieSettings,
      );
      return result.response;
    } catch (error) {
      if (error instanceof SessionRejectedException && error.clearCookies) {
        clearSessionCookies(response, this.cookieSettings);
      }
      throw error;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiCookieAuth(AUTH_COOKIES.REFRESH)
  @ApiHeader({
    name: CSRF_HEADER,
    required: true,
    description: `Значение cookie ${AUTH_COOKIES.CSRF}`,
  })
  @ApiOperation({ summary: 'Выход: отзыв текущего семейства сессий и очистка cookie' })
  @ApiNoContentResponse()
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Client() client: ClientInfo,
  ): Promise<void> {
    assertCsrf(request, this.config.allowedOrigins);
    await this.auth.logout(readRefreshCookie(request), client);
    clearSessionCookies(response, this.cookieSettings);
  }

  @Post('logout-all')
  @AllowPasswordChangeRequired()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Выход на всех устройствах: отзыв всех сессий пользователя' })
  @ApiNoContentResponse()
  async logoutAll(
    @CurrentUser() user: RequestUser,
    @Res({ passthrough: true }) response: Response,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.auth.logoutAll(user.id, client);
    clearSessionCookies(response, this.cookieSettings);
  }

  @Post('change-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @AllowPasswordChangeRequired()
  // Подбор текущего пароля ограничен тем же лимитом, что и вход.
  @SkipThrottle({ login: false, session: true })
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Смена пароля: отзывает все остальные сессии, снимает признак временного пароля',
  })
  @ApiNoContentResponse()
  async changePassword(
    @Body() dto: ChangePasswordDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.auth.changePassword(user.id, user.sessionId, dto, client);
  }

  @Get('me')
  @AllowPasswordChangeRequired()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Профиль текущего пользователя, разрешения и назначения доступа' })
  @ApiOkResponse({ type: CurrentUserDto })
  @ApiUnauthorizedResponse()
  me(@CurrentUser() user: RequestUser): Promise<CurrentUserView> {
    return this.auth.me(user.id);
  }
}
