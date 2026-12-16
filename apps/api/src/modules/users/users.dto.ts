import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { USER_STATUSES, type UserAccountStatus } from '@izumrud/shared';
import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);

export class UsersListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Поиск по email и ФИО' })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: USER_STATUSES })
  @IsOptional()
  @IsIn(USER_STATUSES)
  status?: UserAccountStatus;
}

export class CreateEmployeeAccountDto {
  @ApiPropertyOptional({
    description: 'Логин (email) новой учётной записи. Взаимоисключающе с existingUserId',
  })
  @IsOptional()
  @trim
  @IsEmail()
  @MaxLength(320)
  email?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Привязать существующую учётную запись, не связанную с сотрудником (только область «Сеть»)',
  })
  @IsOptional()
  @IsUUID()
  existingUserId?: string;
}

export class BlockUserDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class TemporaryPasswordDoc {
  @ApiProperty() temporaryPassword: string;
}
