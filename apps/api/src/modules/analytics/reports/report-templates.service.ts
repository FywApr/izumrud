import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  REPORT_AUDIT_ACTIONS,
  type ReportQuery,
  type ReportResult,
  type ReportTemplateConfig,
  type ReportTemplateView,
  type ReportVisibility,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma, type ReportTemplate } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { resolveOrganizationForRequest } from '../../access-control/resolve-organization.js';
import { AuditService } from '../../audit/audit.service.js';
import type { CreateTemplateDto, RunTemplateDto, UpdateTemplateDto } from './reports.dto.js';
import { ReportEngineService, paginate } from './report-engine.service.js';

const P = PERMISSIONS;

/** Нормализованный конфиг (только известные поля, без пагинации и организации). */
function toConfig(dto: {
  dataset: string;
  measures: string[];
  rows?: string[] | undefined;
  columns?: string[] | undefined;
  filters?:
    { dimension: string; op: 'eq' | 'in' | 'between'; value: string | string[] }[] | undefined;
  period?: { from: string; to: string } | undefined;
}): ReportTemplateConfig {
  return {
    dataset: dto.dataset,
    measures: [...dto.measures],
    ...(dto.rows ? { rows: [...dto.rows] } : {}),
    ...(dto.columns ? { columns: [...dto.columns] } : {}),
    ...(dto.filters
      ? {
          filters: dto.filters.map((f) => ({
            dimension: f.dimension,
            op: f.op,
            value: Array.isArray(f.value) ? [...f.value] : f.value,
          })),
        }
      : {}),
    ...(dto.period ? { period: { from: dto.period.from, to: dto.period.to } } : {}),
  };
}

/**
 * Сохранённые шаблоны отчётов (ТЗ 2.5.1, 2.5.8). Шаблон хранит только конфиг; при сохранении и при
 * каждом запуске он проверяется по каталогу, а права и область берутся у запускающего (шаблон не
 * расширяет права). До решения Q-AN-02 шаблоны личные: видит и запускает только владелец.
 */
@Injectable()
export class ReportTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: ReportEngineService,
    private readonly audit: AuditService,
  ) {}

  private view(t: ReportTemplate): ReportTemplateView {
    return {
      id: t.id,
      organizationId: t.organizationId,
      ownerUserId: t.ownerUserId,
      name: t.name,
      description: t.description,
      dataset: t.dataset,
      config: t.config as unknown as ReportTemplateConfig,
      visibility: t.visibility as ReportVisibility,
      version: t.version,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    };
  }

  private canSeeOrganization(ctx: AccessContext, organizationId: string): boolean {
    const f = ctx.scopeFilter(P.ANALYTICS_REPORTS_READ);
    return ctx.canAccessAny(
      P.ANALYTICS_REPORTS_READ,
      organizationId,
      f.kind === 'scoped' ? f.branchIds : [],
    );
  }

  /** Шаблон владельца в доступной организации; иначе 404 (чужие шаблоны не раскрываются). */
  async load(ctx: AccessContext, user: RequestUser, id: string): Promise<ReportTemplate> {
    const t = await this.prisma.reportTemplate.findFirst({
      where: { id, ownerUserId: user.id, archivedAt: null },
    });
    if (!t || !this.canSeeOrganization(ctx, t.organizationId))
      throw AppException.notFound('Шаблон не найден');
    return t;
  }

  async list(ctx: AccessContext, user: RequestUser): Promise<ReportTemplateView[]> {
    const rows = await this.prisma.reportTemplate.findMany({
      where: { ownerUserId: user.id, archivedAt: null },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
    return rows
      .filter((t) => this.canSeeOrganization(ctx, t.organizationId))
      .map((t) => this.view(t));
  }

  async get(ctx: AccessContext, user: RequestUser, id: string): Promise<ReportTemplateView> {
    return this.view(await this.load(ctx, user, id));
  }

  private assertVisibility(visibility: ReportVisibility | undefined) {
    if (visibility && visibility !== 'PRIVATE')
      throw AppException.validation([
        {
          field: 'visibility',
          messages: [
            'Общие шаблоны пока недоступны: порядок публикации не утверждён; сохраняются только личные',
          ],
        },
      ]);
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: CreateTemplateDto,
    client: ClientInfo,
  ): Promise<ReportTemplateView> {
    this.assertVisibility(dto.visibility);
    const organizationId = await resolveOrganizationForRequest(
      this.prisma,
      ctx,
      P.ANALYTICS_REPORT_TEMPLATES_MANAGE,
      dto.organizationId,
    );
    const f = ctx.scopeFilter(P.ANALYTICS_REPORT_TEMPLATES_MANAGE);
    if (
      !ctx.canAccessAny(
        P.ANALYTICS_REPORT_TEMPLATES_MANAGE,
        organizationId,
        f.kind === 'scoped' ? f.branchIds : [],
      )
    )
      throw AppException.notFound('Организация не найдена');
    const config = toConfig(dto.config);
    // Проверка по каталогу, правам и области сохраняющего.
    this.engine.validate(ctx, { ...config, organizationId });
    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.reportTemplate.create({
        data: {
          organizationId,
          ownerUserId: user.id,
          name: dto.name.trim(),
          description: dto.description?.trim() || null,
          dataset: config.dataset,
          config: config as unknown as Prisma.InputJsonValue,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: REPORT_AUDIT_ACTIONS.TEMPLATE_CREATED,
          entityType: 'ReportTemplate',
          entityId: row.id,
          organizationId,
          after: { name: row.name, dataset: row.dataset, version: row.version },
          client,
        },
        tx,
      );
      return row;
    });
    return this.view(created);
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateTemplateDto,
    client: ClientInfo,
  ): Promise<ReportTemplateView> {
    const current = await this.load(ctx, user, id);
    const config = dto.config ? toConfig(dto.config) : null;
    if (config) this.engine.validate(ctx, { ...config, organizationId: current.organizationId });
    const updated = await this.prisma.$transaction(async (tx) => {
      // Версия растёт условным обновлением: параллельное изменение не теряется молча.
      const res = await tx.reportTemplate.updateMany({
        where: { id, version: current.version, archivedAt: null },
        data: {
          ...(dto.name ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description?.trim() || null }
            : {}),
          ...(config
            ? { config: config as unknown as Prisma.InputJsonValue, dataset: config.dataset }
            : {}),
          version: { increment: 1 },
        },
      });
      if (res.count !== 1)
        throw AppException.conflict('Шаблон изменён в другой вкладке: обновите страницу');
      const row = await tx.reportTemplate.findUniqueOrThrow({ where: { id } });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: REPORT_AUDIT_ACTIONS.TEMPLATE_UPDATED,
          entityType: 'ReportTemplate',
          entityId: id,
          organizationId: current.organizationId,
          before: { name: current.name, dataset: current.dataset, version: current.version },
          after: { name: row.name, dataset: row.dataset, version: row.version },
          client,
        },
        tx,
      );
      return row;
    });
    return this.view(updated);
  }

  /** «Удаление» — архивация: журнал и ссылки сохраняются. */
  async archive(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    client: ClientInfo,
  ): Promise<void> {
    const current = await this.load(ctx, user, id);
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.reportTemplate.updateMany({
        where: { id, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (res.count !== 1) return;
      await this.audit.record(
        {
          actorUserId: user.id,
          action: REPORT_AUDIT_ACTIONS.TEMPLATE_ARCHIVED,
          entityType: 'ReportTemplate',
          entityId: id,
          organizationId: current.organizationId,
          data: { name: current.name, dataset: current.dataset },
          client,
        },
        tx,
      );
    });
  }

  /** Запрос конструктора из шаблона: конфиг + период запуска + организация шаблона. */
  async toQuery(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    period: { from?: string | undefined; to?: string | undefined },
  ): Promise<{ query: ReportQuery; template: ReportTemplate }> {
    const template = await this.load(ctx, user, id);
    const config = template.config as unknown as ReportTemplateConfig;
    const query: ReportQuery = {
      ...config,
      organizationId: template.organizationId,
      ...(period.from && period.to
        ? { period: { from: period.from, to: period.to } }
        : period.from || period.to
          ? (() => {
              throw AppException.validation([
                { field: 'from', messages: ['Укажите обе даты периода'] },
              ]);
            })()
          : {}),
    };
    return { query, template };
  }

  /** Запуск: конфиг перепроверяется по каталогу, права и область — запускающего. */
  async run(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: RunTemplateDto,
  ): Promise<ReportResult> {
    const { query } = await this.toQuery(ctx, user, id, dto);
    const result = await this.engine.run(ctx, query);
    return paginate(result, dto.page, dto.pageSize);
  }
}
