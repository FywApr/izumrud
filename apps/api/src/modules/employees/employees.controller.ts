import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { MAX_UPLOAD_BYTES, PERMISSIONS } from '@izumrud/shared';
import type { Request, Response } from 'express';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../common/http/request-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { RequirePermissions } from '../access-control/require-permissions.decorator.js';
import type { UploadedFileLike } from '../children-parents/shared/file-validation.js';
import { AssignmentsService } from './assignments.service.js';
import { DirectoriesService } from './directories.service.js';
import { EmployeeProfileService } from './employee-profile.service.js';
import {
  CreateAchievementDto,
  CreateAssignmentDto,
  CreateDepartmentDto,
  CreateEmployeeCommentDto,
  CreateEmployeeDto,
  CreatePositionDto,
  CreateWorkScheduleDto,
  DirectoryQueryDto,
  DismissEmployeeDto,
  EmployeeListQueryDto,
  EmployeesAnalyticsQueryDto,
  EndAssignmentDto,
  HrSettingsQueryDto,
  PhotoFormDto,
  UpdateDepartmentDto,
  UpdateEmployeeDto,
  UpdateHrSettingsDto,
  UpdatePositionDto,
} from './employees.dto.js';
import { EmployeesAnalyticsService } from './employees-analytics.service.js';
import { EmployeesService } from './employees.service.js';

const upload = FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

/**
 * Кадровая сводка и настройки. Объявлен раньше EmployeesController, чтобы статические пути
 * (`/employees/analytics`, `/employees/settings`) не перехватывались маршрутом `/employees/:id`.
 */
@ApiTags('employees')
@ApiBearerAuth()
@Controller('employees')
export class EmployeesOverviewController {
  constructor(
    private readonly analytics: EmployeesAnalyticsService,
    private readonly directories: DirectoriesService,
    private readonly access: AccessControlService,
  ) {}

  @Get('analytics')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_ANALYTICS_READ)
  @ApiOperation({
    summary: 'Кадровая сводка: численность, роли, филиалы, новые/уволенные, документы к обновлению',
  })
  async summary(@Req() req: Request, @Query() query: EmployeesAnalyticsQueryDto) {
    return this.analytics.summary(await this.access.getContext(req), query);
  }

  @Get('settings')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_READ)
  @ApiOperation({ summary: 'Кадровые настройки организации (порог «документ истекает», Q-HR-02)' })
  async getSettings(@Req() req: Request, @Query() query: HrSettingsQueryDto) {
    return this.directories.getSettings(await this.access.getContext(req), query);
  }

  @Put('settings')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_CONFIGURE)
  @ApiOperation({ summary: 'Изменить кадровые настройки организации' })
  async updateSettings(
    @Req() req: Request,
    @Body() dto: UpdateHrSettingsDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.directories.updateSettings(await this.access.getContext(req), user, dto, client);
  }
}

@ApiTags('employees')
@ApiBearerAuth()
@Controller()
export class DirectoriesController {
  constructor(
    private readonly directories: DirectoriesService,
    private readonly access: AccessControlService,
  ) {}

  @Get('departments')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_READ)
  @ApiOperation({ summary: 'Подразделения (в области пользователя)' })
  async departments(@Req() req: Request, @Query() query: DirectoryQueryDto) {
    return this.directories.listDepartments(await this.access.getContext(req), query);
  }

  @Post('departments')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_CONFIGURE)
  @ApiOperation({ summary: 'Создать подразделение' })
  async createDepartment(
    @Req() req: Request,
    @Body() dto: CreateDepartmentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.directories.createDepartment(await this.access.getContext(req), user, dto, client);
  }

  @Patch('departments/:id')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_CONFIGURE)
  @ApiOperation({ summary: 'Изменить или архивировать подразделение' })
  async updateDepartment(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDepartmentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.directories.updateDepartment(
      await this.access.getContext(req),
      user,
      id,
      dto,
      client,
    );
  }

  @Get('positions')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_READ)
  @ApiOperation({ summary: 'Должности (кадровые названия; прав доступа не дают)' })
  async positions(@Req() req: Request, @Query() query: DirectoryQueryDto) {
    return this.directories.listPositions(await this.access.getContext(req), query);
  }

  @Post('positions')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_CONFIGURE)
  @ApiOperation({ summary: 'Создать должность' })
  async createPosition(
    @Req() req: Request,
    @Body() dto: CreatePositionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.directories.createPosition(await this.access.getContext(req), user, dto, client);
  }

  @Patch('positions/:id')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_CONFIGURE)
  @ApiOperation({ summary: 'Изменить или архивировать должность' })
  async updatePosition(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePositionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.directories.updatePosition(
      await this.access.getContext(req),
      user,
      id,
      dto,
      client,
    );
  }
}

/** Единая база сотрудников (ТЗ 2.3.1–2.3.2). */
@ApiTags('employees')
@ApiBearerAuth()
@Controller('employees')
export class EmployeesController {
  constructor(
    private readonly employees: EmployeesService,
    private readonly assignments: AssignmentsService,
    private readonly profile: EmployeeProfileService,
    private readonly access: AccessControlService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.EMPLOYEES_READ)
  @ApiOperation({
    summary:
      'Список сотрудников: поиск, фильтры (филиал, подразделение, должность, роль, руководитель, статус, формат, график, статус документов, доступ), пагинация',
  })
  async list(@Req() req: Request, @Query() query: EmployeeListQueryDto) {
    return this.employees.list(await this.access.getContext(req), query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.EMPLOYEES_MANAGE)
  @ApiOperation({ summary: 'Принять сотрудника (карточка + первое назначение)' })
  async create(
    @Req() req: Request,
    @Body() dto: CreateEmployeeDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.employees.create(await this.access.getContext(req), user, dto, client);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_READ)
  @ApiOperation({ summary: 'Карточка сотрудника' })
  async get(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.employees.get(await this.access.getContext(req), id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_MANAGE)
  @ApiOperation({
    summary: 'Изменить данные сотрудника (филиал, должность и руководитель меняются назначением)',
  })
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEmployeeDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.employees.update(await this.access.getContext(req), user, id, dto, client);
  }

  @Post(':id/dismiss')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.EMPLOYEES_MANAGE)
  @ApiOperation({ summary: 'Уволить сотрудника (закрывает назначения и график датой увольнения)' })
  async dismiss(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DismissEmployeeDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.employees.dismiss(await this.access.getContext(req), user, id, dto, client);
  }

  @Put(':id/photo')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_MANAGE)
  @UseInterceptors(upload)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: PhotoFormDto })
  @ApiOperation({ summary: 'Загрузить фото сотрудника (JPEG/PNG/WEBP, обрабатывается на сервере)' })
  async setPhoto(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.employees.setPhoto(await this.access.getContext(req), user, id, file, client);
  }

  @Get(':id/photo')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_READ)
  @ApiOperation({ summary: 'Фото сотрудника (поток через API)' })
  async photo(@Req() req: Request, @Res() res: Response, @Param('id', ParseUUIDPipe) id: string) {
    const file = await this.employees.getPhoto(await this.access.getContext(req), id);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    file.stream.pipe(res);
  }

  // ----------------------------------------------------------------- assignments

  @Get(':id/assignments')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_READ)
  @ApiOperation({ summary: 'История назначений: филиал, подразделение, должность, руководитель' })
  async assignmentsList(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.assignments.list(await this.access.getContext(req), id);
  }

  @Post(':id/assignments')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_MANAGE)
  @ApiOperation({
    summary: 'Новое назначение (перевод, смена должности/руководителя): прежняя запись закрывается',
  })
  async createAssignment(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateAssignmentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.assignments.create(await this.access.getContext(req), user, id, dto, client);
  }

  @Post(':id/assignments/:assignmentId/end')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.EMPLOYEES_MANAGE)
  @ApiOperation({ summary: 'Закрыть дополнительное назначение датой' })
  async endAssignment(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @Body() dto: EndAssignmentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.assignments.end(
      await this.access.getContext(req),
      user,
      id,
      assignmentId,
      dto,
      client,
    );
  }

  // ------------------------------------------------------------------- schedules

  @Get(':id/work-schedules')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_READ)
  @ApiOperation({ summary: 'История плановых графиков работы' })
  async schedules(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.profile.listSchedules(await this.access.getContext(req), id);
  }

  @Post(':id/work-schedules')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_MANAGE)
  @ApiOperation({ summary: 'Новая версия графика (прежняя закрывается датой начала новой)' })
  async createSchedule(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateWorkScheduleDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.profile.createSchedule(await this.access.getContext(req), user, id, dto, client);
  }

  // -------------------------------------------------------------------- comments

  @Get(':id/comments')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_MANAGE)
  @ApiOperation({ summary: 'Комментарии к карточке сотрудника' })
  async comments(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.profile.listComments(await this.access.getContext(req), id);
  }

  @Post(':id/comments')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_MANAGE)
  @ApiOperation({ summary: 'Добавить комментарий (журнал комментариев неизменяем)' })
  async addComment(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateEmployeeCommentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.profile.addComment(await this.access.getContext(req), user, id, dto, client);
  }

  // ---------------------------------------------------------------- achievements

  @Get(':id/achievements')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_READ)
  @ApiOperation({ summary: 'Регалии, категории и квалификация' })
  async achievements(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.profile.listAchievements(
      await this.access.getContext(req),
      id,
      includeArchived === 'true',
    );
  }

  @Post(':id/achievements')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_MANAGE)
  @ApiOperation({ summary: 'Добавить регалию / запись о квалификации' })
  async addAchievement(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateAchievementDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.profile.addAchievement(await this.access.getContext(req), user, id, dto, client);
  }

  @Post(':id/achievements/:achievementId/archive')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.EMPLOYEES_MANAGE)
  @ApiOperation({ summary: 'Архивировать запись (не удаляется)' })
  async archiveAchievement(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('achievementId', ParseUUIDPipe) achievementId: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    await this.profile.archiveAchievement(
      await this.access.getContext(req),
      user,
      id,
      achievementId,
      client,
    );
  }
}
