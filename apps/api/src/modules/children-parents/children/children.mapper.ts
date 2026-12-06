import type { ChildListItem, ChildParentLink, ParentContacts } from '@izumrud/shared';
import { childIntegrationsNotConnected } from '../shared/integrations.js';
import { computeMedicalStatus } from '../shared/medical.js';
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
    medical: computeMedicalStatus(row.documents, row.suspensions, today),
    workStatus: null,
    integrations: {
      groups: integrations.groups,
      coaches: integrations.coaches,
      services: integrations.services,
      finance: integrations.finance,
    },
  };
}
