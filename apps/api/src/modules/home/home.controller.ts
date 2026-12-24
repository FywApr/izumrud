import { Controller, Get, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser, type RequestUser } from '../../common/http/request-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { HomeService } from './home.service.js';

/** Главная под роль (Д5): агрегаты по разрешениям текущего пользователя. */
@ApiTags('home')
@ApiBearerAuth()
@Controller('home')
export class HomeController {
  constructor(
    private readonly home: HomeService,
    private readonly access: AccessControlService,
  ) {}

  @Get('summary')
  @ApiOperation({
    summary:
      'Виджеты главной по разрешениям: МОП (мои пробные, «Не записаны», мои неоплаченные), администратор (должники, продления), руководитель (разделы аналитики), отдел учёта (счётчики). Только агрегаты и короткие списки, область — по назначениям доступа',
  })
  async summary(@Req() req: Request, @CurrentUser() user: RequestUser) {
    return this.home.summary(await this.access.getContext(req), user);
  }
}
