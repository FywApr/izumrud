import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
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
import { ChildCommentDto } from '../shared/swagger.dto.js';
import { ChildCommentsService } from './child-comments.service.js';
import { CommentDto } from './dto/comment.dto.js';

@ApiTags('children')
@ApiBearerAuth()
@Controller('children/:id/comments')
export class ChildCommentsController {
  constructor(
    private readonly comments: ChildCommentsService,
    private readonly access: AccessControlService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CHILDREN_READ)
  @ApiOperation({ summary: 'Комментарии к карточке ребёнка' })
  @ApiOkResponse({ type: ChildCommentDto, isArray: true })
  async list(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.comments.list(await this.access.getContext(req), user, id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CHILDREN_UPDATE)
  @ApiOperation({ summary: 'Добавить комментарий' })
  @ApiCreatedResponse({ type: ChildCommentDto, isArray: true })
  async create(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CommentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.comments.create(await this.access.getContext(req), user, id, dto.text, client);
  }

  @Patch(':commentId')
  @RequirePermissions(PERMISSIONS.CHILDREN_UPDATE)
  @ApiOperation({ summary: 'Изменить свой комментарий' })
  @ApiOkResponse({ type: ChildCommentDto, isArray: true })
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
    @Body() dto: CommentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.comments.update(
      await this.access.getContext(req),
      user,
      id,
      commentId,
      dto.text,
      client,
    );
  }
}
