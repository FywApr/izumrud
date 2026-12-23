import type { FranchiseContactPerson, FranchiseRegistrationView } from '@izumrud/shared';
import type { RegistrationUpdateInput } from '@/shared/api/franchise-api';
import { nullIfEmpty } from './franchise-utils';
import {
  emptyWizardValues,
  type ContactValues,
  type WizardStep,
  type WizardValues,
} from './registration-schemas';

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '');

const contactValues = (c: FranchiseContactPerson | null): ContactValues => ({
  fullName: c?.fullName ?? '',
  position: c?.position ?? '',
  phone: c?.phone ?? '',
  email: c?.email ?? '',
});

const contactInput = (c: ContactValues): FranchiseContactPerson => ({
  fullName: c.fullName.trim(),
  position: nullIfEmpty(c.position),
  phone: nullIfEmpty(c.phone),
  email: nullIfEmpty(c.email),
});

/** Значения формы из заявки. `packageId` определяется по версии пакета (в заявке хранится только версия). */
export function toWizardValues(
  reg: FranchiseRegistrationView | undefined,
  packageId: string,
): WizardValues {
  if (!reg) return emptyWizardValues();
  return {
    company: {
      legalForm: reg.company.legalForm ?? '',
      legalName: reg.company.legalName ?? '',
      bin: reg.company.bin ?? '',
    },
    address: {
      city: reg.company.city ?? '',
      address: reg.company.address ?? '',
      phone: reg.company.phone ?? '',
    },
    head: contactValues(reg.head),
    contacts: reg.contacts.map(contactValues),
    branches: reg.branches.map((b) => ({
      name: b.name,
      city: b.city,
      address: b.address,
      phone: b.phone ?? '',
      timeZone: b.timeZone ?? '',
    })),
    bank: {
      bankName: reg.bank?.bankName ?? '',
      bik: reg.bank?.bik ?? '',
      iban: reg.bank?.iban ?? '',
      kbe: reg.bank?.kbe ?? '',
    },
    licenses: reg.licenses.map((l) => ({
      name: l.name,
      number: l.number ?? '',
      issuedAt: day(l.issuedAt),
      validUntil: day(l.validUntil),
    })),
    package: {
      packageId,
      versionId: reg.packageVersionId ?? '',
      contractNumber: reg.contract.number ?? '',
      contractDate: day(reg.contract.date),
    },
  };
}

/** Раздел заявки для PATCH/POST: передаётся только текущий шаг (остальные разделы не затрагиваются). */
export function toStepInput(step: WizardStep, v: WizardValues): RegistrationUpdateInput {
  switch (step) {
    case 'company':
      return {
        company: {
          legalForm: v.company.legalForm as 'TOO' | 'IP',
          legalName: v.company.legalName.trim(),
          bin: v.company.bin.trim(),
        },
      };
    case 'address': {
      const company: NonNullable<RegistrationUpdateInput['company']> = {};
      if (v.address.city.trim()) company.city = v.address.city.trim();
      if (v.address.address.trim()) company.address = v.address.address.trim();
      if (v.address.phone.trim()) company.phone = v.address.phone.trim();
      return { company };
    }
    case 'head':
      return { head: contactInput(v.head) };
    case 'contacts':
      return { contacts: v.contacts.map(contactInput) };
    case 'branches':
      return {
        branches: v.branches.map((b) => ({
          name: b.name.trim(),
          city: b.city.trim(),
          address: b.address.trim(),
          phone: nullIfEmpty(b.phone),
          timeZone: nullIfEmpty(b.timeZone),
        })),
      };
    case 'bank':
      return {
        bank: {
          bankName: v.bank.bankName.trim(),
          bik: v.bank.bik.trim(),
          iban: v.bank.iban.trim(),
          kbe: nullIfEmpty(v.bank.kbe),
        },
      };
    case 'licenses':
      return {
        licenses: v.licenses.map((l) => ({
          name: l.name.trim(),
          number: nullIfEmpty(l.number),
          issuedAt: nullIfEmpty(l.issuedAt),
          validUntil: nullIfEmpty(l.validUntil),
        })),
      };
    case 'package':
      return {
        packageVersionId: v.package.versionId,
        contract: {
          number: nullIfEmpty(v.package.contractNumber),
          date: nullIfEmpty(v.package.contractDate),
        },
      };
    case 'documents':
      return {};
  }
}
