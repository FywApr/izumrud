import { ApiProperty } from '@nestjs/swagger';
import {
  ALL_PERMISSION_CODES,
  type AccessTokenResponse,
  type ChangePasswordRequest,
  type CurrentUser,
  type LoginRequest,
  type PermissionCode,
  type UserStatus,
} from '@izumrud/shared';
import { PASSWORD_MIN_LENGTH } from '../password.service.js';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import { AccessAssignmentDto } from '../../access-control/dto/role.dto.js';

export class LoginDto implements LoginRequest {
  @ApiProperty({ example: 'admin@izumrud.local' })
  @IsEmail({}, { message: 'Укажите корректный email' })
  @MaxLength(320)
  email: string;

  @ApiProperty({ format: 'password', minLength: 1, maxLength: 256 })
  @IsString()
  @MinLength(1, { message: 'Введите пароль' })
  @MaxLength(256)
  password: string;
}

export class AccessTokenResponseDto implements AccessTokenResponse {
  @ApiProperty() accessToken: string;
  @ApiProperty({ enum: ['Bearer'] }) tokenType: 'Bearer';
  @ApiProperty({ description: 'Время жизни access token, сек', example: 900 }) expiresIn: number;
}

export class CurrentUserDto implements CurrentUser {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() email: string;
  @ApiProperty() fullName: string;
  @ApiProperty({ enum: ['ACTIVE', 'BLOCKED'] }) status: UserStatus;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) lastLoginAt: string | null;
  @ApiProperty({ enum: ALL_PERMISSION_CODES, isArray: true }) permissions: PermissionCode[];
  @ApiProperty({ enum: ALL_PERMISSION_CODES, isArray: true }) networkPermissions: PermissionCode[];
  @ApiProperty({ type: AccessAssignmentDto, isArray: true }) assignments: AccessAssignmentDto[];
  @ApiProperty() passwordChangeRequired: boolean;
}

export class ChangePasswordDto implements ChangePasswordRequest {
  @ApiProperty({ format: 'password', maxLength: 256 })
  @IsString()
  @MinLength(1, { message: 'Введите текущий пароль' })
  @MaxLength(256)
  currentPassword: string;

  @ApiProperty({ format: 'password', minLength: PASSWORD_MIN_LENGTH, maxLength: 256 })
  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH, {
    message: `Пароль должен содержать не менее ${PASSWORD_MIN_LENGTH} символов`,
  })
  @MaxLength(256)
  newPassword: string;
}
