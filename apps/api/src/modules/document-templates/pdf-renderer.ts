import { createRequire } from 'node:module';
import path from 'node:path';
import type { DocumentBlock } from './template-renderer.js';

const require = createRequire(import.meta.url);

/** Минимальное описание API pdfmake 0.3 (серверная сборка), достаточное для генерации. */
interface PdfMake {
  setFonts(fonts: Record<string, Record<string, string>>): void;
  setUrlAccessPolicy(policy: (url: string) => boolean): void;
  setLocalAccessPolicy(policy: (path: string) => boolean): void;
  createPdf(doc: Record<string, unknown>): { getBuffer(): Promise<Buffer> };
}

let instance: PdfMake | null = null;

/**
 * pdfmake со шрифтом Roboto (кириллица). Доступ к сети запрещён, к файловой системе — только к
 * каталогу шрифтов: шаблон не может подтянуть внешний ресурс или локальный файл.
 */
function pdfmake(): PdfMake {
  if (instance) return instance;
  const pm = require('pdfmake') as PdfMake;
  const fontDir = path.join(
    path.dirname(require.resolve('pdfmake/package.json')),
    'fonts',
    'Roboto',
  );
  pm.setFonts({
    Roboto: {
      normal: path.join(fontDir, 'Roboto-Regular.ttf'),
      bold: path.join(fontDir, 'Roboto-Medium.ttf'),
      italics: path.join(fontDir, 'Roboto-Italic.ttf'),
      bolditalics: path.join(fontDir, 'Roboto-MediumItalic.ttf'),
    },
  });
  pm.setUrlAccessPolicy(() => false);
  pm.setLocalAccessPolicy((file) => path.resolve(file).startsWith(fontDir));
  instance = pm;
  return pm;
}

export interface PdfOptions {
  title: string;
  signatureLabel: string | null;
  /** Изображение печати (PNG/JPEG), если загружено уполномоченным сотрудником. */
  stamp: { buffer: Buffer; mime: string } | null;
  /** Подвал: версия шаблона и отметка о неутверждённой форме. */
  footer: string;
}

export async function renderPdf(blocks: DocumentBlock[], options: PdfOptions): Promise<Buffer> {
  const content: Record<string, unknown>[] = [];
  for (const block of blocks) {
    switch (block.kind) {
      case 'title':
        content.push({ text: block.text, style: 'title' });
        break;
      case 'heading':
        content.push({ text: block.text, style: 'heading' });
        break;
      case 'paragraph':
        content.push({ text: block.text, margin: [0, 0, 0, 4] });
        break;
      case 'space':
        content.push({ text: ' ', margin: [0, 0, 0, 2] });
        break;
      case 'signature':
        content.push({
          margin: [0, 18, 0, 6],
          columns: [
            { text: options.signatureLabel ?? 'Подпись', width: '*' },
            { text: '_________________  /  _________________', width: 'auto' },
          ],
        });
        break;
      case 'stamp':
        content.push(
          options.stamp
            ? {
                image: `data:${options.stamp.mime};base64,${options.stamp.buffer.toString('base64')}`,
                width: 110,
                margin: [0, 6, 0, 6],
              }
            : { text: 'М.П.', margin: [0, 10, 0, 6], color: '#666666' },
        );
        break;
    }
  }
  return pdfmake()
    .createPdf({
      info: { title: options.title, creator: 'IZUMRUD' },
      pageSize: 'A4',
      pageMargins: [56, 56, 56, 64],
      defaultStyle: { font: 'Roboto', fontSize: 11, lineHeight: 1.25 },
      styles: {
        title: { fontSize: 15, bold: true, alignment: 'center', margin: [0, 0, 0, 12] },
        heading: { fontSize: 12, bold: true, margin: [0, 8, 0, 6] },
      },
      content,
      footer: (current: number, total: number) => ({
        text: `${options.footer} · стр. ${current} из ${total}`,
        fontSize: 8,
        color: '#777777',
        margin: [56, 20, 56, 0],
      }),
    })
    .getBuffer();
}
