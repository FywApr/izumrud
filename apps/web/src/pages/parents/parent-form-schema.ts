import { z } from 'zod';
import type { Messages } from '@/shared/i18n';
import { emailField, nameField, phoneField } from '../children/child-form-schema';

export function parentFormSchema(m: Messages) {
  return z.object({
    lastName: nameField(m, true),
    firstName: nameField(m, true),
    middleName: nameField(m, false),
    phone: phoneField(m, true),
    whatsappPhone: phoneField(m, false),
    email: emailField(m),
    notes: z.string().max(2000),
  });
}

export type ParentFormValues = z.infer<ReturnType<typeof parentFormSchema>>;

export const EMPTY_PARENT: ParentFormValues = {
  lastName: '',
  firstName: '',
  middleName: '',
  phone: '',
  whatsappPhone: '',
  email: '',
  notes: '',
};
