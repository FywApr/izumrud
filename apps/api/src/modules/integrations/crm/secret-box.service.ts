import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../../config/app-config.service.js';

const ALGORITHM = 'aes-256-gcm';
const CURRENT_KEY_VERSION = 1;

/**
 * Шифрование доступов CRM (ADR B12, по образцу ADR-015 для ИИН): AES-256-GCM, отдельный ключ
 * INTEGRATION_SECRET_KEY, AAD привязывает шифротекст к организации и провайдеру (подмена строки
 * между организациями не расшифруется). Открытые значения не логируются и не пишутся в аудит.
 */
@Injectable()
export class SecretBoxService {
  private readonly key: Buffer | null;

  constructor(config: AppConfig) {
    const raw = config.get('INTEGRATION_SECRET_KEY');
    this.key = raw ? Buffer.from(raw, 'base64') : null;
  }

  get available(): boolean {
    return this.key !== null;
  }

  encrypt(plain: string, context: string): { ciphertext: string; keyVersion: number } {
    if (!this.key) throw new Error('INTEGRATION_SECRET_KEY не задан');
    const iv = randomBytes(12);
    const cipher = createCipheriv(ALGORITHM, this.key, iv);
    cipher.setAAD(Buffer.from(`izumrud:crm:${context}`));
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return {
      ciphertext: [iv, cipher.getAuthTag(), data].map((p) => p.toString('base64')).join('.'),
      keyVersion: CURRENT_KEY_VERSION,
    };
  }

  decrypt(ciphertext: string, keyVersion: number, context: string): string {
    if (!this.key) throw new Error('INTEGRATION_SECRET_KEY не задан');
    if (keyVersion !== CURRENT_KEY_VERSION)
      throw new Error('Неизвестная версия ключа доступов CRM');
    const [iv, tag, data] = ciphertext.split('.').map((p) => Buffer.from(p, 'base64'));
    if (!iv || !tag || !data) throw new Error('Повреждённый шифротекст доступов CRM');
    const decipher = createDecipheriv(ALGORITHM, this.key, iv);
    decipher.setAAD(Buffer.from(`izumrud:crm:${context}`));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }
}
