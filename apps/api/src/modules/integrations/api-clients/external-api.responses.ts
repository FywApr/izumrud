import { ApiProperty } from '@nestjs/swagger';
import type {
  ExternalChange,
  ExternalChild,
  ExternalContact,
  ExternalPayment,
  ExternalRefund,
  ExternalTrial,
} from '@izumrud/shared';

/** Схемы ответов внешнего API (Swagger): только документируют контракт, данные формирует ExternalApiService. */

export class ExternalChildDto implements ExternalChild {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() code!: string;
  @ApiProperty() lastName!: string;
  @ApiProperty() firstName!: string;
  @ApiProperty({ type: String, nullable: true }) middleName!: string | null;
  @ApiProperty({ format: 'date', example: '2018-05-20' }) birthDate!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ type: [String], format: 'uuid' }) branchIds!: string[];
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export class ExternalContactChildDto {
  @ApiProperty({ format: 'uuid' }) childId!: string;
  @ApiProperty() relationshipType!: string;
  @ApiProperty() isPrimaryContact!: boolean;
}

export class ExternalContactDto implements ExternalContact {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() lastName!: string;
  @ApiProperty() firstName!: string;
  @ApiProperty({ type: String, nullable: true }) middleName!: string | null;
  @ApiProperty() phone!: string;
  @ApiProperty({ type: String, nullable: true }) whatsappPhone!: string | null;
  @ApiProperty({ type: String, nullable: true }) email!: string | null;
  @ApiProperty({ type: [ExternalContactChildDto] }) children!: ExternalContactChildDto[];
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export class ExternalTrialDto implements ExternalTrial {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) childId!: string;
  @ApiProperty({ format: 'uuid' }) branchId!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) groupId!: string | null;
  @ApiProperty({ format: 'date' }) lessonDate!: string;
  @ApiProperty() status!: string;
  @ApiProperty() attempt!: number;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export class ExternalPaymentDto implements ExternalPayment {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() number!: string;
  @ApiProperty({ format: 'uuid' }) childId!: string;
  @ApiProperty({ format: 'uuid' }) branchId!: string;
  @ApiProperty({ example: '15000.00', description: 'NUMERIC(14,2), строка' }) amount!: string;
  @ApiProperty({ example: 'KZT' }) currency!: string;
  @ApiProperty({ format: 'date' }) paidOn!: string;
  @ApiProperty() methodName!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class ExternalRefundDto implements ExternalRefund {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() number!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) childId!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) branchId!: string | null;
  @ApiProperty({ example: '5000.00', description: 'NUMERIC(14,2), строка' }) amount!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) paymentId!: string | null;
  @ApiProperty({ format: 'date-time' }) completedAt!: string;
}

export class ExternalChangeDto implements ExternalChange {
  @ApiProperty({ enum: ['child', 'contact', 'trial', 'payment', 'refund'] })
  entityType!: ExternalChange['entityType'];
  @ApiProperty() entityId!: string;
  @ApiProperty({ format: 'date-time' }) changedAt!: string;
}

const nextCursor = {
  type: String,
  nullable: true,
  description: 'Курсор следующей страницы; null — конец',
} as const;

export class ExternalChildPageDto {
  @ApiProperty({ type: [ExternalChildDto] }) items!: ExternalChildDto[];
  @ApiProperty(nextCursor) nextCursor!: string | null;
}
export class ExternalContactPageDto {
  @ApiProperty({ type: [ExternalContactDto] }) items!: ExternalContactDto[];
  @ApiProperty(nextCursor) nextCursor!: string | null;
}
export class ExternalTrialPageDto {
  @ApiProperty({ type: [ExternalTrialDto] }) items!: ExternalTrialDto[];
  @ApiProperty(nextCursor) nextCursor!: string | null;
}
export class ExternalPaymentPageDto {
  @ApiProperty({ type: [ExternalPaymentDto] }) items!: ExternalPaymentDto[];
  @ApiProperty(nextCursor) nextCursor!: string | null;
}
export class ExternalRefundPageDto {
  @ApiProperty({ type: [ExternalRefundDto] }) items!: ExternalRefundDto[];
  @ApiProperty(nextCursor) nextCursor!: string | null;
}
export class ExternalChangePageDto {
  @ApiProperty({ type: [ExternalChangeDto] }) items!: ExternalChangeDto[];
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Курсор для `after`; возвращается и в конце ленты',
  })
  nextCursor!: string | null;
}
