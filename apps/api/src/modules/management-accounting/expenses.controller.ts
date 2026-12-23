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
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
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
import { ExpenseAllocationService } from './expenses/expense-allocation.service.js';
import { ExpenseCategoriesService } from './expenses/expense-categories.service.js';
import { ExpensesService } from './expenses/expenses.service.js';
import {
  AllocationUpdateDto,
  CategoryCreateDto,
  CategoryListQueryDto,
  CategoryUpdateDto,
  ExpenseCreateDto,
  ExpenseListQueryDto,
  ExpenseReverseDto,
  OrgQueryDto,
} from './management-accounting.dto.js';

const P = PERMISSIONS;
const upload = FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

/**
 * Реестр расходов и справочник статей (ТЗ 2.5.16, ADR-067). Guard проверяет наличие права; область
 * (организация → филиал, общесетевые — только организация) проверяется в сервисах на каждой операции.
 */
@ApiTags('expenses')
@ApiBearerAuth()
@Controller()
export class ExpensesController {
  constructor(
    private readonly access: AccessControlService,
    private readonly expenses: ExpensesService,
    private readonly categories: ExpenseCategoriesService,
    private readonly allocation: ExpenseAllocationService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get('expense-categories')
  @RequirePermissions(P.EXPENSES_READ)
  @ApiOperation({ summary: 'Справочник статей расходов (6 базовых + пользовательские)' })
  async categoryList(@Req() req: Request, @Query() q: CategoryListQueryDto) {
    return this.categories.list(await this.ctx(req), q.organizationId, q.includeArchived);
  }

  @Post('expense-categories')
  @RequirePermissions(P.EXPENSE_CATEGORIES_MANAGE)
  @ApiOperation({
    summary: 'Добавить статью (зарплатная — только с правом expenses.payroll_manual)',
  })
  async categoryCreate(
    @Req() req: Request,
    @Body() dto: CategoryCreateDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.categories.create(await this.ctx(req), user, dto, client);
  }

  @Patch('expense-categories/:id')
  @RequirePermissions(P.EXPENSE_CATEGORIES_MANAGE)
  @ApiOperation({ summary: 'Переименовать / архивировать статью (базовые — только архив)' })
  async categoryUpdate(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CategoryUpdateDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.categories.update(await this.ctx(req), user, id, dto, client);
  }

  @Get('expenses')
  @RequirePermissions(P.EXPENSES_READ)
  @ApiOperation({
    summary: 'Реестр расходов: период, дата, статья, организация, филиал, сумма, основание, файл',
  })
  async list(@Req() req: Request, @Query() q: ExpenseListQueryDto) {
    return this.expenses.list(await this.ctx(req), q);
  }

  @Post('expenses')
  @RequirePermissions(P.EXPENSES_MANAGE)
  @UseInterceptors(upload)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Добавить расход (файл-основание обязателен; общесетевой — без branchId). Повторный ввод зарплаты: право expenses.payroll_manual и подтверждение acknowledgeDuplicate',
  })
  async create(
    @Req() req: Request,
    @Body() dto: ExpenseCreateDto,
    @UploadedFile() file: UploadedFileLike | undefined,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.expenses.create(await this.ctx(req), user, dto, file, client);
  }

  @Get('expenses/:id')
  @RequirePermissions(P.EXPENSES_READ)
  async get(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.expenses.get(await this.ctx(req), id);
  }

  @Get('expenses/:id/file')
  @RequirePermissions(P.EXPENSES_READ)
  @ApiOperation({ summary: 'Файл-основание расхода (проверка области на каждый запрос)' })
  async file(@Req() req: Request, @Res() res: Response, @Param('id', ParseUUIDPipe) id: string) {
    const f = await this.expenses.file(await this.ctx(req), id);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
    );
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    f.stream.pipe(res);
  }

  @Post('expenses/:id/reverse')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.EXPENSES_MANAGE)
  @ApiOperation({
    summary: 'Сторно расхода (отрицательная запись с причиной; исходная не изменяется)',
  })
  async reverse(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ExpenseReverseDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.expenses.reverse(await this.ctx(req), user, id, dto, client);
  }

  @Get('pnl/allocation-settings')
  @RequirePermissions(P.PNL_SETTINGS_MANAGE)
  @ApiOperation({
    summary: 'Настройка распределения общесетевых расходов (метод не утверждён, Q-FIN-OPIU-03)',
  })
  async allocationGet(@Req() req: Request, @Query() q: OrgQueryDto) {
    return this.allocation.read(await this.ctx(req), q.organizationId);
  }

  @Put('pnl/allocation-settings')
  @RequirePermissions(P.PNL_SETTINGS_MANAGE)
  async allocationPut(
    @Req() req: Request,
    @Body() dto: AllocationUpdateDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.allocation.update(
      await this.ctx(req),
      user,
      { organizationId: dto.organizationId, method: dto.method ?? null, enabled: dto.enabled },
      client,
    );
  }
}
