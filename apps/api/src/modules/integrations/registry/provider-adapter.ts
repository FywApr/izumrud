import type { RegistryProvider } from '@izumrud/shared';
import { REGISTRY_PROVIDER_CATALOG } from '@izumrud/shared';

/**
 * Контракт адаптера провайдера для единого реестра (ТЗ 2.5.15; ADR-074). Реестр не заменяет порты
 * `CrmAdapter` и `BankAdapter`: он даёт общий статус, проверку и журнал. Если адаптера нет (нет
 * документации, доступов, тестового окружения) — `NOT_AVAILABLE`; успех никогда не имитируется.
 */
export type ProviderCheck =
  | { state: 'OK'; message: string }
  | { state: 'ERROR'; message: string }
  | { state: 'NOT_AVAILABLE'; message: string };

export interface ProviderAdapterContract {
  readonly provider: RegistryProvider;
  /** Реальный вызов провайдера. Адаптер не бросает: любой исход — `ProviderCheck`. */
  checkConnection(secrets: Record<string, string>, baseUrl: string | null): Promise<ProviderCheck>;
}

/** Адаптер-заглушка: реального вызова нет, поэтому честный ответ — «недоступно». */
export class UnavailableProviderAdapter implements ProviderAdapterContract {
  constructor(readonly provider: RegistryProvider) {}

  checkConnection(): Promise<ProviderCheck> {
    const info = REGISTRY_PROVIDER_CATALOG.find((p) => p.code === this.provider);
    return Promise.resolve({
      state: 'NOT_AVAILABLE',
      message: `Интеграция не подключена: ${info?.unavailableReason ?? 'адаптер не реализован'}`,
    });
  }
}

/** Ключи секретов и настроек: латиница/цифры/подчёркивание. */
export const REGISTRY_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
/** Несекретные настройки не должны хранить секреты (их место — шифрованное хранилище). */
export const SECRET_LIKE_KEY = /secret|token|passw|api_?key|private|credential|bearer/i;
