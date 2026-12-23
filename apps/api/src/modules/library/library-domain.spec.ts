import { describe, expect, it } from 'vitest';
import {
  audiencesOfAssignments,
  isMp4,
  isVisibleToAudiences,
  mimeAllowedForKind,
  validateExternalUrl,
} from './library-domain.js';

describe('library-domain', () => {
  it('аудитории по ролям и типу организации', () => {
    const a = audiencesOfAssignments([
      { roleCode: 'coach', organizationType: 'OWN' },
      { roleCode: 'administrator', organizationType: 'FRANCHISE' },
      { roleCode: 'custom', organizationType: null },
    ]);
    expect([...a].sort()).toEqual(['ADMINS', 'COACHES', 'FRANCHISEES']);
  });
  it('пустая аудитория материала видна всем, иначе нужно пересечение; управляющий видит всё', () => {
    expect(isVisibleToAudiences([], new Set(), false)).toBe(true);
    expect(isVisibleToAudiences(['COACHES'], new Set(['ADMINS']), false)).toBe(false);
    expect(isVisibleToAudiences(['COACHES'], new Set(['COACHES']), false)).toBe(true);
    expect(isVisibleToAudiences(['COACHES'], new Set(), true)).toBe(true);
  });
  it('внешняя ссылка: только https, без IP/логина/внутренних имён', () => {
    expect(validateExternalUrl('https://video.example.com/watch?v=1')).toBeNull();
    expect(validateExternalUrl('http://video.example.com/x')).not.toBeNull();
    expect(validateExternalUrl('https://user:pw@video.example.com/x')).not.toBeNull();
    expect(validateExternalUrl('https://127.0.0.1/x')).not.toBeNull();
    expect(validateExternalUrl('https://localhost/x')).not.toBeNull();
    expect(validateExternalUrl('https://intranet/x')).not.toBeNull();
    expect(validateExternalUrl('javascript:alert(1)')).not.toBeNull();
  });
  it('MP4 по сигнатуре и вид материала', () => {
    const box = (type: string, size: number) => {
      const b = Buffer.alloc(size);
      b.writeUInt32BE(size, 0);
      b.write(type, 4, 'latin1');
      return b;
    };
    const mp4 = Buffer.concat([box('ftyp', 24), box('moov', 16)]);
    expect(isMp4(mp4)).toBe(true);
    expect(isMp4(Buffer.concat([box('ftyp', 24), box('free', 8), box('mdat', 32)]))).toBe(true);
    // Только ftyp без moov/mdat, ftyp не первым, битые размеры — отказ.
    expect(isMp4(box('ftyp', 24))).toBe(false);
    expect(isMp4(Buffer.concat([box('moov', 16), box('ftyp', 24)]))).toBe(false);
    expect(
      isMp4(Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(8)])),
    ).toBe(false);
    const bad = Buffer.concat([box('ftyp', 24), box('moov', 16)]);
    bad.writeUInt32BE(4, 24); // размер бокса меньше заголовка
    expect(isMp4(bad)).toBe(false);
    expect(isMp4(Buffer.alloc(0))).toBe(false);
    expect(isMp4(Buffer.from('%PDF-1.4 xxxxxxx'))).toBe(false);
    expect(mimeAllowedForKind('VIDEO', 'video/mp4')).toBe(true);
    expect(mimeAllowedForKind('PDF', 'video/mp4')).toBe(false);
  });
});
