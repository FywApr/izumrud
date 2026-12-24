import { iinCheckDigit } from '../../src/modules/children-parents/shared/iin.js';
import { PiiCryptoService } from '../../src/modules/children-parents/shared/pii-crypto.service.js';
import type { TestApp } from './test-app.js';

let counter = 0;

/** Синтетический ИИН с корректной контрольной цифрой (не реальные данные), уникальный в процессе. */
export function nextTestIin(): string {
  for (;;) {
    counter += 1;
    const prefix = `1705145${String(counter).padStart(4, '0')}`;
    const control = iinCheckDigit(prefix.split('').map(Number));
    if (control !== null) return `${prefix}${control}`;
  }
}

/**
 * Записывает ребёнку тестовый ИИН напрямую (шифрование и HMAC как в приложении). Нужен тестам,
 * которые оформляют абонемент: с Доработок 17.12.2026 (К2) новое оформление требует ИИН.
 */
export async function giveIin(t: TestApp, childId: string): Promise<string | null> {
  const existing = await t.prisma.child.findUniqueOrThrow({
    where: { id: childId },
    select: { iinHash: true },
  });
  // Уже указанный тестом ИИН не затираем.
  if (existing.iinHash) return null;
  const iin = nextTestIin();
  const crypto = t.app.get(PiiCryptoService);
  const encrypted = crypto.encryptIin(iin);
  await t.prisma.child.update({
    where: { id: childId },
    data: {
      iinEncrypted: encrypted.ciphertext,
      iinKeyVersion: encrypted.keyVersion,
      iinHash: crypto.hashIin(iin),
    },
  });
  return iin;
}
