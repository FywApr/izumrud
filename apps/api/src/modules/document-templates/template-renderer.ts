import {
  TEMPLATE_PLACEHOLDERS,
  TEMPLATE_SIGNATURE_MARKER,
  TEMPLATE_STAMP_MARKER,
  type TemplatePlaceholder,
} from '@izumrud/shared';

const PLACEHOLDER = /\{\{\s*([a-zA-Z.]+)\s*\}\}/g;
const KNOWN = new Set(Object.keys(TEMPLATE_PLACEHOLDERS));

/** Ключи плейсхолдеров, которых нет в разрешённом списке (шаблон с ними не сохраняется). */
export function unknownPlaceholders(content: string): string[] {
  const found = new Set<string>();
  for (const match of content.matchAll(PLACEHOLDER)) {
    const key = match[1] as string;
    if (!KNOWN.has(key)) found.add(key);
  }
  return [...found];
}

/**
 * Подстановка значений сервером (ТЗ 2.1.30). Шаблон — обычный текст: выполняется только замена
 * `{{ключ}}` из белого списка; никаких выражений, циклов и кода. Значения вставляются как текст.
 * Незаполненные значения заменяются прочерком и возвращаются списком `missing`.
 */
export function renderTemplate(
  content: string,
  values: Partial<Record<TemplatePlaceholder, string | null | undefined>>,
): { text: string; missing: string[] } {
  const missing = new Set<string>();
  const text = content.replace(PLACEHOLDER, (whole, key: string) => {
    if (!KNOWN.has(key)) return whole;
    const value = values[key as TemplatePlaceholder];
    if (value === undefined || value === null || value.trim() === '') {
      missing.add(key);
      return '—';
    }
    // Значение не может породить новый плейсхолдер или служебную строку.
    return value.replace(/\{\{|\}\}|\[\[|\]\]/g, '');
  });
  return { text, missing: [...missing] };
}

export type DocumentBlock =
  | { kind: 'title'; text: string }
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'signature' }
  | { kind: 'stamp' }
  | { kind: 'space' }
  | { kind: 'table'; header: string[]; rows: string[][]; numeric: number[] };

/** Разметка шаблона: «# » — заголовок по центру, «## » — подзаголовок, служебные строки подписи и печати. */
export function toBlocks(text: string): DocumentBlock[] {
  const blocks: DocumentBlock[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (line.trim() === TEMPLATE_SIGNATURE_MARKER) blocks.push({ kind: 'signature' });
    else if (line.trim() === TEMPLATE_STAMP_MARKER) blocks.push({ kind: 'stamp' });
    else if (line.startsWith('## ')) blocks.push({ kind: 'heading', text: line.slice(3) });
    else if (line.startsWith('# ')) blocks.push({ kind: 'title', text: line.slice(2) });
    else if (line.trim() === '') blocks.push({ kind: 'space' });
    else blocks.push({ kind: 'paragraph', text: line });
  }
  return blocks;
}
