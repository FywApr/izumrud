import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  BRANCH_PROFILE_SECTIONS,
  PERMISSIONS,
  weeklyScheduleError,
  type BranchProfileData,
  type BranchProfileView,
  type HallProfileView,
  type ProfileHistoryView,
  type WeeklySchedule,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { assertUpload, type UploadedFileLike } from '../children-parents/shared/file-validation.js';
import { dateOnly, parseDateOnly, todayIso } from '../children-parents/shared/normalize.js';
import { isRealDate } from '../children-parents/shared/validation.js';
import { ImageProcessingService } from '../storage/image-processing.service.js';
import { StorageService } from '../storage/storage.service.js';
import { BranchAccess, type BranchScope } from './branch-access.js';
import type {
  AreaChangeDto,
  HallDto,
  PhotoUploadDto,
  SaveProfileDto,
  UpdateHallDto,
} from './branches.dto.js';

type Tx = Prisma.TransactionClient;
const D = (v: string) => new Prisma.Decimal(v);
const person = { select: { id: true, fullName: true } } as const;

/** Только известные разделы и поля; значения — обрезанные строки ограниченной длины. */
export function sanitizeProfileData(input: BranchProfileData): BranchProfileData {
  const out: BranchProfileData = {};
  for (const section of BRANCH_PROFILE_SECTIONS) {
    const values = input[section.key];
    if (!values || typeof values !== 'object') continue;
    const clean: Record<string, string | null> = {};
    for (const field of section.fields) {
      if (!(field.key in values)) continue;
      const raw = values[field.key];
      if (raw === null || raw === undefined || raw === '') {
        clean[field.key] = null;
        continue;
      }
      if (typeof raw !== 'string') throw AppException.badRequest(`Поле «${field.label}» — текст`);
      const value = raw.trim();
      if (field.type === 'date' && !isRealDate(value))
        throw AppException.badRequest(`Поле «${field.label}» — дата ГГГГ-ММ-ДД`);
      if (field.maxLength && value.length > field.maxLength)
        throw AppException.badRequest(
          `Поле «${field.label}» — не длиннее ${field.maxLength} символов`,
        );
      clean[field.key] = value || null;
    }
    out[section.key] = clean;
  }
  return out;
}

/** Обязательные поля анкеты (ТЗ 2.1.16: площади в м²) — общая площадь и площади действующих залов. */
export function missingRequired(
  totalArea: Prisma.Decimal | null,
  halls: { name: string; status: string; areaSqm: Prisma.Decimal | null }[],
  data: BranchProfileData,
) {
  const missing: { step: number; label: string }[] = [];
  if (!totalArea) missing.push({ step: 1, label: 'Общая площадь, м²' });
  const active = halls.filter((h) => h.status === 'ACTIVE');
  for (const h of active)
    if (!h.areaSqm) missing.push({ step: 2, label: `Площадь зала «${h.name}», м²` });
  for (const section of BRANCH_PROFILE_SECTIONS)
    for (const f of section.fields)
      if (f.required && !data[section.key]?.[f.key])
        missing.push({ step: section.step, label: f.label });
  return missing;
}

/**
 * Характеристика филиала (ТЗ 2.1.16): шесть разделов, черновик, завершение и корректировки после
 * завершения (пометка заказчика: «зал был один, дали в аренду второй — площадь увеличится»).
 * Залы — существующая сущность `halls`; площади — с историей в `branch_area_changes`:
 * реальное изменение во времени отличается от исправления ошибки ввода.
 */
@Injectable()
export class BranchProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly access: BranchAccess,
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
  ) {}

  private async halls(branchId: string): Promise<HallProfileView[]> {
    const rows = await this.prisma.hall.findMany({
      where: { branchId },
      orderBy: [{ status: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { groups: { where: { status: 'ACTIVE' } } } } },
    });
    return rows.map((h) => ({
      id: h.id,
      name: h.name,
      status: h.status,
      areaSqm: h.areaSqm?.toFixed(2) ?? null,
      purpose: h.purpose,
      usedFrom: h.usedFrom ? dateOnly(h.usedFrom) : null,
      usedTo: h.usedTo ? dateOnly(h.usedTo) : null,
      availability: (h.availability as WeeklySchedule | null) ?? null,
      comment: h.comment,
      activeGroups: h._count.groups,
    }));
  }

  async get(ctx: AccessContext, branchId: string): Promise<BranchProfileView> {
    const b = await this.access.assert(ctx, branchId, PERMISSIONS.BRANCH_PROFILE_READ);
    const [profile, halls, photos, hallRows] = await Promise.all([
      this.prisma.branchProfile.findUnique({
        where: { branchId },
        include: { completedBy: person },
      }),
      this.halls(branchId),
      this.prisma.branchProfilePhoto.findMany({
        where: { branchId, archivedAt: null },
        orderBy: { createdAt: 'asc' },
        include: { file: { select: { contentType: true } }, createdBy: person },
      }),
      this.prisma.hall.findMany({
        where: { branchId },
        select: { name: true, status: true, areaSqm: true },
      }),
    ]);
    const data = (profile?.data as BranchProfileData | undefined) ?? {};
    const total = profile?.totalAreaSqm ?? null;
    const hallsSum = hallRows
      .filter((h) => h.status === 'ACTIVE' && h.areaSqm)
      .reduce((s, h) => s.add(h.areaSqm as Prisma.Decimal), new Prisma.Decimal(0));
    return {
      branchId,
      exists: profile !== null,
      status: profile?.status ?? 'DRAFT',
      currentStep: profile?.currentStep ?? 1,
      schemaVersion: profile?.schemaVersion ?? 1,
      data,
      totalAreaSqm: total?.toFixed(2) ?? null,
      hallsAreaSum: hallsSum.toFixed(2),
      areaDifference: total ? total.sub(hallsSum).toFixed(2) : null,
      halls,
      photos: photos.map((p) => ({
        id: p.id,
        section: p.section,
        caption: p.caption,
        contentType: p.file.contentType,
        createdBy: p.createdBy,
        createdAt: p.createdAt.toISOString(),
      })),
      missingRequired: missingRequired(total, hallRows, data),
      completedAt: profile?.completedAt?.toISOString() ?? null,
      completedBy: profile?.completedBy ?? null,
      updatedAt: profile?.updatedAt.toISOString() ?? null,
      abilities: { manage: this.access.can(ctx, PERMISSIONS.BRANCH_PROFILE_MANAGE, b) },
    };
  }

  private async manage(ctx: AccessContext, branchId: string): Promise<BranchScope> {
    const b = await this.access.assert(ctx, branchId, PERMISSIONS.BRANCH_PROFILE_MANAGE);
    if (b.status !== 'ACTIVE') throw AppException.conflict('Филиал в архиве');
    return b;
  }

  private async record(
    tx: Tx,
    user: RequestUser,
    b: BranchScope,
    action: string,
    data: Record<string, unknown>,
    client: ClientInfo,
  ) {
    await this.audit.record(
      {
        actorUserId: user.id,
        action,
        entityType: 'Branch',
        entityId: b.id,
        organizationId: b.organizationId,
        branchId: b.id,
        data,
        client,
      },
      tx,
    );
  }

  /**
   * Сохранение анкеты. До завершения — черновик (любые разделы, общая площадь без истории).
   * После завершения — корректировка разделов с обязательной причиной; площадь — только через
   * /profile/area (с типом изменения и датой действия).
   */
  async save(
    ctx: AccessContext,
    user: RequestUser,
    branchId: string,
    dto: SaveProfileDto,
    client: ClientInfo,
  ) {
    const b = await this.manage(ctx, branchId);
    const current = await this.prisma.branchProfile.findUnique({ where: { branchId } });
    const completed = current?.status === 'COMPLETED';
    if (completed && dto.totalAreaSqm !== undefined)
      throw AppException.badRequest(
        'Анкета завершена: общая площадь меняется с указанием даты и причины (изменение или исправление)',
      );
    const incoming = dto.data ? sanitizeProfileData(dto.data) : undefined;
    const prevData = (current?.data as BranchProfileData | undefined) ?? {};
    const merged: BranchProfileData = { ...prevData };
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    if (incoming)
      for (const [section, values] of Object.entries(incoming)) {
        merged[section] = { ...(prevData[section] ?? {}), ...values };
        for (const [k, v] of Object.entries(values))
          if ((prevData[section]?.[k] ?? null) !== v)
            changes[`${section}.${k}`] = { from: prevData[section]?.[k] ?? null, to: v };
      }
    const reason = dto.reason?.trim() || null;
    if (completed && Object.keys(changes).length > 0 && !reason)
      throw AppException.badRequest('Укажите причину изменения характеристики');
    await this.prisma.$transaction(async (tx: Tx) => {
      await tx.branchProfile.upsert({
        where: { branchId },
        create: {
          branchId,
          organizationId: b.organizationId,
          currentStep: dto.currentStep ?? 1,
          data: merged as Prisma.InputJsonValue,
          totalAreaSqm: dto.totalAreaSqm ? D(dto.totalAreaSqm) : null,
          updatedById: user.id,
        },
        update: {
          ...(dto.currentStep ? { currentStep: dto.currentStep } : {}),
          data: merged as Prisma.InputJsonValue,
          ...(dto.totalAreaSqm !== undefined
            ? { totalAreaSqm: dto.totalAreaSqm ? D(dto.totalAreaSqm) : null }
            : {}),
          updatedById: user.id,
        },
      });
      if (Object.keys(changes).length > 0 || dto.totalAreaSqm !== undefined)
        await this.record(
          tx,
          user,
          b,
          completed ? 'branch.profile.changed' : 'branch.profile.draft_saved',
          {
            fields: changes,
            ...(dto.totalAreaSqm !== undefined
              ? {
                  totalAreaSqm: {
                    from: current?.totalAreaSqm?.toString() ?? null,
                    to: dto.totalAreaSqm,
                  },
                }
              : {}),
            reason,
          },
          client,
        );
    });
    return this.get(ctx, branchId);
  }

  /** Завершение заполнения: проверка обязательных полей, первичные значения площадей в историю. */
  async complete(ctx: AccessContext, user: RequestUser, branchId: string, client: ClientInfo) {
    const b = await this.manage(ctx, branchId);
    await this.prisma.$transaction(async (tx: Tx) => {
      const profile = await tx.branchProfile.findUnique({ where: { branchId } });
      if (profile?.status === 'COMPLETED') throw AppException.conflict('Анкета уже заполнена');
      const halls = await tx.hall.findMany({ where: { branchId } });
      const data = (profile?.data as BranchProfileData | undefined) ?? {};
      const missing = missingRequired(profile?.totalAreaSqm ?? null, halls, data);
      if (!profile || missing.length > 0)
        throw AppException.badRequest(
          `Заполните обязательные поля: ${(missing.length ? missing : [{ label: 'анкета' }]).map((m) => m.label).join(', ')}`,
        );
      const asOf = data.general?.actualAsOf ?? todayIso();
      await tx.branchProfile.update({
        where: { branchId },
        data: {
          status: 'COMPLETED',
          completedAt: new Date(),
          completedById: user.id,
          updatedById: user.id,
        },
      });
      await tx.branchAreaChange.create({
        data: {
          branchId,
          organizationId: b.organizationId,
          target: 'BRANCH_TOTAL',
          kind: 'INITIAL',
          newValue: profile.totalAreaSqm,
          effectiveFrom: parseDateOnly(asOf),
          reason: 'Завершение анкеты',
          createdById: user.id,
        },
      });
      await this.record(
        tx,
        user,
        b,
        'branch.profile.completed',
        { totalAreaSqm: profile.totalAreaSqm?.toString() },
        client,
      );
    });
    return this.get(ctx, branchId);
  }

  /** Изменение общей площади после завершения: старое/новое, дата действия, причина, тип. */
  async changeTotalArea(
    ctx: AccessContext,
    user: RequestUser,
    branchId: string,
    dto: AreaChangeDto,
    client: ClientInfo,
  ) {
    const b = await this.manage(ctx, branchId);
    this.assertEffective(dto.effectiveFrom);
    await this.prisma.$transaction(async (tx: Tx) => {
      await tx.$queryRaw`SELECT id FROM branch_profiles WHERE branch_id = ${branchId}::uuid FOR UPDATE`;
      const profile = await tx.branchProfile.findUnique({ where: { branchId } });
      if (!profile || profile.status !== 'COMPLETED')
        throw AppException.conflict('До завершения анкеты общая площадь сохраняется в черновике');
      const value = D(dto.value);
      if (profile.totalAreaSqm?.eq(value)) throw AppException.badRequest('Площадь не изменилась');
      await this.assertTimeline(tx, { branchId, target: 'BRANCH_TOTAL', hallId: null }, dto);
      await tx.branchAreaChange.create({
        data: {
          branchId,
          organizationId: b.organizationId,
          target: 'BRANCH_TOTAL',
          kind: dto.kind,
          oldValue: profile.totalAreaSqm,
          newValue: value,
          effectiveFrom: parseDateOnly(dto.effectiveFrom),
          reason: dto.reason,
          createdById: user.id,
        },
      });
      await tx.branchProfile.update({
        where: { branchId },
        data: { totalAreaSqm: value, updatedById: user.id },
      });
      await this.record(
        tx,
        user,
        b,
        'branch.area.changed',
        {
          target: 'BRANCH_TOTAL',
          kind: dto.kind,
          from: profile.totalAreaSqm?.toString() ?? null,
          to: dto.value,
          effectiveFrom: dto.effectiveFrom,
          reason: dto.reason,
        },
        client,
      );
    });
    return this.get(ctx, branchId);
  }

  private assertEffective(date: string) {
    if (!isRealDate(date)) throw AppException.badRequest('Некорректная дата действия');
    if (date > todayIso()) throw AppException.badRequest('Дата действия не может быть в будущем');
  }

  /** Реальное изменение — не раньше даты последнего значения (хронология не ломается). */
  private async assertTimeline(
    tx: Tx,
    target: { branchId: string; target: 'BRANCH_TOTAL' | 'HALL'; hallId: string | null },
    dto: AreaChangeDto,
  ) {
    if (dto.kind !== 'ACTUAL_CHANGE') return;
    const last = await tx.branchAreaChange.findFirst({
      where: {
        branchId: target.branchId,
        target: target.target,
        hallId: target.hallId,
        kind: { not: 'CORRECTION' },
      },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (last && dto.effectiveFrom < dateOnly(last.effectiveFrom))
      throw AppException.badRequest(
        `Изменение не может действовать раньше предыдущего значения (${dateOnly(last.effectiveFrom)}). Для исправления ошибки выберите «Исправление».`,
      );
  }

  private assertAvailability(availability: WeeklySchedule | null | undefined) {
    if (!availability) return;
    const error = weeklyScheduleError(availability);
    if (error) throw AppException.badRequest(`Часы доступности зала: ${error}`);
  }

  /** Новый зал в филиале (существующая сущность «Зал»): площадь и дата начала использования. */
  async addHall(
    ctx: AccessContext,
    user: RequestUser,
    branchId: string,
    dto: HallDto,
    client: ClientInfo,
  ) {
    const b = await this.manage(ctx, branchId);
    if (!isRealDate(dto.usedFrom))
      throw AppException.badRequest('Некорректная дата начала использования');
    this.assertAvailability(dto.availability);
    const dup = await this.prisma.hall.findFirst({
      where: { branchId, name: { equals: dto.name, mode: 'insensitive' } },
    });
    if (dup)
      throw AppException.conflict(
        'Зал с таким названием уже есть в филиале — измените существующий',
      );
    await this.prisma.$transaction(async (tx: Tx) => {
      const hall = await tx.hall.create({
        data: {
          organizationId: b.organizationId,
          branchId,
          name: dto.name,
          areaSqm: D(dto.areaSqm),
          purpose: dto.purpose ?? null,
          usedFrom: parseDateOnly(dto.usedFrom),
          availability: dto.availability
            ? (dto.availability as unknown as Prisma.InputJsonValue)
            : Prisma.DbNull,
          comment: dto.comment ?? null,
        },
      });
      await tx.branchAreaChange.create({
        data: {
          branchId,
          organizationId: b.organizationId,
          target: 'HALL',
          hallId: hall.id,
          kind: 'INITIAL',
          newValue: D(dto.areaSqm),
          effectiveFrom: parseDateOnly(dto.usedFrom),
          reason: 'Новый зал',
          createdById: user.id,
        },
      });
      await this.record(
        tx,
        user,
        b,
        'branch.hall.added',
        {
          hallId: hall.id,
          name: dto.name,
          areaSqm: dto.areaSqm,
          usedFrom: dto.usedFrom,
          availabilityDefined: !!dto.availability,
        },
        client,
      );
    });
    return this.get(ctx, branchId);
  }

  async updateHall(
    ctx: AccessContext,
    user: RequestUser,
    branchId: string,
    hallId: string,
    dto: UpdateHallDto,
    client: ClientInfo,
  ) {
    const b = await this.manage(ctx, branchId);
    const hall = await this.prisma.hall.findFirst({ where: { id: hallId, branchId } });
    if (!hall) throw AppException.notFound('Зал не найден');
    this.assertAvailability(dto.availability);
    if (dto.name && dto.name.toLowerCase() !== hall.name.toLowerCase()) {
      const dup = await this.prisma.hall.findFirst({
        where: { branchId, id: { not: hallId }, name: { equals: dto.name, mode: 'insensitive' } },
      });
      if (dup) throw AppException.conflict('Зал с таким названием уже есть в филиале');
    }
    if (dto.area) this.assertEffective(dto.area.effectiveFrom);
    if (dto.endUsage) {
      if (!isRealDate(dto.endUsage.usedTo))
        throw AppException.badRequest('Некорректная дата окончания');
      if (hall.usedFrom && dto.endUsage.usedTo < dateOnly(hall.usedFrom))
        throw AppException.badRequest('Окончание раньше начала использования');
      const groups = await this.prisma.group.count({ where: { hallId, status: 'ACTIVE' } });
      if (groups > 0)
        throw AppException.conflict(
          'В зале действующие группы: сначала перенесите их в другой зал',
        );
    }
    await this.prisma.$transaction(async (tx: Tx) => {
      if (dto.area) {
        const value = D(dto.area.value);
        if (hall.areaSqm?.eq(value)) throw AppException.badRequest('Площадь зала не изменилась');
        await this.assertTimeline(tx, { branchId, target: 'HALL', hallId }, dto.area);
        await tx.branchAreaChange.create({
          data: {
            branchId,
            organizationId: b.organizationId,
            target: 'HALL',
            hallId,
            kind: hall.areaSqm ? dto.area.kind : 'INITIAL',
            oldValue: hall.areaSqm,
            newValue: value,
            effectiveFrom: parseDateOnly(dto.area.effectiveFrom),
            reason: dto.area.reason,
            createdById: user.id,
          },
        });
      }
      await tx.hall.update({
        where: { id: hallId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.purpose !== undefined ? { purpose: dto.purpose } : {}),
          ...(dto.comment !== undefined ? { comment: dto.comment } : {}),
          ...(dto.availability !== undefined
            ? {
                availability: dto.availability
                  ? (dto.availability as unknown as Prisma.InputJsonValue)
                  : Prisma.DbNull,
              }
            : {}),
          ...(dto.area ? { areaSqm: D(dto.area.value) } : {}),
          // Зал не удаляется: история расписания и услуг остаётся доступной.
          ...(dto.endUsage
            ? { usedTo: parseDateOnly(dto.endUsage.usedTo), status: 'ARCHIVED' as const }
            : {}),
        },
      });
      await this.record(
        tx,
        user,
        b,
        dto.endUsage ? 'branch.hall.usage_ended' : 'branch.hall.updated',
        {
          hallId,
          ...(dto.name !== undefined ? { name: { from: hall.name, to: dto.name } } : {}),
          ...(dto.purpose !== undefined
            ? { purpose: { from: hall.purpose, to: dto.purpose } }
            : {}),
          ...(dto.availability !== undefined ? { availabilityChanged: true } : {}),
          ...(dto.area
            ? {
                area: {
                  from: hall.areaSqm?.toString() ?? null,
                  to: dto.area.value,
                  kind: dto.area.kind,
                  effectiveFrom: dto.area.effectiveFrom,
                  reason: dto.area.reason,
                },
              }
            : {}),
          ...(dto.endUsage ? { usedTo: dto.endUsage.usedTo, reason: dto.endUsage.reason } : {}),
        },
        client,
      );
    });
    return this.get(ctx, branchId);
  }

  async history(ctx: AccessContext, branchId: string): Promise<ProfileHistoryView> {
    const b = await this.access.assert(ctx, branchId, PERMISSIONS.BRANCH_PROFILE_READ);
    const [areas, events] = await Promise.all([
      this.prisma.branchAreaChange.findMany({
        where: { branchId },
        orderBy: [{ createdAt: 'desc' }],
        include: { hall: { select: { id: true, name: true } }, createdBy: person },
      }),
      this.prisma.auditLog.findMany({
        where: {
          entityType: 'Branch',
          entityId: b.id,
          action: { startsWith: 'branch.' },
          NOT: { action: { in: ['branch.created', 'branch.updated', 'branch.status_changed'] } },
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: { id: true, action: true, diff: true, createdAt: true, actor: person },
      }),
    ]);
    return {
      areaChanges: areas.map((a) => ({
        id: a.id,
        target: a.target,
        hall: a.hall,
        kind: a.kind,
        oldValue: a.oldValue?.toFixed(2) ?? null,
        newValue: a.newValue?.toFixed(2) ?? null,
        effectiveFrom: dateOnly(a.effectiveFrom),
        reason: a.reason,
        createdBy: a.createdBy,
        createdAt: a.createdAt.toISOString(),
      })),
      events: events.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
    };
  }

  // ---------------------------------------------------------------------------
  // Фото анкеты (раздел 3 ТЗ: поворот, 2000 px, до 2 МБ)
  // ---------------------------------------------------------------------------
  async uploadPhoto(
    ctx: AccessContext,
    user: RequestUser,
    branchId: string,
    dto: PhotoUploadDto,
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ) {
    const b = await this.manage(ctx, branchId);
    const section = BRANCH_PROFILE_SECTIONS.find((s) => s.step === dto.section);
    if (!section?.hasPhotos)
      throw AppException.badRequest('В этом разделе фотографии не предусмотрены');
    const detected = assertUpload(file, ['image/jpeg', 'image/png']);
    const processed = await this.images.process(
      (file as UploadedFileLike).buffer,
      detected,
      'photo',
    );
    const key = this.storage.buildObjectKey({
      organizationId: b.organizationId,
      branchId,
      category: 'branch-photos',
    });
    await this.storage.putObject(key, processed.buffer, processed.mime);
    try {
      await this.prisma.$transaction(async (tx: Tx) => {
        const stored = await tx.storedFile.create({
          data: {
            organizationId: b.organizationId,
            storageKey: key,
            originalName: `branch-photo-${dto.section}`,
            contentType: processed.mime,
            sizeBytes: processed.buffer.length,
            checksumSha256: createHash('sha256').update(processed.buffer).digest('hex'),
            category: 'branch-photo',
            uploadedById: user.id,
          },
        });
        const photo = await tx.branchProfilePhoto.create({
          data: {
            branchId,
            organizationId: b.organizationId,
            section: dto.section,
            fileId: stored.id,
            caption: dto.caption?.trim() || null,
            createdById: user.id,
          },
        });
        await this.record(
          tx,
          user,
          b,
          'branch.profile.photo_added',
          { photoId: photo.id, section: dto.section },
          client,
        );
      });
    } catch (error) {
      await this.storage.deleteObject(key).catch(() => undefined);
      throw error;
    }
    return this.get(ctx, branchId);
  }

  async photoContent(ctx: AccessContext, branchId: string, photoId: string) {
    await this.access.assert(ctx, branchId, PERMISSIONS.BRANCH_PROFILE_READ);
    const photo = await this.prisma.branchProfilePhoto.findFirst({
      where: { id: photoId, branchId },
      include: { file: true },
    });
    if (!photo) throw AppException.notFound('Фото не найдено');
    const object = await this.storage.getObjectStream(photo.file.storageKey);
    return { ...object, contentType: photo.file.contentType };
  }

  async archivePhoto(
    ctx: AccessContext,
    user: RequestUser,
    branchId: string,
    photoId: string,
    client: ClientInfo,
  ) {
    const b = await this.manage(ctx, branchId);
    await this.prisma.$transaction(async (tx: Tx) => {
      const updated = await tx.branchProfilePhoto.updateMany({
        where: { id: photoId, branchId, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (updated.count !== 1) throw AppException.notFound('Фото не найдено');
      await this.record(tx, user, b, 'branch.profile.photo_archived', { photoId }, client);
    });
    return this.get(ctx, branchId);
  }
}
