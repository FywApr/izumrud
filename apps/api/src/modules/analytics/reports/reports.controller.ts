import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { PERMISSIONS, REPORT_EXPORT_CONTENT_TYPE } from '@izumrud/shared';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../../common/http/request-context.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { RequirePermissions } from '../../access-control/require-permissions.decorator.js';
import { buildCatalogView } from '../catalog/validate-query.js';
import { BaseReportsService } from './base-reports.service.js';
import {
  BaseReportRunDto,
  CreateTemplateDto,
  ExportRequestDto,
  ReportDrillDto,
  ReportQueryDto,
  RunTemplateDto,
  UpdateTemplateDto,
} from './reports.dto.js';
import { ReportEngineService, paginate } from './report-engine.service.js';
import { ReportExportsService } from './report-exports.service.js';
import { ReportTemplatesService } from './report-templates.service.js';

const P = PERMISSIONS;

function sendFile(res: Response, buffer: Buffer, fileName: string) {
  res.setHeader('Content-Type', REPORT_EXPORT_CONTENT_TYPE);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
  );
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(buffer);
}

/**
 * Движок аналитики и базовые отчёты (ТЗ 2.5.1, 2.5.8; ADR-064). Guard проверяет наличие права; право
 * источника данных, область (сеть → организация → филиал) и организация шаблонов/выгрузок проверяются
 * в сервисах на каждом запросе. Клиент передаёт только ключи каталога и значения фильтров.
 */
@ApiTags('analytics-reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly access: AccessControlService,
    private readonly engine: ReportEngineService,
    private readonly base: BaseReportsService,
    private readonly templates: ReportTemplatesService,
    private readonly exports: ReportExportsService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  // ------------------------------------------------------------------ каталог и конструктор

  @Get('catalog')
  @RequirePermissions(P.ANALYTICS_REPORTS_READ)
  @ApiOperation({
    summary:
      'Каталог конструктора для пользователя: наборы данных, измерения, показатели (без SQL), недоступные показатели с вопросами и лимиты',
  })
  async catalog(@Req() req: Request) {
    return buildCatalogView(await this.ctx(req));
  }

  @Post('run')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.ANALYTICS_BUILDER_USE)
  @ApiOperation({
    summary:
      'Запуск отчёта конструктора: набор данных + показатели + строки/столбцы + фильтры + период. Любой ключ вне каталога — 400; нет права источника — 403; превышение лимитов — 413',
  })
  async run(@Req() req: Request, @Body() dto: ReportQueryDto) {
    const { page, pageSize, ...query } = dto;
    return paginate(await this.engine.run(await this.ctx(req), query), page, pageSize);
  }

  @Post('drill')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.ANALYTICS_REPORTS_READ)
  @ApiOperation({
    summary:
      'Детализация ячейки: первичные записи (оплаты, начисления, отметки …) в той же области доступа; сумма записей равна значению ячейки',
  })
  async drill(@Req() req: Request, @Body() dto: ReportDrillDto) {
    return this.engine.drill(await this.ctx(req), dto);
  }

  // ------------------------------------------------------------------ базовые отчёты 2.5.1

  @Get('base')
  @RequirePermissions(P.ANALYTICS_REPORTS_READ)
  @ApiOperation({ summary: 'Базовые отчёты ТЗ 2.5.1, доступные пользователю' })
  async baseList(@Req() req: Request) {
    return this.base.list(await this.ctx(req));
  }

  @Post('base/:key/run')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.ANALYTICS_REPORTS_READ)
  @ApiOperation({
    summary:
      'Запуск базового отчёта с фильтрами (период, организация, филиал); в результате — `query` для детализации',
  })
  async baseRun(@Req() req: Request, @Param('key') key: string, @Body() dto: BaseReportRunDto) {
    const { page, pageSize, ...request } = dto;
    return paginate(await this.base.run(await this.ctx(req), key, request), page, pageSize);
  }

  // ------------------------------------------------------------------ шаблоны

  @Get('templates')
  @RequirePermissions(P.ANALYTICS_REPORTS_READ)
  @ApiOperation({ summary: 'Мои шаблоны отчётов (личные; Q-AN-02)' })
  async templateList(@Req() req: Request, @CurrentUser() user: RequestUser) {
    return this.templates.list(await this.ctx(req), user);
  }

  @Post('templates')
  @RequirePermissions(P.ANALYTICS_REPORT_TEMPLATES_MANAGE)
  @ApiOperation({ summary: 'Создать шаблон: конфиг проверяется по каталогу и правам; аудит' })
  async templateCreate(
    @Req() req: Request,
    @Body() dto: CreateTemplateDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.templates.create(await this.ctx(req), user, dto, client);
  }

  @Get('templates/:id')
  @RequirePermissions(P.ANALYTICS_REPORTS_READ)
  @ApiOperation({
    summary: 'Шаблон (только владельцу; чужой или из недоступной организации — 404)',
  })
  async templateGet(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.templates.get(await this.ctx(req), user, id);
  }

  @Put('templates/:id')
  @RequirePermissions(P.ANALYTICS_REPORT_TEMPLATES_MANAGE)
  @ApiOperation({ summary: 'Изменить шаблон (версия растёт, аудит было/стало)' })
  async templateUpdate(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTemplateDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.templates.update(await this.ctx(req), user, id, dto, client);
  }

  @Delete('templates/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(P.ANALYTICS_REPORT_TEMPLATES_MANAGE)
  @ApiOperation({ summary: 'Архивировать шаблон (запись сохраняется, аудит)' })
  async templateArchive(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    await this.templates.archive(await this.ctx(req), user, id, client);
  }

  @Post('templates/:id/run')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.ANALYTICS_REPORTS_READ)
  @ApiOperation({
    summary:
      'Запуск шаблона: конфиг перепроверяется по каталогу, права и область — запускающего (шаблон не расширяет доступ)',
  })
  async templateRun(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RunTemplateDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.templates.run(await this.ctx(req), user, id, dto);
  }

  // ------------------------------------------------------------------ выгрузки

  @Post('export')
  @RequirePermissions(P.ANALYTICS_REPORTS_EXPORT)
  @ApiOperation({
    summary:
      'Excel-выгрузка (query | baseReport | templateId): небольшой отчёт — файл сразу (200); большой — 202 и фоновая выгрузка. Права и область проверяются заново, `requestKey` идемпотентен',
  })
  async export(
    @Req() req: Request,
    @Res() res: Response,
    @Body() dto: ExportRequestDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    const outcome = await this.exports.request(await this.ctx(req), user, dto, client);
    if (outcome.kind === 'file') {
      res.status(HttpStatus.OK);
      res.setHeader('X-Report-Rows', String(outcome.rowCount));
      sendFile(res, outcome.file.buffer, outcome.file.fileName);
      return;
    }
    res.status(HttpStatus.ACCEPTED).json(outcome.export);
  }

  @Get('exports')
  @RequirePermissions(P.ANALYTICS_REPORTS_EXPORT)
  @ApiOperation({ summary: 'Мои фоновые выгрузки' })
  async exportList(@Req() req: Request, @CurrentUser() user: RequestUser) {
    return this.exports.list(await this.ctx(req), user);
  }

  @Get('exports/:id')
  @RequirePermissions(P.ANALYTICS_REPORTS_EXPORT)
  @ApiOperation({ summary: 'Статус выгрузки (только владельцу)' })
  async exportGet(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.exports.get(await this.ctx(req), user, id);
  }

  @Get('exports/:id/download')
  @RequirePermissions(P.ANALYTICS_REPORTS_EXPORT)
  @ApiOperation({ summary: 'Скачать готовую выгрузку (только владельцу; аудит)' })
  async exportDownload(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    const { stream, fileName } = await this.exports.download(await this.ctx(req), user, id, client);
    res.setHeader('Content-Type', REPORT_EXPORT_CONTENT_TYPE);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    );
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    stream.stream.pipe(res);
  }
}
