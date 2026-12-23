import { Injectable } from '@nestjs/common';
import type { FranchiseReportSettingsView, FranchiseReportTypeView } from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { assertNetworkScope } from '../franchise-scope.js';
import type {
  ReportTypeCreateDto,
  ReportTypeUpdateDto,
  SettingsUpdateDto,
} from './reporting.dto.js';
import { activeUserIds, loadSettings, P, type ReportSettings } from './reporting-support.js';

function typeView(t: Prisma.FranchiseReportTypeGetPayload<object>): FranchiseReportTypeView {
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    periodicity: t.periodicity,
    dueDay: t.dueDay,
    mandatory: t.mandatory,
    minFiles: t.minFiles,
    active: t.active,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

export function settingsView(s: ReportSettings): FranchiseReportSettingsView {
  return {
    defaultMonthlyDueDay: s.defaultMonthlyDueDay,
    revisionWorkingDays: s.revisionWorkingDays,
    hqAnswerWorkingDays: s.hqAnswerWorkingDays,
    hqEscalationWorkingDays: s.hqEscalationWorkingDays,
    reminderDaysBefore: [...s.reminderDaysBefore].sort((a, b) => b - a),
    hqDefaultResponsibleUserId: s.hqDefaultResponsibleUserId,
    hqEscalationUserId: s.hqEscalationUserId,
    updatedAt: s.updatedAt.toISOString(),
  };
}

/** Типы отчётов франчайзи и настройки сроков/SLA (ТЗ 2.5.18: «срок задаётся в карточке типа»; настройки — админ системы). */
@Injectable()
export class ReportTypesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Типы видят все, кто читает отчётность; архивные — только сеть. */
  async list(ctx: AccessContext): Promise<FranchiseReportTypeView[]> {
    const scope = ctx.scopeFilter(P.FRANCHISE_REPORTS_READ);
    if (scope.kind === 'none') throw AppException.forbidden();
    const rows = await this.prisma.franchiseReportType.findMany({
      where: scope.kind === 'all' ? {} : { active: true },
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
    });
    return rows.map(typeView);
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: ReportTypeCreateDto,
    client: ClientInfo,
  ): Promise<FranchiseReportTypeView> {
    assertNetworkScope(ctx, P.FRANCHISE_REPORT_TYPES_MANAGE);
    if (dto.periodicity === 'ONE_TIME' && dto.dueDay !== undefined && dto.dueDay !== null)
      throw AppException.validation([
        { field: 'dueDay', messages: ['Для разового отчёта срок задаётся при создании отчёта'] },
      ]);
    const settings = await loadSettings(this.prisma);
    const dueDay =
      dto.periodicity === 'ONE_TIME' ? null : (dto.dueDay ?? settings.defaultMonthlyDueDay);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await tx.franchiseReportType.create({
          data: {
            name: dto.name,
            description: dto.description ?? null,
            periodicity: dto.periodicity,
            dueDay,
            mandatory: dto.mandatory ?? true,
            minFiles: dto.minFiles ?? 1,
            createdById: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'franchise.report_type.created',
            entityType: 'FranchiseReportType',
            entityId: row.id,
            data: {
              name: row.name,
              periodicity: row.periodicity,
              dueDay: row.dueDay,
              mandatory: row.mandatory,
              minFiles: row.minFiles,
            },
            client,
          },
          tx,
        );
        return typeView(row);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw AppException.conflict('Тип отчёта с таким названием уже существует');
      throw e;
    }
  }

  /** Изменения действуют на новые отчёты; созданные отчёты хранят снимок обязательности и комплектности. */
  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: ReportTypeUpdateDto,
    client: ClientInfo,
  ): Promise<FranchiseReportTypeView> {
    assertNetworkScope(ctx, P.FRANCHISE_REPORT_TYPES_MANAGE);
    const before = await this.prisma.franchiseReportType.findUnique({ where: { id } });
    if (!before) throw AppException.notFound('Тип отчёта не найден');
    if (dto.dueDay !== undefined && before.periodicity === 'ONE_TIME')
      throw AppException.validation([
        { field: 'dueDay', messages: ['Для разового отчёта срок задаётся при создании отчёта'] },
      ]);
    const data: Prisma.FranchiseReportTypeUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.dueDay !== undefined) data.dueDay = dto.dueDay;
    if (dto.mandatory !== undefined) data.mandatory = dto.mandatory;
    if (dto.minFiles !== undefined) data.minFiles = dto.minFiles;
    if (dto.active !== undefined) data.active = dto.active;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await tx.franchiseReportType.update({ where: { id }, data });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'franchise.report_type.updated',
            entityType: 'FranchiseReportType',
            entityId: id,
            before: {
              name: before.name,
              dueDay: before.dueDay,
              mandatory: before.mandatory,
              minFiles: before.minFiles,
              active: before.active,
            },
            after: {
              name: row.name,
              dueDay: row.dueDay,
              mandatory: row.mandatory,
              minFiles: row.minFiles,
              active: row.active,
            },
            client,
          },
          tx,
        );
        return typeView(row);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw AppException.conflict('Тип отчёта с таким названием уже существует');
      throw e;
    }
  }

  // ---- настройки ---------------------------------------------------------------------------------

  async getSettings(ctx: AccessContext): Promise<FranchiseReportSettingsView> {
    if (ctx.scopeFilter(P.FRANCHISE_REPORTS_READ).kind === 'none') throw AppException.forbidden();
    return settingsView(await loadSettings(this.prisma));
  }

  /** Только администратор системы (право settings.manage в области «Сеть»). Действует на новые сроки. */
  async updateSettings(
    ctx: AccessContext,
    user: RequestUser,
    dto: SettingsUpdateDto,
    client: ClientInfo,
  ): Promise<FranchiseReportSettingsView> {
    assertNetworkScope(ctx, P.FRANCHISE_REPORTS_SETTINGS_MANAGE);
    for (const field of ['hqDefaultResponsibleUserId', 'hqEscalationUserId'] as const) {
      const id = dto[field];
      if (id && (await activeUserIds(this.prisma, [id])).length === 0)
        throw AppException.validation([
          { field, messages: ['Пользователь не найден или заблокирован'] },
        ]);
    }
    const before = await loadSettings(this.prisma);
    const data: Prisma.FranchiseReportSettingsUncheckedUpdateInput = { updatedById: user.id };
    if (dto.defaultMonthlyDueDay !== undefined)
      data.defaultMonthlyDueDay = dto.defaultMonthlyDueDay;
    if (dto.revisionWorkingDays !== undefined) data.revisionWorkingDays = dto.revisionWorkingDays;
    if (dto.hqAnswerWorkingDays !== undefined) data.hqAnswerWorkingDays = dto.hqAnswerWorkingDays;
    if (dto.hqEscalationWorkingDays !== undefined)
      data.hqEscalationWorkingDays = dto.hqEscalationWorkingDays;
    if (dto.reminderDaysBefore !== undefined)
      data.reminderDaysBefore = [...dto.reminderDaysBefore].sort((a, b) => b - a);
    if (dto.hqDefaultResponsibleUserId !== undefined)
      data.hqDefaultResponsibleUserId = dto.hqDefaultResponsibleUserId;
    if (dto.hqEscalationUserId !== undefined) data.hqEscalationUserId = dto.hqEscalationUserId;
    return this.prisma.$transaction(async (tx) => {
      await tx.franchiseReportSettings.upsert({
        where: { id: 1 },
        create: { id: 1, ...(data as Prisma.FranchiseReportSettingsUncheckedCreateInput) },
        update: data,
      });
      const after = await loadSettings(tx);
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.report_settings.updated',
          entityType: 'FranchiseReportSettings',
          entityId: '1',
          before: { ...settingsView(before) },
          after: { ...settingsView(after) },
          client,
        },
        tx,
      );
      return settingsView(after);
    });
  }
}
