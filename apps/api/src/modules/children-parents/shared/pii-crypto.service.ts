import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../../config/app-config.service.js';

const ALGORITHM = 'aes-256-gcm';
const CURRENT_KEY_VERSION = 1;
const IIN_AAD = Buffer.from('izumrud:child:iin');

export interface EncryptedValue {
  ciphertext: string;
  keyVersion: number;
}

/**
 * Защита ИИН на уровне приложения (ADR-015):
 *  - хранится только шифротекст AES-256-GCM (ключ PII_ENCRYPTION_KEY, версия ключа в записи);
 *  - для поиска и уникальности — HMAC-SHA256 (ключ PII_HMAC_KEY), открытый ИИН не нужен.
 * Открытое значение никогда не логируется и не пишется в аудит.
 */
@Injectable()
export class PiiCryptoService {
  private readonly encryptionKey: Buffer;
  private readonly hmacKey: Buffer;

  constructor(config: AppConfig) {
    this.encryptionKey = Buffer.from(config.get('PII_ENCRYPTION_KEY'), 'base64');
    this.hmacKey = Buffer.from(config.get('PII_HMAC_KEY'), 'base64');
  }

  encryptIin(iin: string): EncryptedValue {
    const iv = randomBytes(12);
    const cipher = createCipheriv(ALGORITHM, this.encryptionKey, iv);
    cipher.setAAD(IIN_AAD);
    const encrypted = Buffer.concat([cipher.update(iin, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      ciphertext: [iv, tag, encrypted].map((part) => part.toString('base64')).join('.'),
      keyVersion: CURRENT_KEY_VERSION,
    };
  }

  decryptIin(ciphertext: string, keyVersion: number): string {
    if (keyVersion !== CURRENT_KEY_VERSION) {
      throw new Error(`Неизвестная версия ключа ПДн: ${keyVersion}`);
    }
    const [iv, tag, data] = ciphertext.split('.').map((part) => Buffer.from(part, 'base64'));
    if (!iv || !tag || !data) throw new Error('Повреждённый шифротекст');
    const decipher = createDecipheriv(ALGORITHM, this.encryptionKey, iv);
    decipher.setAAD(IIN_AAD);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }

  hashIin(iin: string): string {
    return createHmac('sha256', this.hmacKey).update(`iin:${iin}`, 'utf8').digest('hex');
  }
}
