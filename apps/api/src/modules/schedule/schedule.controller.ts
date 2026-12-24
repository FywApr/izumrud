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
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@izumrud/shared';
import type { Request, Response } from 'express';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../common/http/request-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../access-control/require-permissions.decorator.js';
import { AttendanceService } from './attendance.service.js';
import { LessonsService } from './lessons.service.js';
import {
  AttendanceHistoryQueryDto,
  AttendanceMarkDto,
  CancelLessonDto,
  ConflictCheckDto,
  HolidayDto,
  HolidayQueryDto,
  OneOffLessonDto,
  PeriodDto,
  ReasonDto,
  RescheduleDto,
  ScheduleQueryDto,
  TimesheetQueryDto,
  TransferDecisionDto,
  NextLessonQueryDto,
  TransferListQueryDto,
  TrialAnalyticsQueryDto,
  TrialBookingDto,
  TrialFeedbackDto,
  TrialListQueryDto,
  TrialSlotsQueryDto,
  VoucherReportQueryDto,
} from './schedule.dto.js';
import { VoucherReportService } from './voucher-report.service.js';
import { ScheduleLookupsService } from './schedule-lookups.service.js';
import { TransferRequestsService } from './transfer-requests.service.js';
import { TrialsService } from './trials.service.js';

/**
 * Права проверяются в сервисах: многие операции допускают либо полное право в области, либо
 * право «*.own» для своих занятий тренера (guard требует все перечисленные права сразу).
 */
@ApiTags('schedule')
@ApiBearerAuth()
@Controller('schedule')
export class ScheduleController {
  constructor(
    private readonly lessons: LessonsService,
    private readonly transfers: TransferRequestsService,
    private readonly access: AccessControlService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get('lessons')
  @ApiOperation({ summary: 'Календарь занятий (день / неделя / список) с фильтрами (ТЗ 2.1.20)' })
  async calendar(@Req() req: Request, @Query() q: ScheduleQueryDto) {
    return this.lessons.calendar(await this.ctx(req), q);
  }

  @Get('lessons/:id')
  @ApiOperation({ summary: 'Карточка занятия: подробности, действия, заявки, история' })
  async detail(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.lessons.detail(await this.ctx(req), id);
  }

  @Post('lessons')
  @RequirePermissions(PERMISSIONS.SCHEDULE_MANAGE)
  @ApiOperation({ summary: 'Разовое занятие: индивидуальное, дополнительное, постановка' })
  async createOneOff(
    @Req() req: Request,
    @Body() dto: OneOffLessonDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.lessons.createOneOff(await this.ctx(req), user, dto, client);
  }

  @Post('conflicts')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Предварительная проверка занятости зала и тренера' })
  async conflicts(@Req() req: Request, @Body() dto: ConflictCheckDto) {
    return this.lessons.checkConflicts(await this.ctx(req), dto);
  }

  @Post('lessons/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SCHEDULE_MANAGE)
  @ApiOperation({ summary: 'Отмена занятия (шаблон не меняется)' })
  async cancel(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelLessonDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.lessons.cancel(await this.ctx(req), user, id, dto, client);
  }

  @Post('lessons/:id/holiday')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SCHEDULE_MANAGE)
  @ApiOperation({ summary: 'Отметить занятие праздником' })
  async holiday(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.lessons.markHoliday(await this.ctx(req), user, id, dto, client);
  }

  @Post('lessons/:id/reschedule')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SCHEDULE_MANAGE)
  @ApiOperation({ summary: 'Разовый перенос занятия методистом' })
  async reschedule(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RescheduleDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.lessons.reschedule(await this.ctx(req), user, id, dto, client);
  }

  @Post('lessons/:id/replacement')
  @RequirePermissions(PERMISSIONS.SCHEDULE_MANAGE)
  @ApiOperation({ summary: 'Заменяющее занятие для отменённого или праздничного' })
  async replacement(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RescheduleDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.lessons.createReplacement(await this.ctx(req), user, id, dto, client);
  }

  @Post('lessons/:id/transfer-requests')
  @RequirePermissions(PERMISSIONS.SCHEDULE_TRANSFER_REQUEST)
  @ApiOperation({ summary: 'Заявка тренера на перенос своего занятия (ТЗ 2.3.4)' })
  async requestTransfer(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RescheduleDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.transfers.create(await this.ctx(req), user, id, dto, client);
  }

  @Get('transfer-requests')
  @ApiOperation({ summary: 'Заявки на перенос: свои и на согласование' })
  async transferList(@Req() req: Request, @Query() q: TransferListQueryDto) {
    return this.transfers.list(await this.ctx(req), q);
  }

  @Post('transfer-requests/:id/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SCHEDULE_TRANSFER_APPROVE)
  @ApiOperation({ summary: 'Одобрить перенос (применяется атомарно)' })
  async approve(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TransferDecisionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.transfers.approve(await this.ctx(req), user, id, dto, client);
  }

  @Post('transfer-requests/:id/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SCHEDULE_TRANSFER_APPROVE)
  @ApiOperation({ summary: 'Отклонить перенос (расписание не меняется)' })
  async reject(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TransferDecisionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.transfers.reject(await this.ctx(req), user, id, dto, client);
  }

  @Post('transfer-requests/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Отозвать свою заявку' })
  async cancelTransfer(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.transfers.cancel(await this.ctx(req), user, id, client);
  }

  @Get('holidays')
  @ApiOperation({ summary: 'Справочник праздников' })
  async holidays(@Req() req: Request, @Query() q: HolidayQueryDto) {
    return this.lessons.holidays(await this.ctx(req), q);
  }

  @Post('holidays')
  @RequirePermissions(PERMISSIONS.SCHEDULE_MANAGE)
  @ApiOperation({ summary: 'Добавить праздник: занятия на дату получают статус «Праздник»' })
  async addHoliday(
    @Req() req: Request,
    @Body() dto: HolidayDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.lessons.createHoliday(await this.ctx(req), user, dto, client);
  }

  @Post('holidays/:id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SCHEDULE_MANAGE)
  @ApiOperation({ summary: 'Убрать праздник из справочника' })
  async archiveHoliday(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.lessons.archiveHoliday(await this.ctx(req), user, id, client);
  }

  @Get('halls/:id')
  @ApiOperation({ summary: 'Карточка зала: занятость, исключения, доступность, группы' })
  async hall(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Query() q: PeriodDto) {
    return this.lessons.hallCard(await this.ctx(req), id, q.from, q.to);
  }
}

@ApiTags('attendance')
@ApiBearerAuth()
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly access: AccessControlService,
    private readonly voucherReport: VoucherReportService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get('voucher-report')
  @RequirePermissions(PERMISSIONS.ATTENDANCE_READ)
  @RequireAnyPermission(PERMISSIONS.FINANCE_READ, PERMISSIONS.FINANCE_CHARGES_READ)
  @ApiOperation({
    summary:
      'Отчёт по ваучерам за месяц (В1-б), JSON для предпросмотра; ИИН — только при children.iin.read',
  })
  async voucherReportPreview(
    @Req() req: Request,
    @Query() q: VoucherReportQueryDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.voucherReport.preview(await this.ctx(req), user, q, client);
  }

  @Get('voucher-report/export')
  @RequirePermissions(PERMISSIONS.ATTENDANCE_READ)
  @RequireAnyPermission(PERMISSIONS.FINANCE_READ, PERMISSIONS.FINANCE_CHARGES_READ)
  @ApiOperation({ summary: 'Отчёт по ваучерам за месяц в Excel (В1-б)' })
  async voucherReportExport(
    @Req() req: Request,
    @Query() q: VoucherReportQueryDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
    @Res() res: Response,
  ) {
    const buffer = await this.voucherReport.export(await this.ctx(req), user, q, client);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="voucher_report_${q.month}.xlsx"`);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buffer);
  }

  @Get('lessons/:id')
  @ApiOperation({ summary: 'Список детей занятия с отметками и медицинским статусом' })
  async roster(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.attendance.rosterOf(await this.ctx(req), id);
  }

  @Post('lessons/:id/marks')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Отметка одного ребёнка (массовой отметки нет — ТЗ 2.1.21)' })
  async mark(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AttendanceMarkDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.attendance.mark(await this.ctx(req), user, id, dto, client);
  }

  @Get('history')
  @ApiOperation({ summary: 'История изменений отметок' })
  async history(@Req() req: Request, @Query() q: AttendanceHistoryQueryDto) {
    return this.attendance.history(await this.ctx(req), q);
  }

  @Get('timesheet')
  @ApiOperation({ summary: 'Табель по ребёнку, группе, тренеру, филиалу и периоду' })
  async timesheet(@Req() req: Request, @Query() q: TimesheetQueryDto) {
    return this.attendance.timesheet(await this.ctx(req), q);
  }

  @Get('timesheet/export')
  @ApiOperation({ summary: 'Выгрузка табеля в Excel' })
  async export(
    @Req() req: Request,
    @Query() q: TimesheetQueryDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
    @Res() res: Response,
  ) {
    const buffer = await this.attendance.exportTimesheet(await this.ctx(req), user, q, client);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="timesheet_${q.from}_${q.to}.xlsx"`);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.send(buffer);
  }
}

@ApiTags('trials')
@ApiBearerAuth()
@Controller('trials')
export class TrialsController {
  constructor(
    private readonly trials: TrialsService,
    private readonly lookups: ScheduleLookupsService,
    private readonly access: AccessControlService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get()
  @ApiOperation({ summary: 'Записи на пробные занятия' })
  async list(@Req() req: Request, @Query() q: TrialListQueryDto) {
    return this.trials.list(await this.ctx(req), q);
  }

  @Get('analytics')
  @RequirePermissions(PERMISSIONS.TRIALS_ANALYTICS_READ)
  @ApiOperation({ summary: 'Аналитика пробных и конверсии в первую продажу (ТЗ 2.1.27)' })
  async analytics(@Req() req: Request, @Query() q: TrialAnalyticsQueryDto) {
    return this.trials.analytics(await this.ctx(req), q);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.TRIALS_MANAGE)
  @ApiOperation({ summary: 'Запись существующего ребёнка на пробное (ТЗ 2.1.25)' })
  async book(
    @Req() req: Request,
    @Body() dto: TrialBookingDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.trials.book(await this.ctx(req), user, dto, client);
  }

  @Get('slots')
  @RequirePermissions(PERMISSIONS.TRIALS_MANAGE)
  @ApiOperation({
    summary:
      'Занятия группы, доступные для записи на пробное: будущие, без праздничных дней справочника, со свободными местами',
  })
  async slots(@Req() req: Request, @Query() q: TrialSlotsQueryDto) {
    return { items: await this.lookups.trialSlots(await this.ctx(req), q) };
  }

  @Get(':id')
  async get(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.trials.get(await this.ctx(req), id);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.TRIALS_MANAGE)
  async cancel(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.trials.cancel(await this.ctx(req), user, id, dto, client);
  }

  @Get(':id/feedback')
  @ApiOperation({ summary: 'Обратная связь после пробного с историей изменений' })
  async feedback(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.trials.feedback(await this.ctx(req), id);
  }

  @Post(':id/feedback')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Заполнить или изменить обратную связь (ТЗ 2.1.26)' })
  async saveFeedback(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TrialFeedbackDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.trials.saveFeedback(await this.ctx(req), user, id, dto, client);
  }
}

@ApiTags('trials')
@ApiBearerAuth()
@Controller()
export class ScheduleLookupsController {
  constructor(
    private readonly lookups: ScheduleLookupsService,
    private readonly access: AccessControlService,
  ) {}

  @Get('children/:childId/trials')
  @RequirePermissions(PERMISSIONS.TRIALS_READ)
  @ApiOperation({
    summary:
      'Пробные ребёнка: дата, группа, тренер, обратная связь (выбор пробного при оформлении абонемента)',
  })
  async childTrials(@Req() req: Request, @Param('childId', ParseUUIDPipe) childId: string) {
    return { items: await this.lookups.childTrials(await this.access.getContext(req), childId) };
  }

  @Get('groups/:groupId/next-lesson')
  @ApiOperation({
    summary:
      'Следующее занятие группы (праздники и отменённые пропускаются) — подсказка даты начала абонемента',
  })
  async nextLesson(
    @Req() req: Request,
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Query() q: NextLessonQueryDto,
  ) {
    return this.lookups.nextGroupLesson(await this.access.getContext(req), groupId, q.from);
  }
}
