import type { RequestUser } from '../common/http/request-context.js';
import type { AccessContext } from '../modules/access-control/access-context.js';

declare global {
  namespace Express {
    interface Request {
      /** Аутентифицированный пользователь (JwtAuthGuard). */
      user?: RequestUser;
      /** Контекст доступа, загруженный один раз на запрос (AccessControlService). */
      accessContext?: AccessContext;
    }
  }
}

export {};
