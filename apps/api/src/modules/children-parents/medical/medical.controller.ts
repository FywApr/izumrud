import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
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
import { LiftSuspensionDto, SuspendDto } from './medical.dto.js';
import { MedicalService } from './medical.service.js';

@ApiTags('children')
@ApiBearerAuth()
@Controller('children/:id/medical')
export class MedicalController {
  constructor(
    private readonly medical: MedicalService,
    private readonly access: AccessControlService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CHILDREN_READ)
  @ApiOperation({
    summary:
      'Медицинский допуск (ТЗ 2.1.28): статус, срок, отстранения. Без файлов и диагнозов; не блокирует посещение',
  })
  async status(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.medical.status(await this.access.getContext(req), id);
  }

  @Post('suspensions')
  @RequirePermissions(PERMISSIONS.CHILDREN_READ, PERMISSIONS.MEDICAL_MANAGE)
  @ApiOperation({ summary: 'Временно отстранить (статус «Временно отстранён», без блокировок)' })
  async suspend(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SuspendDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.medical.suspend(await this.access.getContext(req), user, id, dto, client);
  }

  @Post('suspensions/:suspensionId/lift')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.CHILDREN_READ, PERMISSIONS.MEDICAL_MANAGE)
  @ApiOperation({ summary: 'Снять отстранение' })
  async lift(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('suspensionId', ParseUUIDPipe) suspensionId: string,
    @Body() dto: LiftSuspensionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.medical.lift(
      await this.access.getContext(req),
      user,
      id,
      suspensionId,
      dto,
      client,
    );
  }
}
