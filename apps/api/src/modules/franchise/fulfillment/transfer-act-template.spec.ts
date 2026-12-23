import { TRANSFER_ACT_SAMPLE_MARK } from '@izumrud/shared';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TRANSFER_ACT_CONTENT,
  buildActBlocks,
  unknownActPlaceholders,
} from './transfer-act-template.js';

const table = { header: ['a'], rows: [['1']], numeric: [] };
const tables = { items: table, transfers: { ...table, rows: [['2']] } };

describe('шаблон акта передачи', () => {
  it('образец содержит только известные подстановки и обе таблицы', () => {
    expect(unknownActPlaceholders(DEFAULT_TRANSFER_ACT_CONTENT)).toEqual([]);
    const blocks = buildActBlocks(
      DEFAULT_TRANSFER_ACT_CONTENT,
      { 'act.number': 'PA-000001' },
      tables,
      true,
    );
    expect(blocks.filter((b) => b.kind === 'table')).toHaveLength(2);
  });

  it('форма не утверждена — первой строкой видимая пометка; утверждена — пометки нет', () => {
    const sample = buildActBlocks('# Акт', {}, tables, true);
    expect(sample[0]).toEqual({ kind: 'heading', text: TRANSFER_ACT_SAMPLE_MARK });
    const official = buildActBlocks('# Акт', {}, tables, false);
    expect(JSON.stringify(official)).not.toContain(TRANSFER_ACT_SAMPLE_MARK);
  });

  it('пустые значения — прочерк; значения не могут породить новую подстановку или служебную строку', () => {
    const blocks = buildActBlocks(
      'Франчайзи: {{org.name}}; БИН: {{org.bin}}',
      { 'org.name': '{{evil}} [[таблица передач]]', 'org.bin': ' ' },
      tables,
      false,
    );
    expect(blocks).toEqual([
      { kind: 'paragraph', text: 'Франчайзи: evil таблица передач; БИН: —' },
    ]);
  });

  it('переводы строк и управляющие символы в значениях заменяются пробелом: новый блок/маркер создать нельзя', () => {
    const blocks = buildActBlocks(
      'Передал: {{transfers.senders}}',
      { 'transfers.senders': 'Иванов\r\n# Заголовок\n[[подпись]]\u0007\u2028конец' },
      tables,
      false,
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ kind: 'paragraph' });
    expect(JSON.stringify(blocks)).not.toMatch(/\\n|\\r|\\u0007|\\u2028/);
    expect(JSON.stringify(blocks)).toContain('Иванов # Заголовок подпись конец');
  });

  it('неизвестные подстановки выявляются', () => {
    expect(unknownActPlaceholders('{{org.name}} {{x.y}} {{child.fullName}}')).toEqual([
      'x.y',
      'child.fullName',
    ]);
  });
});
