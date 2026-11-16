import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'izumrud:isPublic';

/** Помечает endpoint как доступный без access token. По умолчанию все endpoints защищены. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
