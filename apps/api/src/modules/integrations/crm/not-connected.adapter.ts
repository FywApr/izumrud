import {
  NOT_CONNECTED_MESSAGE,
  type CrmAdapter,
  type CrmLeadLookup,
  type CrmOutcome,
} from './crm-adapter.js';

/**
 * Адаптер по умолчанию (ADR-016, B12): доступов к CRM нет — каждое действие возвращает
 * NOT_CONNECTED. Никогда не сообщает «отправлено» и не обращается к сети.
 */
export class NotConnectedCrmAdapter implements CrmAdapter {
  readonly provider = null;

  constructor(private readonly message: string = NOT_CONNECTED_MESSAGE) {}

  private result(): Promise<CrmOutcome> {
    return Promise.resolve({ outcome: 'NOT_CONNECTED', message: this.message });
  }

  checkConnection() {
    return this.result();
  }
  pushEvent() {
    return this.result();
  }
  initiateCall() {
    return this.result();
  }
  sendMessage() {
    return this.result();
  }
  fetchLead(): Promise<CrmLeadLookup> {
    return Promise.resolve({ outcome: 'NOT_CONNECTED', message: this.message });
  }
}
