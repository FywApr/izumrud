import { z } from 'zod';
import type { Messages } from '@/shared/i18n';

export const PASSWORD_MIN_LENGTH = 12;

export function createChangePasswordSchema(m: Messages) {
  const t = m.account;
  return z
    .object({
      currentPassword: z.string().min(1, t.currentRequired).max(256),
      newPassword: z.string().min(PASSWORD_MIN_LENGTH, t.newMin).max(256, t.newMax),
      confirmPassword: z.string(),
    })
    .superRefine((v, ctx) => {
      if (v.newPassword && v.newPassword === v.currentPassword) {
        ctx.addIssue({ code: 'custom', path: ['newPassword'], message: t.newDiffers });
      }
      if (v.confirmPassword !== v.newPassword) {
        ctx.addIssue({ code: 'custom', path: ['confirmPassword'], message: t.confirmMismatch });
      }
    });
}
