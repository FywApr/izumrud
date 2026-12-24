import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { PermissionCode } from '@izumrud/shared';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator.js';
import { AppException } from '../../common/errors/app.exception.js';
import { AccessControlService } from './access-control.service.js';
import {
  REQUIRED_ANY_PERMISSIONS_KEY,
  REQUIRED_PERMISSIONS_KEY,
} from './require-permissions.decorator.js';

/** Глобальный guard: проверяет @RequirePermissions после аутентификации (JwtAuthGuard). */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: AccessControlService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;

    const required = this.reflector.getAllAndOverride<PermissionCode[] | undefined>(
      REQUIRED_PERMISSIONS_KEY,
      targets,
    );
    const requiredAny = this.reflector.getAllAndOverride<PermissionCode[] | undefined>(
      REQUIRED_ANY_PERMISSIONS_KEY,
      targets,
    );
    if ((!required || required.length === 0) && (!requiredAny || requiredAny.length === 0))
      return true;

    const request = context.switchToHttp().getRequest<Request>();
    const accessContext = await this.access.getContext(request);
    if (!(required ?? []).every((permission) => accessContext.has(permission))) {
      throw AppException.forbidden();
    }
    if (requiredAny && requiredAny.length > 0 && !requiredAny.some((p) => accessContext.has(p))) {
      throw AppException.forbidden();
    }
    return true;
  }
}
