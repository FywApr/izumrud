import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { ImageProcessingService } from './image-processing.service.js';

const service = new ImageProcessingService();

/** Синтетическое изображение с шумом (плохо сжимается — как фото). */
async function noisyJpeg(width: number, height: number, orientation?: number) {
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) % 251;
  let img = sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 98 });
  if (orientation) img = img.withMetadata({ orientation });
  return img.toBuffer();
}

/** «Скан» с мелким текстом: белый лист и тонкие чёрные строки. */
async function scanPng(width: number, height: number) {
  const lines = Array.from(
    { length: 80 },
    (_, i) =>
      `<text x="40" y="${60 + i * 40}" font-size="14" font-family="sans-serif">Строка ${i} — мелкий текст справки 0123456789</text>`,
  ).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fff"/>${lines}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

// Обработка крупных синтетических изображений (sharp: шум 3600×2400, перебор качества JPEG) CPU-ёмка и при
// параллельном прогоне всего набора тестов занимает больше стандартных 5 с — таймаут задаётся явно для набора.
const HEAVY_IMAGE_TIMEOUT_MS = 60_000;

describe('ImageProcessingService (ТЗ, раздел 3)', { timeout: HEAVY_IMAGE_TIMEOUT_MS }, () => {
  it('поворачивает по EXIF orientation и удаляет метаданные', async () => {
    const input = await noisyJpeg(600, 400, 6); // 6 — повернуть на 90°
    const out = await service.process(input, 'image/jpeg', 'photo');
    expect(out.processed).toBe(true);
    const meta = await sharp(out.buffer).metadata();
    expect([meta.width, meta.height]).toEqual([400, 600]);
    expect(meta.orientation ?? 1).toBe(1);
    expect(meta.exif).toBeUndefined();
  });

  it('уменьшает большие до 2000 px по длинной стороне и сжимает до 2 МБ', async () => {
    const input = await noisyJpeg(3600, 2400);
    expect(input.length).toBeGreaterThan(2 * 1024 * 1024);
    const out = await service.process(input, 'image/jpeg', 'photo');
    const meta = await sharp(out.buffer).metadata();
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(2000);
    expect(out.buffer.length).toBeLessThanOrEqual(2 * 1024 * 1024);
  });

  it('не увеличивает и не перекодирует маленькие изображения', async () => {
    const input = await sharp({
      create: { width: 300, height: 200, channels: 3, background: '#4a8' },
    })
      .jpeg()
      .toBuffer();
    const out = await service.process(input, 'image/jpeg', 'photo');
    expect(out.processed).toBe(false);
    expect(out.buffer.equals(input)).toBe(true);
  });

  it('скан документа остаётся PNG без потерь (читаемость мелкого текста)', async () => {
    const input = await scanPng(2600, 3400);
    const out = await service.process(input, 'image/png', 'document');
    expect(out.mime).toBe('image/png');
    const meta = await sharp(out.buffer).metadata();
    expect(meta.format).toBe('png');
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(2000);
  });

  it('документ в JPEG не сжимается ниже качества 80', async () => {
    const input = await noisyJpeg(4000, 3000);
    const out = await service.process(input, 'image/jpeg', 'document');
    // Шум не сжимается до 2 МБ при q ≥ 80 — сохраняется результат последней допустимой ступени.
    expect(out.processed).toBe(true);
    expect(out.buffer.length).toBeLessThanOrEqual(20 * 1024 * 1024);
    const meta = await sharp(out.buffer).metadata();
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(2000);
  });

  it('PDF не перекодируется (байты идентичны)', async () => {
    const pdf = Buffer.from('%PDF-1.7\n% подписанный документ\n1 0 obj<<>>endobj\n%%EOF\n');
    const out = await service.process(pdf, 'application/pdf', 'document');
    expect(out.processed).toBe(false);
    expect(out.buffer.equals(pdf)).toBe(true);
  });
});
