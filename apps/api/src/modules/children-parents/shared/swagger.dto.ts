/**
 * Классы ответов для OpenAPI. Источник истины по типам — интерфейсы @izumrud/shared;
 * классы реализуют их, поэтому расхождение ловится компилятором.
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CHILD_DOCUMENT_TYPES,
  CHILD_STATUSES,
  DOCUMENT_VERIFICATION_STATUSES,
  MEDICAL_STATUSES,
  type DocumentVerificationStatus,
  type MedicalStatus,
  CONSENT_ACTIONS,
  CONSENT_SOURCES,
  CONSENT_TYPES,
  PARENT_RELATION_TYPES,
  type ChildAbilities,
  type ChildCommentView,
  type ChildDetail,
  type ChildDocumentType,
  type ChildDocumentView,
  type ChildDocumentsResponse,
  type ChildIntegrations,
  type ChildListItem,
  type ChildMedicalSummary,
  type ChildParentLink,
  type ChildStatus,
  type CommunicationAudiencePreview,
  type ConsentAction,
  type ConsentRecord,
  type ConsentSource,
  type ConsentState,
  type ConsentType,
  type HistoryEntry,
  type IntegrationData,
  type ParentChildLink,
  type ParentConsents,
  type ParentContacts,
  type ParentDetail,
  type ParentListItem,
  type ParentRelationType,
} from '@izumrud/shared';

const INTEGRATION_SCHEMA = {
  description:
    'Данные будущего модуля: { status: "NOT_CONNECTED", module } либо { status: "AVAILABLE", data }',
  type: 'object' as const,
  additionalProperties: true,
  example: { status: 'NOT_CONNECTED', module: 'finance' },
};

class RefDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
}

class PersonRefDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() fullName: string;
}

class ContactsDto implements ParentContacts {
  @ApiPropertyOptional({ type: String, nullable: true }) phone: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) whatsappPhone: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) email: string | null;
}

class MedicalDto implements ChildMedicalSummary {
  @ApiProperty({ enum: MEDICAL_STATUSES }) status: MedicalStatus;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'date' }) validUntil: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'date' })
  suspendedUntil?: string | null;
}

export class ChildParentLinkDto implements ChildParentLink {
  @ApiProperty({ format: 'uuid' }) relationId: string;
  @ApiProperty({ format: 'uuid' }) parentId: string;
  @ApiProperty() fullName: string;
  @ApiProperty({ enum: PARENT_RELATION_TYPES }) relationshipType: ParentRelationType;
  @ApiProperty() isPrimaryContact: boolean;
  @ApiProperty() isLegalRepresentative: boolean;
  @ApiPropertyOptional({
    type: ContactsDto,
    nullable: true,
    description: 'null без parents.contacts.read',
  })
  contacts: ParentContacts | null;
}

export class ChildListItemDto implements ChildListItem {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'C-000001' }) code: string;
  @ApiProperty() lastName: string;
  @ApiProperty() firstName: string;
  @ApiPropertyOptional({ type: String, nullable: true }) middleName: string | null;
  @ApiProperty() fullName: string;
  @ApiProperty({ format: 'date' }) birthDate: string;
  @ApiProperty() age: number;
  @ApiProperty({ enum: CHILD_STATUSES }) status: ChildStatus;
  @ApiProperty({ description: 'Признак наличия ИИН; сам ИИН не возвращается' }) hasIin: boolean;
  @ApiProperty({ type: RefDto, isArray: true }) branches: RefDto[];
  @ApiPropertyOptional({ type: ChildParentLinkDto, nullable: true })
  primaryParent: ChildParentLink | null;
  @ApiProperty() parentsCount: number;
  @ApiProperty({ type: MedicalDto }) medical: ChildMedicalSummary;
  @ApiPropertyOptional({
    nullable: true,
    description: 'Текущий рабочий статус {id,name,color}; null — не назначался',
  })
  workStatus: { id: string; name: string; color: string } | null;
  @ApiProperty({
    ...INTEGRATION_SCHEMA,
    description: 'groups, coaches, services, finance — контракт IntegrationData',
  })
  integrations: Pick<ChildIntegrations, 'groups' | 'coaches' | 'services' | 'finance'>;
}

class AbilitiesDto implements ChildAbilities {
  @ApiProperty() update: boolean;
  @ApiProperty() changeStatus: boolean;
  @ApiProperty() archive: boolean;
  @ApiProperty() viewIin: boolean;
  @ApiProperty() readHistory: boolean;
  @ApiProperty() readDocuments: boolean;
  @ApiProperty() readMedicalDocuments: boolean;
  @ApiProperty() uploadDocuments: boolean;
  @ApiProperty() readParentContacts: boolean;
  @ApiProperty() manageMedical: boolean;
  @ApiProperty() readTasks: boolean;
  @ApiProperty() createTasks: boolean;
  @ApiProperty() generateDocuments: boolean;
  @ApiProperty() assignResponsible: boolean;
  @ApiProperty() manageClientWork: boolean;
}

export class ChildDetailDto implements ChildDetail {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() code: string;
  @ApiProperty() lastName: string;
  @ApiProperty() firstName: string;
  @ApiPropertyOptional({ type: String, nullable: true }) middleName: string | null;
  @ApiProperty() fullName: string;
  @ApiProperty({ format: 'date' }) birthDate: string;
  @ApiProperty() age: number;
  @ApiProperty({ enum: CHILD_STATUSES }) status: ChildStatus;
  @ApiProperty() hasIin: boolean;
  @ApiProperty({ type: RefDto, isArray: true }) branches: RefDto[];
  @ApiProperty() parentsCount: number;
  @ApiProperty({ type: MedicalDto }) medical: ChildMedicalSummary;
  @ApiPropertyOptional({
    nullable: true,
    description: 'Текущий рабочий статус {id,name,color}; null — не назначался',
  })
  workStatus: { id: string; name: string; color: string } | null;
  @ApiProperty({ type: RefDto }) organization: RefDto;
  @ApiPropertyOptional({ type: String, nullable: true }) notes: string | null;
  @ApiProperty() hasPhoto: boolean;
  @ApiProperty({ type: ChildParentLinkDto, isArray: true }) parents: ChildParentLink[];
  @ApiProperty({
    ...INTEGRATION_SCHEMA,
    description: 'services, groups, coaches, finance, attendance, nextLesson',
  })
  integrations: ChildIntegrations;
  @ApiProperty({ enum: CHILD_STATUSES, isArray: true }) allowedStatusTransitions: ChildStatus[];
  @ApiProperty({ type: AbilitiesDto }) abilities: ChildAbilities;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
  @ApiProperty({ format: 'date-time' }) updatedAt: string;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'date-time' }) archivedAt:
    string | null;
}

class PageMetaDto {
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
  @ApiProperty() total: number;
  @ApiProperty() totalPages: number;
}

export class ChildPageDto {
  @ApiProperty({ type: ChildListItemDto, isArray: true }) items: ChildListItemDto[];
  @ApiProperty({ type: PageMetaDto }) meta: PageMetaDto;
}

class ChildShortDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() fullName: string;
  @ApiProperty() code: string;
}

export class ParentListItemDto implements ParentListItem {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() lastName: string;
  @ApiProperty() firstName: string;
  @ApiPropertyOptional({ type: String, nullable: true }) middleName: string | null;
  @ApiProperty() fullName: string;
  @ApiPropertyOptional({ type: ContactsDto, nullable: true }) contacts: ParentContacts | null;
  @ApiProperty() childrenCount: number;
  @ApiProperty({ type: ChildShortDto, isArray: true }) children: ChildShortDto[];
  @ApiProperty(INTEGRATION_SCHEMA) familyDebt: IntegrationData<{ debt: string }>;
  @ApiPropertyOptional({ type: String, nullable: true }) archivedAt: string | null;
}

export class ParentPageDto {
  @ApiProperty({ type: ParentListItemDto, isArray: true }) items: ParentListItemDto[];
  @ApiProperty({ type: PageMetaDto }) meta: PageMetaDto;
}

export class ParentChildLinkDto implements ParentChildLink {
  @ApiProperty({ format: 'uuid' }) relationId: string;
  @ApiProperty({ format: 'uuid' }) childId: string;
  @ApiProperty() code: string;
  @ApiProperty() fullName: string;
  @ApiProperty({ format: 'date' }) birthDate: string;
  @ApiProperty({ enum: CHILD_STATUSES }) status: ChildStatus;
  @ApiProperty({ enum: PARENT_RELATION_TYPES }) relationshipType: ParentRelationType;
  @ApiProperty() isPrimaryContact: boolean;
  @ApiProperty() isLegalRepresentative: boolean;
}

class ParentAbilitiesDto {
  @ApiProperty() update: boolean;
  @ApiProperty() readContacts: boolean;
  @ApiProperty() readHistory: boolean;
  @ApiProperty() manageConsents: boolean;
}

export class ParentDetailDto implements ParentDetail {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() lastName: string;
  @ApiProperty() firstName: string;
  @ApiPropertyOptional({ type: String, nullable: true }) middleName: string | null;
  @ApiProperty() fullName: string;
  @ApiPropertyOptional({ type: ContactsDto, nullable: true }) contacts: ParentContacts | null;
  @ApiProperty() childrenCount: number;
  @ApiProperty(INTEGRATION_SCHEMA) familyDebt: IntegrationData<{ debt: string }>;
  @ApiPropertyOptional({ type: String, nullable: true }) archivedAt: string | null;
  @ApiProperty({ type: RefDto }) organization: RefDto;
  @ApiPropertyOptional({ type: RefDto, nullable: true }) homeBranch: RefDto | null;
  @ApiPropertyOptional({ type: String, nullable: true }) notes: string | null;
  @ApiProperty({ type: ParentChildLinkDto, isArray: true }) children: ParentChildLink[];
  @ApiProperty() hasPortalAccount: boolean;
  @ApiProperty({ ...INTEGRATION_SCHEMA, description: 'requests, feedback, payments' })
  integrations: ParentDetail['integrations'];
  @ApiProperty({ type: ParentAbilitiesDto }) abilities: ParentDetail['abilities'];
  @ApiProperty({ format: 'date-time' }) createdAt: string;
  @ApiProperty({ format: 'date-time' }) updatedAt: string;
}

class ConsentStateDto implements ConsentState {
  @ApiProperty({ enum: CONSENT_TYPES }) consentType: ConsentType;
  @ApiPropertyOptional({
    enum: CONSENT_ACTIONS,
    nullable: true,
    description: 'null — согласие не фиксировалось',
  })
  current: ConsentAction | null;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'date-time' }) effectiveAt:
    string | null;
}

class ConsentRecordDto implements ConsentRecord {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ enum: CONSENT_TYPES }) consentType: ConsentType;
  @ApiProperty({ enum: CONSENT_ACTIONS }) action: ConsentAction;
  @ApiProperty({ format: 'date-time' }) effectiveAt: string;
  @ApiProperty() textVersion: string;
  @ApiProperty({ enum: CONSENT_SOURCES }) source: ConsentSource;
  @ApiPropertyOptional({ type: String, nullable: true }) note: string | null;
  @ApiPropertyOptional({ type: PersonRefDto, nullable: true }) recordedBy: PersonRefDto | null;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
}

export class ParentConsentsDto implements ParentConsents {
  @ApiProperty({ type: ConsentStateDto, isArray: true }) states: ConsentState[];
  @ApiProperty({ type: ConsentRecordDto, isArray: true }) history: ConsentRecord[];
}

export class ChildDocumentDto implements ChildDocumentView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ enum: CHILD_DOCUMENT_TYPES }) documentType: ChildDocumentType;
  @ApiProperty() isMedical: boolean;
  @ApiPropertyOptional({ type: String, nullable: true }) title: string | null;
  @ApiProperty() fileName: string;
  @ApiProperty() contentType: string;
  @ApiProperty() sizeBytes: number;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'date' }) issuedAt: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'date' }) expiresAt: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'date' }) validFrom: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'date' })
  exemptionFrom: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'date' }) exemptionTo: string | null;
  @ApiPropertyOptional({ enum: DOCUMENT_VERIFICATION_STATUSES, nullable: true })
  verificationStatus: DocumentVerificationStatus | null;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'date-time' })
  verifiedAt: string | null;
  @ApiPropertyOptional({ type: PersonRefDto, nullable: true }) verifiedBy: PersonRefDto | null;
  @ApiPropertyOptional({ type: String, nullable: true }) verificationComment: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) comment: string | null;
  @ApiProperty({ enum: ['ACTIVE', 'ARCHIVED'] }) status: 'ACTIVE' | 'ARCHIVED';
  @ApiProperty() isExpired: boolean;
  @ApiPropertyOptional({ type: PersonRefDto, nullable: true }) uploadedBy: PersonRefDto | null;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
}

export class ChildDocumentsDto implements ChildDocumentsResponse {
  @ApiProperty({ type: ChildDocumentDto, isArray: true }) items: ChildDocumentView[];
  @ApiProperty({ description: 'Скрыто медицинских документов из-за отсутствия права' })
  hiddenMedicalCount: number;
}

export class ChildCommentDto implements ChildCommentView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() text: string;
  @ApiPropertyOptional({ type: PersonRefDto, nullable: true }) author: PersonRefDto | null;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
  @ApiProperty({ format: 'date-time' }) updatedAt: string;
  @ApiProperty() edited: boolean;
  @ApiProperty() canEdit: boolean;
}

class HistoryEntryDto implements HistoryEntry {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'child.status_changed' }) action: string;
  @ApiProperty({ example: 'Изменён статус', description: 'Читаемое название действия' })
  title: string;
  @ApiPropertyOptional({ type: PersonRefDto, nullable: true }) actor: PersonRefDto | null;
  @ApiPropertyOptional({ type: Object, nullable: true }) changes: unknown;
  @ApiProperty({
    type: Object,
    isArray: true,
    description: 'Читаемые изменения полей: { field, label, from, to }',
  })
  fields: HistoryEntry['fields'];
  @ApiProperty({ format: 'date-time' }) createdAt: string;
}

export class HistoryPageDto {
  @ApiProperty({ type: HistoryEntryDto, isArray: true }) items: HistoryEntry[];
  @ApiProperty({ type: PageMetaDto }) meta: PageMetaDto;
}

class RecipientDto {
  @ApiProperty({ format: 'uuid' }) parentId: string;
  @ApiProperty() fullName: string;
  @ApiProperty() childrenCount: number;
}

export class AudiencePreviewResponseDto implements CommunicationAudiencePreview {
  @ApiProperty() totalParents: number;
  @ApiProperty() eligible: number;
  @ApiProperty() excludedNoConsent: number;
  @ApiProperty() excludedNoContact: number;
  @ApiProperty({
    type: RecipientDto,
    isArray: true,
    description: 'Первые 50 получателей (без контактов)',
  })
  recipients: RecipientDto[];
}

export class IinResponseDto {
  @ApiPropertyOptional({ type: String, nullable: true }) iin: string | null;
}
