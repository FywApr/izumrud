import { FRANCHISE_LEGAL_FORMS, type FranchiseRegistrationStep } from '@izumrud/shared';
import { z } from 'zod';
import type { Messages } from '@/shared/i18n';
import { BIN_RE, PHONE_RE } from './franchise-utils';

/** Шаги мастера в порядке ТЗ 2.5.9; «Адреса» — отдельный шаг UI поверх раздела company. */
export const WIZARD_STEPS = [
  'company',
  'head',
  'contacts',
  'branches',
  'address',
  'bank',
  'licenses',
  'package',
  'documents',
] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

/** Какой шаг мастера соответствует незаполненному разделу API. */
export const STEP_OF_MISSING: Record<FranchiseRegistrationStep, WizardStep> = {
  company: 'company',
  head: 'head',
  contacts: 'contacts',
  branches: 'branches',
  bank: 'bank',
  licenses: 'licenses',
  package: 'package',
  documents: 'documents',
};

export interface ContactValues {
  fullName: string;
  position: string;
  phone: string;
  email: string;
}
export interface BranchValues {
  name: string;
  city: string;
  address: string;
  phone: string;
  timeZone: string;
}
export interface LicenseValues {
  name: string;
  number: string;
  issuedAt: string;
  validUntil: string;
}
export interface WizardValues {
  company: { legalForm: '' | 'TOO' | 'IP'; legalName: string; bin: string };
  address: { city: string; address: string; phone: string };
  head: ContactValues;
  contacts: ContactValues[];
  branches: BranchValues[];
  bank: { bankName: string; bik: string; iban: string; kbe: string };
  licenses: LicenseValues[];
  package: { packageId: string; versionId: string; contractNumber: string; contractDate: string };
}

export const emptyContact = (): ContactValues => ({
  fullName: '',
  position: '',
  phone: '',
  email: '',
});
export const emptyBranch = (): BranchValues => ({
  name: '',
  city: '',
  address: '',
  phone: '',
  timeZone: 'Asia/Almaty',
});
export const emptyLicense = (): LicenseValues => ({
  name: '',
  number: '',
  issuedAt: '',
  validUntil: '',
});

export const emptyWizardValues = (): WizardValues => ({
  company: { legalForm: '', legalName: '', bin: '' },
  address: { city: '', address: '', phone: '' },
  head: emptyContact(),
  contacts: [],
  branches: [],
  bank: { bankName: '', bik: '', iban: '', kbe: '' },
  licenses: [],
  package: { packageId: '', versionId: '', contractNumber: '', contractDate: '' },
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Схемы валидации по шагам; проверяется только текущий шаг (черновик можно сохранять частями). */
export function createStepSchema(
  step: WizardStep,
  m: Messages,
): z.ZodType<Record<string, unknown>, Record<string, unknown>> {
  const t = m.fr.wizard;
  const required = (max: number) => z.string().trim().min(1, m.fr.common.required).max(max);
  const optional = (max: number) => z.string().trim().max(max);
  const phone = z
    .string()
    .trim()
    .refine((v) => v === '' || PHONE_RE.test(v), m.fr.common.phoneInvalid);
  const email = z
    .string()
    .trim()
    .max(255)
    .refine((v) => v === '' || EMAIL_RE.test(v), t.errors.email);
  const date = z
    .string()
    .trim()
    .refine((v) => v === '' || DATE_RE.test(v), t.errors.date);
  const contact = z.object({
    fullName: required(200),
    position: optional(120),
    phone,
    email,
  });

  switch (step) {
    case 'company':
      return z.object({
        company: z.object({
          legalForm: z.enum(FRANCHISE_LEGAL_FORMS, { message: m.fr.common.required }),
          legalName: required(255),
          bin: z.string().trim().regex(BIN_RE, t.errors.bin),
        }),
      });
    case 'address':
      return z.object({
        address: z.object({ city: optional(120), address: optional(500), phone }),
      });
    case 'head':
      return z.object({ head: contact });
    case 'contacts':
      return z.object({ contacts: z.array(contact) });
    case 'branches':
      return z.object({
        branches: z
          .array(
            z.object({
              name: required(255),
              city: required(120),
              address: required(500),
              phone,
              timeZone: optional(64),
            }),
          )
          .refine(
            (list) => new Set(list.map((b) => b.name.trim().toLowerCase())).size === list.length,
            { message: t.errors.duplicateBranch },
          ),
      });
    case 'bank':
      return z.object({
        bank: z.object({
          bankName: required(255),
          bik: z
            .string()
            .trim()
            .regex(/^[A-Z0-9]{8,11}$/, t.errors.bik),
          iban: z
            .string()
            .trim()
            .regex(/^[A-Z]{2}[0-9A-Z]{14,32}$/, t.errors.iban),
          kbe: z.string().trim().max(4, t.errors.kbe),
        }),
      });
    case 'licenses':
      return z.object({
        licenses: z.array(
          z
            .object({
              name: required(255),
              number: optional(100),
              issuedAt: date,
              validUntil: date,
            })
            .refine((l) => !l.issuedAt || !l.validUntil || l.validUntil >= l.issuedAt, {
              message: t.errors.dateOrder,
              path: ['validUntil'],
            }),
        ),
      });
    case 'package':
      return z.object({
        package: z.object({
          packageId: z.string(),
          versionId: z.string().min(1, t.errors.packageRequired),
          contractNumber: optional(100),
          contractDate: date,
        }),
      });
    case 'documents':
      return z.object({});
  }
}
