import { z } from 'zod';
import type { Messages } from '@/shared/i18n';
import { checkLibraryFile, isHttpsLink } from './library-utils';

export interface ContentValues {
  mode: 'file' | 'link';
  file: File | null;
  externalUrl: string;
  changeNote: string;
}

export const contentDefaults: ContentValues = {
  mode: 'file',
  file: null,
  externalUrl: '',
  changeNote: '',
};

/** Поля содержимого версии: файл и ссылка взаимоисключающие, нужно ровно одно из них. */
export function contentShape(t: Messages['lib']['content']) {
  return {
    mode: z.enum(['file', 'link']),
    file: z.custom<File | null>().nullable(),
    externalUrl: z.string().trim(),
    changeNote: z.string().trim().max(1000, t.changeNoteTooLong),
  };
}

export function refineContent(
  v: ContentValues,
  ctx: z.RefinementCtx,
  t: Messages['lib']['content'],
): void {
  if (v.mode === 'file') {
    if (!v.file) {
      ctx.addIssue({ code: 'custom', path: ['file'], message: t.fileRequired });
      return;
    }
    const check = checkLibraryFile(v.file);
    if (check === 'type') ctx.addIssue({ code: 'custom', path: ['file'], message: t.fileType });
    if (check === 'size') ctx.addIssue({ code: 'custom', path: ['file'], message: t.fileTooBig });
  } else if (!v.externalUrl) {
    ctx.addIssue({ code: 'custom', path: ['externalUrl'], message: t.linkRequired });
  } else if (!isHttpsLink(v.externalUrl)) {
    ctx.addIssue({ code: 'custom', path: ['externalUrl'], message: t.linkInvalid });
  }
}

/** Тело запроса версии: передаётся только выбранный вариант. */
export function contentToInput(v: ContentValues) {
  return {
    ...(v.mode === 'file' && v.file ? { file: v.file } : {}),
    ...(v.mode === 'link' ? { externalUrl: v.externalUrl.trim() } : {}),
    ...(v.changeNote.trim() ? { changeNote: v.changeNote.trim() } : {}),
  };
}
