import { Injectable } from '@nestjs/common';
import { IMAGE_MAX_SIDE_PX, IMAGE_TARGET_BYTES, MAX_UPLOAD_BYTES } from '@izumrud/shared';
import sharp, { type OutputInfo, type Sharp } from 'sharp';

export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp';
export type UploadMime = ImageMime | 'application/pdf';

/**
 * Назначение файла влияет на сжатие: фото допускает более сильное сжатие, а у сканов документов
 * важна читаемость мелкого текста (качество не ниже 80, PNG остаётся без потерь).
 */
export type UploadPurpose = 'photo' | 'document';

export interface ProcessedUpload {
  buffer: Buffer;
  mime: UploadMime;
  /** Файл изменён (поворот, уменьшение или сжатие). */
  processed: boolean;
  originalBytes: number;
  width: number | null;
  height: number | null;
}

const JPEG_QUALITY: Record<UploadPurpose, number[]> = {
  photo: [85, 78, 70, 62],
  // Ниже 80 мелкий текст скана заметно портится — дальше не сжимаем (ТЗ, раздел 3; Q-F1).
  document: [90, 85, 80],
};

/**
 * Обработка загружаемых изображений по ТЗ (раздел 3):
 *  - поворот по EXIF-ориентации (метаданные, включая геолокацию, удаляются);
 *  - уменьшение до 2000 px по длинной стороне без увеличения маленьких;
 *  - сжатие до целевых 2 МБ; если без потери читаемости не получается — сохраняется результат
 *    с минимально допустимым качеством в пределах лимита 20 МБ;
 *  - PDF (в т.ч. с электронной подписью) не перекодируется — байты сохраняются как есть.
 */
@Injectable()
export class ImageProcessingService {
  async process(
    buffer: Buffer,
    mime: UploadMime,
    purpose: UploadPurpose,
  ): Promise<ProcessedUpload> {
    const untouched: ProcessedUpload = {
      buffer,
      mime,
      processed: false,
      originalBytes: buffer.length,
      width: null,
      height: null,
    };
    if (mime === 'application/pdf') return untouched;

    const image = sharp(buffer, { failOn: 'error', limitInputPixels: 120_000_000 });
    const meta = await image.metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    // Ориентация 5–8 меняет местами ширину и высоту.
    const swapped = (meta.orientation ?? 1) >= 5;
    const [w, h] = swapped ? [height, width] : [width, height];
    const needsRotate = (meta.orientation ?? 1) > 1;
    const needsResize = Math.max(w, h) > IMAGE_MAX_SIDE_PX;
    const tooBig = buffer.length > IMAGE_TARGET_BYTES;
    if (!needsRotate && !needsResize && !tooBig) return { ...untouched, width: w, height: h };

    const base = () =>
      sharp(buffer, { failOn: 'error', limitInputPixels: 120_000_000 }).rotate().resize({
        width: IMAGE_MAX_SIDE_PX,
        height: IMAGE_MAX_SIDE_PX,
        fit: 'inside',
        withoutEnlargement: true,
      });

    let out: { data: Buffer; info: OutputInfo };
    let outMime: ImageMime = mime;
    if (mime === 'image/png') {
      out = await base()
        .png({ compressionLevel: 9, adaptiveFiltering: true })
        .toBuffer({ resolveWithObject: true });
      // Фото без прозрачности можно перевести в JPEG; скан документа остаётся PNG (без потерь).
      if (out.data.length > IMAGE_TARGET_BYTES && purpose === 'photo' && !meta.hasAlpha) {
        const jpeg = await this.encodeJpeg(base, purpose);
        if (jpeg.data.length < out.data.length) {
          out = jpeg;
          outMime = 'image/jpeg';
        }
      }
    } else if (mime === 'image/webp') {
      out = await this.encodeStepwise((q) => base().webp({ quality: q }), JPEG_QUALITY[purpose]);
    } else {
      out = await this.encodeJpeg(base, purpose);
    }

    if (out.data.length > MAX_UPLOAD_BYTES) {
      // Обработка не должна выводить файл за лимит хранения.
      return { ...untouched, width: w, height: h };
    }
    // Без поворота и уменьшения сохранять «сжатый» файл больше исходного нет смысла.
    if (!needsRotate && !needsResize && out.data.length >= buffer.length)
      return { ...untouched, width: w, height: h };
    return {
      buffer: out.data,
      mime: outMime,
      processed: true,
      originalBytes: buffer.length,
      width: out.info.width,
      height: out.info.height,
    };
  }

  private encodeJpeg(base: () => Sharp, purpose: UploadPurpose) {
    return this.encodeStepwise(
      (q) =>
        base().jpeg({
          quality: q,
          mozjpeg: true,
          chromaSubsampling: purpose === 'document' ? '4:4:4' : '4:2:0',
        }),
      JPEG_QUALITY[purpose],
    );
  }

  /** Понижает качество ступенями, пока результат не уложится в 2 МБ; не ниже последней ступени. */
  private async encodeStepwise(encode: (quality: number) => Sharp, qualities: number[]) {
    let result = await encode(qualities[0] as number).toBuffer({ resolveWithObject: true });
    for (const q of qualities.slice(1)) {
      if (result.data.length <= IMAGE_TARGET_BYTES) break;
      result = await encode(q).toBuffer({ resolveWithObject: true });
    }
    return result;
  }
}
