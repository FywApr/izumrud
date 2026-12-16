import { SetMetadata } from '@nestjs/common';

export const ALLOW_PASSWORD_CHANGE_REQUIRED_KEY = 'izumrud:allowPasswordChangeRequired';

/** Endpoint доступен, пока пароль временный (смена пароля, профиль, выход). */
export const AllowPasswordChangeRequired = () =>
  SetMetadata(ALLOW_PASSWORD_CHANGE_REQUIRED_KEY, true);
