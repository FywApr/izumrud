import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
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
import { EnrollmentsService } from './enrollments.service.js';
import { ExpulsionsService } from './expulsions.service.js';
import { ServiceOperationsService } from './service-operations.service.js';
import {
  ChangeConditionsDto,
  CreateEnrollmentDto,
  EndServiceDto,
  ExpelDto,
  OptionsQueryDto,
  QuoteDto,
  RejectDto,
  RequestActionDto,
  ServiceRegistryQueryDto,
  ServiceTransfersQueryDto,
  TransferDto,
} from './services.dto.js';

const RequestId = () => Param('requestId', ParseUUIDPipe);

@ApiTags('enrollments')
@ApiBearerAuth()
@ApiNotFoundResponse({ description: 'Объект не найден или вне области доступа (IDOR-защита)' })
@Controller()
export class ServicesController {
  constructor(
    private readonly enrollments: EnrollmentsService,
    private readonly operations: ServiceOperationsService,
    private readonly expulsions: ExpulsionsService,
    private readonly access: AccessControlService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get('enrollments/options')
  @ApiOperation({
    summary: 'Каскад «Филиал → Тренер → Группа → Тариф» с проверкой совместимости (ТЗ 2.1.7)',
  })
  async options(@Req() req: Request, @Query() query: OptionsQueryDto) {
    return this.enrollments.options(await this.ctx(req), query);
  }

  @Post('enrollments/quote')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SERVICES_ENROLL)
  @ApiOperation({ summary: 'Предварительный расчёт стоимости и типа продажи (расчёт сервера)' })
  async quote(@Req() req: Request, @Body() dto: QuoteDto) {
    return this.enrollments.quote(await this.ctx(req), dto);
  }

  @Post('enrollments')
  @RequirePermissions(PERMISSIONS.SERVICES_ENROLL)
  @ApiOperation({
    summary: 'Оформить абонемент (атомарно: услуга, условия, продажа, статус, аудит)',
  })
  async create(
    @Req() req: Request,
    @Body() dto: CreateEnrollmentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.enrollments.create(await this.ctx(req), user, dto, client);
  }

  @Get('children/:childId/services')
  @RequirePermissions(PERMISSIONS.SERVICES_READ)
  @ApiOperation({ summary: 'Услуги ребёнка: действующие и завершённые (ТЗ 2.1.8)' })
  async childServices(@Req() req: Request, @Param('childId', ParseUUIDPipe) childId: string) {
    return this.enrollments.listForChild(await this.ctx(req), childId);
  }

  @Post('children/:childId/expel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SERVICES_EXPEL)
  @ApiOperation({ summary: 'Отчислить: закрыть все действующие услуги, статус «Отчислен»' })
  async expel(
    @Req() req: Request,
    @Param('childId', ParseUUIDPipe) childId: string,
    @Body() dto: ExpelDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.operations.expel(await this.ctx(req), user, childId, dto, client);
  }

  @Post('children/:childId/expulsions/:expulsionId/documents')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SERVICES_EXPEL)
  @ApiOperation({
    summary:
      'Повторить формирование документов отчисления по утверждённым шаблонам (дубли не создаются)',
  })
  async expulsionDocuments(
    @Req() req: Request,
    @Param('childId', ParseUUIDPipe) childId: string,
    @Param('expulsionId', ParseUUIDPipe) expulsionId: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.expulsions.retryDocuments(await this.ctx(req), user, childId, expulsionId, client);
  }

  @Get('services')
  @RequirePermissions(PERMISSIONS.SERVICES_READ)
  @ApiOperation({
    summary:
      'Реестр выданных абонементов: фильтры (филиал, группа, тренер, тип оплаты, оканчиваются в месяце), пагинация; область — services.read и children.read',
  })
  async registry(@Req() req: Request, @Query() query: ServiceRegistryQueryDto) {
    return this.enrollments.registry(await this.ctx(req), query);
  }

  @Get('services/transfers')
  @RequirePermissions(PERMISSIONS.SERVICES_READ)
  @ApiOperation({
    summary:
      'Реестр переводов между группами: фильтры (филиал, период, mine — закрепления отдела учёта); область — services.read и children.read',
  })
  async transfers(@Req() req: Request, @Query() query: ServiceTransfersQueryDto) {
    return this.enrollments.transfersRegistry(await this.ctx(req), query);
  }

  @Get('services/calendar-mismatch')
  @RequirePermissions(PERMISSIONS.SERVICES_READ)
  @ApiOperation({
    summary:
      'Отчёт Q-CF-01: действующие услуги, плановая дата окончания которых не последний день месяца',
  })
  async calendarMismatch(@Req() req: Request) {
    return this.enrollments.calendarMismatch(await this.ctx(req));
  }

  @Get('services/:id')
  @RequirePermissions(PERMISSIONS.SERVICES_READ)
  @ApiOperation({ summary: 'Карточка услуги: версии условий, переводы, заявки, продажа' })
  async get(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.enrollments.get(await this.ctx(req), id);
  }

  @Get('services/:id/history')
  @RequirePermissions(PERMISSIONS.SERVICES_READ)
  @ApiOperation({ summary: 'Журнал изменений услуги' })
  async history(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.enrollments.history(await this.ctx(req), id);
  }

  @Post('services/:id/end')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SERVICES_END)
  @ApiOperation({ summary: 'Завершить одну услугу; остальные продолжают действовать' })
  async end(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EndServiceDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.operations.end(await this.ctx(req), user, id, dto, client);
  }

  @Post('services/:id/transfer')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SERVICES_TRANSFER)
  @ApiOperation({ summary: 'Перевод между группами, тренерами и филиалами (применяется сразу)' })
  async transfer(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TransferDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.operations.transfer(await this.ctx(req), user, id, dto, client);
  }

  @Post('services/:id/change-requests')
  @RequirePermissions(PERMISSIONS.SERVICES_CHANGE)
  @ApiOperation({ summary: 'Заявка на изменение условий (ТЗ 2.1.12)' })
  async createChange(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeConditionsDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.operations.createChangeRequest(await this.ctx(req), user, id, dto, client);
  }

  @Post('services/:id/change-requests/:requestId/check')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SERVICES_CHANGE_APPROVE)
  @ApiOperation({ summary: 'Проверка документов и условий' })
  async check(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @RequestId() requestId: string,
    @Body() dto: RequestActionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.operations.checkRequest(await this.ctx(req), user, id, requestId, dto, client);
  }

  @Post('services/:id/change-requests/:requestId/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SERVICES_CHANGE_APPROVE)
  @ApiOperation({ summary: 'Согласование' })
  async approve(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @RequestId() requestId: string,
    @Body() dto: RequestActionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.operations.approveRequest(await this.ctx(req), user, id, requestId, dto, client);
  }

  @Post('services/:id/change-requests/:requestId/execute')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SERVICES_CHANGE_APPROVE)
  @ApiOperation({ summary: 'Выполнение: закрыть прежние условия и создать новую версию' })
  async execute(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @RequestId() requestId: string,
    @Body() dto: RequestActionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.operations.executeRequest(await this.ctx(req), user, id, requestId, dto, client);
  }

  @Post('services/:id/change-requests/:requestId/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SERVICES_CHANGE_APPROVE)
  @ApiOperation({ summary: 'Отклонить заявку' })
  async reject(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @RequestId() requestId: string,
    @Body() dto: RejectDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.operations.rejectRequest(
      await this.ctx(req),
      user,
      id,
      requestId,
      dto.comment,
      client,
    );
  }

  @Post('services/:id/change-requests/:requestId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Отменить заявку (services.change или services.change.approve)' })
  async cancel(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @RequestId() requestId: string,
    @Body() dto: RequestActionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.operations.cancelRequest(await this.ctx(req), user, id, requestId, dto, client);
  }

  @Post('services/:id/change-requests/:requestId/notify-parent')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Отметить уведомление родителя (каналы рассылки — Q-B9)' })
  async notifyParent(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @RequestId() requestId: string,
    @Body() dto: RequestActionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.operations.markParentNotified(
      await this.ctx(req),
      user,
      id,
      requestId,
      dto,
      client,
    );
  }
}
