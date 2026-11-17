import type { ChildIntegrations, IntegrationData, IntegrationModule } from '@izumrud/shared';

/**
 * Контракт интеграции с модулями, которые ещё не реализованы. Отсутствие данных выражается
 * статусом NOT_CONNECTED (а не нулём или пустым списком), чтобы интерфейс не выдавал
 * «0 ₸» или «нет услуг» за подтверждённый факт.
 *
 * При подключении модуля 2 «Зачисление и услуги» (и далее «Финансы», «Посещаемость») провайдер
 * возвращает { status: 'AVAILABLE', data } — см. docs/modules/children-parents.md.
 */
export function notConnected<T>(module: IntegrationModule): IntegrationData<T> {
  return { status: 'NOT_CONNECTED', module };
}

export function childIntegrationsNotConnected(): ChildIntegrations {
  return {
    services: notConnected('enrollments'),
    groups: notConnected('groups'),
    coaches: notConnected('groups'),
    finance: notConnected('finance'),
    attendance: notConnected('attendance'),
    nextLesson: notConnected('schedule'),
  };
}
