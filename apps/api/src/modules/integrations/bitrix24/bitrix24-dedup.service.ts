import { Injectable } from '@nestjs/common';
import type { Bitrix24EntityType } from '@izumrud/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { CreateChildDto } from '../../children-parents/children/dto/child.dto.js';
import { PiiCryptoService } from '../../children-parents/shared/pii-crypto.service.js';
import { parseDateOnly } from '../../children-parents/shared/normalize.js';
import {
  decideDedup,
  type DedupDecision,
  type DedupMatches,
  type MappedCard,
} from './bitrix24.mapping.js';

type Db = Prisma.TransactionClient | PrismaService;

export interface MatchResult {
  matches: DedupMatches;
  decision: DedupDecision;
  /** Статус сопоставленной карточки (ARCHIVED блокирует автоматическую работу). */
  matchedStatus: string | null;
  /** Существующий родитель организации с этим телефоном (самый ранний) — карточка привязывается к нему. */
  existingParentId: string | null;
}

/**
 * Поиск совпадений для входящей сущности Битрикс24 (все запросы — в пределах организации подключения).
 * Только чтение: используется и обработчиком событий, и пробным прогоном (dry-run).
 */
@Injectable()
export class Bitrix24DedupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: PiiCryptoService,
  ) {}

  async find(
    organizationId: string,
    entityType: Bitrix24EntityType,
    entityId: string | null,
    card: MappedCard,
    db: Db = this.prisma,
  ): Promise<MatchResult> {
    const birthDate = parseDateOnly(card.child.birthDate);

    const link = entityId
      ? await db.integrationExternalLink.findUnique({
          where: {
            organizationId_provider_entityType_externalId: {
              organizationId,
              provider: 'BITRIX24',
              entityType,
              externalId: entityId,
            },
          },
          select: { childId: true },
        })
      : null;

    const iinChild = card.child.iin
      ? await db.child.findUnique({
          where: {
            organizationId_iinHash: {
              organizationId,
              iinHash: this.crypto.hashIin(card.child.iin),
            },
          },
          select: { id: true },
        })
      : null;

    const parents = await db.parent.findMany({
      where: {
        organizationId,
        OR: [{ phone: card.parent.phone }, { whatsappPhone: card.parent.phone }],
      },
      orderBy: { createdAt: 'asc' },
      take: 10,
      select: { id: true },
    });
    const nameBirth = {
      organizationId,
      birthDate,
      lastName: { equals: card.child.lastName, mode: 'insensitive' as const },
      firstName: { equals: card.child.firstName, mode: 'insensitive' as const },
    };
    const phoneName = parents.length
      ? await db.child.findFirst({
          where: {
            ...nameBirth,
            parents: { some: { parentId: { in: parents.map((p) => p.id) } } },
          },
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        })
      : null;
    const sameNameBirth = await db.child.findMany({
      where: nameBirth,
      orderBy: { createdAt: 'asc' },
      take: 5,
      select: { id: true },
    });

    const matches: DedupMatches = {
      linkedChildId: link?.childId ?? null,
      iinChildId: iinChild?.id ?? null,
      phoneNameChildId: phoneName?.id ?? null,
      nameBirthChildIds: sameNameBirth.map((c) => c.id),
    };
    const decision = decideDedup(matches);
    const matchedId = decision.action === 'CREATE' ? null : decision.childId;
    const matched = matchedId
      ? await db.child.findUnique({ where: { id: matchedId }, select: { status: true } })
      : null;
    return {
      matches,
      decision,
      matchedStatus: matched?.status ?? null,
      existingParentId: parents[0]?.id ?? null,
    };
  }
}

/** Данные карточки в виде DTO создания ребёнка. */
export function buildCreateDto(card: MappedCard, existingParentId: string | null): CreateChildDto {
  const parentFields = {
    lastName: card.parent.lastName,
    firstName: card.parent.firstName,
    ...(card.parent.middleName ? { middleName: card.parent.middleName } : {}),
    phone: card.parent.phone,
  };
  return plainToInstance(CreateChildDto, {
    lastName: card.child.lastName,
    firstName: card.child.firstName,
    ...(card.child.middleName ? { middleName: card.child.middleName } : {}),
    birthDate: card.child.birthDate,
    ...(card.child.iin ? { iin: card.child.iin } : {}),
    status: card.status,
    branchId: card.branchId,
    ...(card.child.comment ? { comment: card.child.comment.slice(0, 4000) } : {}),
    ...(existingParentId
      ? {
          existingParent: {
            parentId: existingParentId,
            relationshipType: 'OTHER',
            isPrimaryContact: true,
          },
        }
      : {
          newParent: {
            parent: parentFields,
            relationshipType: 'OTHER',
            isPrimaryContact: true,
          },
        }),
  });
}

/**
 * Данные извне проходят те же правила, что ручной ввод (DTO + class-validator): допустимые символы ФИО,
 * форматы, длины. Возвращает перечень проблемных полей — без значений.
 */
export async function validateCreateDto(dto: CreateChildDto): Promise<string[]> {
  const errors = await validate(dto, { forbidUnknownValues: false });
  const fields = new Set<string>();
  const walk = (list: typeof errors, prefix: string) => {
    for (const e of list) {
      const path = prefix ? `${prefix}.${e.property}` : e.property;
      if (e.constraints) fields.add(path);
      if (e.children?.length) walk(e.children, path);
    }
  };
  walk(errors, '');
  return [...fields];
}
