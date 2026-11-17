import type {
  ChildListItem,
  ChildMedicalSummary,
  ChildParentLink,
  ParentContacts,
} from '@izumrud/shared';
import { childIntegrationsNotConnected } from '../shared/integrations.js';
import { ageOn, dateOnly, fullName } from '../shared/normalize.js';
import type { ChildListRow } from './children.repository.js';

type RelationRow = ChildListRow['parents'][number];

export function toContacts(parent: {
  phone: string;
  whatsappPhone: string | null;
  email: string | null;
}): ParentContacts {
  return { phone: parent.phone, whatsappPhone: parent.whatsappPhone, email: parent.email };
}

export function toParentLink(relation: RelationRow, contactsVisible: boolean): ChildParentLink {
  return {
    relationId: relation.id,
    parentId: relation.parent.id,
    fullName: fullName(relation.parent),
    relationshipType: relation.relationshipType,
    isPrimaryContact: relation.isPrimaryContact,
    isLegalRepresentative: relation.isLegalRepresentative,
    contacts: contactsVisible ? toContacts(relation.parent) : null,
  };
}

/**
 * Медицинский статус по загруженным справкам-допускам: действующая (срок не истёк или не указан),
 * просроченная или отсутствует. Содержимое документов для этого не раскрывается.
 */
export function medicalSummary(
  certificates: { expiresAt: Date | null }[],
  today: string,
): ChildMedicalSummary {
  if (certificates.length === 0) return { status: 'MISSING', validUntil: null };
  if (certificates.some((c) => c.expiresAt === null)) return { status: 'VALID', validUntil: null };
  const latest = certificates
    .map((c) => dateOnly(c.expiresAt as Date))
    .sort()
    .at(-1) as string;
  return { status: latest >= today ? 'VALID' : 'EXPIRED', validUntil: latest };
}

export function toChildListItem(
  row: ChildListRow,
  today: string,
  contactsVisible: boolean,
): ChildListItem {
  const birthDate = dateOnly(row.birthDate);
  const primary = row.parents[0] ?? null;
  const integrations = childIntegrationsNotConnected();
  return {
    id: row.id,
    code: row.code,
    lastName: row.lastName,
    firstName: row.firstName,
    middleName: row.middleName,
    fullName: fullName(row),
    birthDate,
    age: ageOn(birthDate, today),
    status: row.status,
    hasIin: row.iinHash !== null,
    branches: row.branches.map((b) => b.branch),
    primaryParent: primary ? toParentLink(primary, contactsVisible) : null,
    parentsCount: row.parents.length,
    medical: medicalSummary(row.documents, today),
    integrations: {
      groups: integrations.groups,
      coaches: integrations.coaches,
      services: integrations.services,
      finance: integrations.finance,
    },
  };
}
