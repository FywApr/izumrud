import type { RetentionMetric } from '@izumrud/shared';
import { describe, expect, it } from 'vitest';
import { coachAttentionReasons, coachCertificateStatuses } from './coach-attention.js';

const retention = (percent: string | null, meetsTarget: boolean | null): RetentionMetric =>
  percent === null
    ? {
        status: 'NO_DATA',
        percent: null,
        numerator: null,
        denominator: null,
        targetPercent: '90.0',
        meetsTarget: null,
      }
    : {
        status: 'OK',
        percent,
        numerator: 1,
        denominator: 1,
        targetPercent: '90.0',
        meetsTarget,
      };

describe('coachAttentionReasons (ТЗ 2.3.9)', () => {
  it('нет замечаний — пустой список', () => {
    expect(
      coachAttentionReasons({
        retention: retention('95.0', true),
        certificates: ['VALID', 'VALID', 'VALID', 'VALID'],
        overdueTasks: 0,
      }),
    ).toEqual([]);
  });

  it('удержание: нет данных и ниже цели — разные причины', () => {
    expect(
      coachAttentionReasons({
        retention: retention(null, null),
        certificates: null,
        overdueTasks: null,
      }),
    ).toEqual(['RETENTION_NO_DATA']);
    expect(
      coachAttentionReasons({
        retention: retention('80.0', false),
        certificates: null,
        overdueTasks: null,
      }),
    ).toEqual(['RETENTION_BELOW_TARGET']);
  });

  it('справки и просроченные задачи; скрытые справки не дают причин', () => {
    expect(
      coachAttentionReasons({
        retention: retention('100.0', true),
        certificates: ['EXPIRED', 'EXPIRING', 'MISSING', 'VALID'],
        overdueTasks: 2,
      }),
    ).toEqual([
      'CERTIFICATE_EXPIRED',
      'CERTIFICATE_EXPIRING',
      'CERTIFICATE_MISSING',
      'TASKS_OVERDUE',
    ]);
    expect(
      coachAttentionReasons({
        retention: retention('100.0', true),
        certificates: null,
        overdueTasks: 0,
      }),
    ).toEqual([]);
  });
});

describe('coachCertificateStatuses (ТЗ 2.3.3)', () => {
  it('последний документ типа; отсутствующие — MISSING; порог «истекает» включительно', () => {
    const items = coachCertificateStatuses(
      [
        { type: 'TB_CERT', validUntil: '2026-12-31' },
        { type: 'TB_CERT', validUntil: '2026-01-01' },
        { type: 'PSYCHONEURO_CERT', validUntil: '2026-12-01' },
        { type: 'NARCO_CERT', validUntil: null },
        { type: 'MED_BOOK', validUntil: '2020-01-01' },
      ],
      '2026-12-01',
      30,
    );
    expect(items).toEqual([
      { type: 'PSYCHONEURO_CERT', status: 'EXPIRING', validUntil: '2026-12-01' },
      { type: 'TB_CERT', status: 'EXPIRING', validUntil: '2026-12-31' },
      { type: 'NARCO_CERT', status: 'VALID', validUntil: null },
      { type: 'NO_CRIMINAL_RECORD', status: 'MISSING', validUntil: null },
    ]);
    expect(
      coachCertificateStatuses(
        [{ type: 'TB_CERT', validUntil: '2026-11-30' }],
        '2026-12-01',
        30,
      )[1],
    ).toMatchObject({ status: 'EXPIRED' });
  });
});
