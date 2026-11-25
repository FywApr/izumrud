import { describe, expect, it } from 'vitest';
import { renderPdf } from './pdf-renderer.js';
import { renderTemplate, toBlocks, unknownPlaceholders } from './template-renderer.js';

describe('шаблоны документов (ТЗ 2.1.30)', () => {
  it('подставляет только разрешённые плейсхолдеры', () => {
    const { text, missing } = renderTemplate(
      '# Заявление\nРебёнок: {{child.fullName}}, {{ child.birthDate }}\nФилиал: {{branch.address}}',
      { 'child.fullName': 'Тестова Алина', 'child.birthDate': '10.04.2018' },
    );
    expect(text).toBe('# Заявление\nРебёнок: Тестова Алина, 10.04.2018\nФилиал: —');
    expect(missing).toEqual(['branch.address']);
  });

  it('неизвестные ключи и выражения не выполняются и выявляются при сохранении', () => {
    const content = 'Сумма: {{constructor.constructor}} {{ 1 + 1 }} ${process.env.SECRET}';
    expect(unknownPlaceholders(content)).toEqual(['constructor.constructor']);
    expect(renderTemplate(content, {}).text).toBe(content);
  });

  it('значение не может внедрить плейсхолдер или служебную строку', () => {
    const { text } = renderTemplate('{{basis}}', { basis: '{{child.code}} [[печать]]' });
    expect(text).toBe('child.code печать');
  });

  it('разметка: заголовки, подпись, печать', () => {
    expect(
      toBlocks('# Приказ\n## Основание\nтекст\n\n[[подпись]]\n[[печать]]').map((b) => b.kind),
    ).toEqual(['title', 'heading', 'paragraph', 'space', 'signature', 'stamp']);
  });

  it('формирует PDF с кириллицей', async () => {
    const pdf = await renderPdf(toBlocks('# Докладная\nОписание события: тест'), {
      title: 'Докладная',
      signatureLabel: 'Администратор',
      stamp: null,
      footer: 'Шаблон «Докладная», версия 1',
    });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
  });
});
