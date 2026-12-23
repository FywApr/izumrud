import {
  CRM_EVENT_KIND_LABELS,
  REGISTRY_PROVIDER_CATALOG,
  type CrmEventKind,
} from '@izumrud/shared';
import type { Messages } from '@/shared/i18n';

/** Русские подписи технических значений реестра; неизвестное значение показывается как есть. */
export const providerLabel = (code: string): string =>
  REGISTRY_PROVIDER_CATALOG.find((p) => p.code === code)?.label ?? code;

export const logActionLabel = (code: string, m: Messages): string =>
  m.reg.enums.actions[code] ?? code;

export const logStatusLabel = (code: string, m: Messages): string =>
  m.reg.enums.statuses[code] ?? code;

export const queueLabel = (name: string, m: Messages): string => m.reg.enums.queues[name] ?? name;

export const eventKindLabel = (kind: string): string =>
  CRM_EVENT_KIND_LABELS[kind as CrmEventKind] ?? kind;
