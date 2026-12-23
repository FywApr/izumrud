import {
  TRANSFER_ACT_ITEMS_TABLE_MARKER,
  TRANSFER_ACT_PLACEHOLDERS,
  TRANSFER_ACT_SAMPLE_MARK,
  TRANSFER_ACT_TRANSFERS_TABLE_MARKER,
  type TransferActPlaceholder,
} from '@izumrud/shared';
import { toBlocks, type DocumentBlock } from '../../document-templates/template-renderer.js';

const PLACEHOLDER = /\{\{\s*([a-zA-Z.]+)\s*\}\}/g;
const KNOWN = new Set(Object.keys(TRANSFER_ACT_PLACEHOLDERS));

export const TRANSFER_ACT_TEMPLATE_NAME = 'Акт передачи по пакету франшизы';

/**
 * Образец шаблона (is_official = false). Юридических формулировок и условий нет: только структура акта по данным
 * исполнения пакета. Заказчик заменяет текст новой версией и утверждает форму (Q-FR-09, Q-FR-25).
 */
export const DEFAULT_TRANSFER_ACT_CONTENT = [
  '# Акт передачи по пакету франшизы № {{act.number}}',
  'Дата формирования: {{act.date}}',
  'Франчайзи: {{org.name}}, БИН {{org.bin}}',
  'Руководитель: {{org.head}}',
  'Пакет: {{package.name}}, версия {{package.version}}',
  '## Позиции пакета (положено / передано / получено)',
  TRANSFER_ACT_ITEMS_TABLE_MARKER,
  '## Передачи по акту ({{act.deliveriesCount}}), период: {{transfers.period}}',
  TRANSFER_ACT_TRANSFERS_TABLE_MARKER,
  'Передали: {{transfers.senders}}',
  'Получатели: {{transfers.recipients}}',
  'Ответственные по пакету: {{responsible.persons}}',
  'Ответственный администратор франчайзи: {{responsible.admin}}',
  '',
  '[[подпись]]',
  '[[печать]]',
].join('\n');

/** Ключи подстановки, которых нет в списке шаблона акта (такой шаблон не сохраняется). */
export function unknownActPlaceholders(content: string): string[] {
  const found = new Set<string>();
  for (const m of content.matchAll(PLACEHOLDER))
    if (!KNOWN.has(m[1] as string)) found.add(m[1] as string);
  return [...found];
}

export interface ActTable {
  header: string[];
  rows: string[][];
  numeric: number[];
}

/** Подстановка значений и разметка в блоки PDF; строки-маркеры заменяются таблицами. Пустое значение — «—». */
export function buildActBlocks(
  content: string,
  values: Partial<Record<TransferActPlaceholder, string | null | undefined>>,
  tables: { items: ActTable; transfers: ActTable },
  sample: boolean,
): DocumentBlock[] {
  const text = content.replace(PLACEHOLDER, (whole, key: string) => {
    if (!KNOWN.has(key)) return whole;
    const v = values[key as TransferActPlaceholder];
    if (v === undefined || v === null || v.trim() === '') return '—';
    // Управляющие символы (в т.ч. переводы строк) → пробел: значение не может создать новый блок/маркер.
    return v.replace(/\{\{|\}\}|\[\[|\]\]/g, '').replace(/[\p{Cc}\u2028\u2029]+/gu, ' ');
  });
  const blocks: DocumentBlock[] = [];
  if (sample) blocks.push({ kind: 'heading', text: TRANSFER_ACT_SAMPLE_MARK });
  for (const b of toBlocks(text)) {
    if (b.kind === 'paragraph' && b.text.trim() === TRANSFER_ACT_ITEMS_TABLE_MARKER)
      blocks.push({ kind: 'table', ...tables.items });
    else if (b.kind === 'paragraph' && b.text.trim() === TRANSFER_ACT_TRANSFERS_TABLE_MARKER)
      blocks.push({ kind: 'table', ...tables.transfers });
    else blocks.push(b);
  }
  return blocks;
}
