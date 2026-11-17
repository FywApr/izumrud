import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@izumrud/shared';
import type { Request } from 'express';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../../common/http/request-context.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { RequirePermissions } from '../../access-control/require-permissions.decorator.js';
import { AudiencePreviewResponseDto } from '../shared/swagger.dto.js';
import { CommunicationsService } from './communications.service.js';
import { AudiencePreviewDto } from './dto/audience.dto.js';

@ApiTags('communications')
@ApiBearerAuth()
@Controller('communications')
export class CommunicationsController {
  constructor(
    private readonly communications: CommunicationsService,
    private readonly access: AccessControlService,
  ) {}

  @Post('audience-preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.COMMUNICATIONS_MANAGE, PERMISSIONS.PARENTS_READ)
  @ApiOperation({
    summary: 'Выборка получателей рассылки с проверкой согласий (сообщения не отправляются)',
  })
  @ApiOkResponse({ type: AudiencePreviewResponseDto })
  async preview(
    @Req() req: Request,
    @Body() dto: AudiencePreviewDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.communications.previewAudience(
      await this.access.getContext(req),
      user,
      dto,
      client,
    );
  }
}
