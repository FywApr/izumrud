import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NETWORK_BRANCH_TYPES, type NetworkBranchType } from '@izumrud/shared';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { DateOnly } from '../../children-parents/shared/validation.js';

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);

export class NetworkOverviewQueryDto {
  @ApiProperty({ description: 'Начало периода ГГГГ-ММ-ДД' }) @DateOnly() from!: string;
  @ApiProperty({ description: 'Конец периода ГГГГ-ММ-ДД (включительно)' }) @DateOnly() to!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional({
    description: 'Показатели считаются по одному филиалу (организацию определяет филиал)',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;
  @ApiPropertyOptional({
    description:
      'Регион = город филиала (отдельной сущности «регион» нет, Q-AN-09): отбирает организации, у которых есть филиал в городе',
  })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(120)
  city?: string;
  @ApiPropertyOptional({
    enum: NETWORK_BRANCH_TYPES,
    description: 'OWN — собственные, FRANCHISE — франчайзи',
  })
  @IsOptional()
  @IsIn(NETWORK_BRANCH_TYPES)
  type?: NetworkBranchType;
}

export class OverviewQueryDto {
  @ApiPropertyOptional({ description: 'Начало периода; по умолчанию — начало текущего месяца' })
  @IsOptional()
  @DateOnly()
  from?: string;
  @ApiPropertyOptional({ description: 'Конец периода; по умолчанию — сегодня' })
  @IsOptional()
  @DateOnly()
  to?: string;
}
