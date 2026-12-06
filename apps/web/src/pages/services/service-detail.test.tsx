import type { ServiceDetail } from '@izumrud/shared';
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithAuth, testUser } from '@/test/render';

const getMock = vi.fn();

vi.mock('@/shared/api/enrollments-api', () => ({
  servicesApi: {
    get: (...a: unknown[]) => getMock(...a),
    history: vi.fn().mockResolvedValue([]),
    calendarMismatch: vi.fn(),
  },
  enrollmentsApi: {},
  tariffsApi: {},
  catalogApi: {},
}));
vi.mock('@/shared/api/finance-api', () => ({ financeApi: {} }));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: {},
  authApi: {},
}));

const condition = {
  id: 'cond1',
  version: 1,
  kind: 'INITIAL',
  validFrom: '2026-12-01',
  validTo: null,
  branch: { id: 'b1', name: 'Тестовый филиал' },
  group: { id: 'g1', name: 'Группа Вт/Чт' },
  coach: { id: 'k1', fullName: 'Тренер Тестовый' },
  tariff: { id: 't1' },
  tariffSnapshot: { name: 'Групповой 2 раза', lessonDurationMinutes: 60, lessonsPerWeek: 2 },
  coachCategory: null,
  durationMonths: 2,
  slots: [
    {
      slotId: 's1',
      dayOfWeek: 1,
      startMinute: 1020,
      endMinute: 1110,
      childStartMinute: 1050,
      childEndMinute: 1110,
    },
    {
      slotId: 's2',
      dayOfWeek: 3,
      startMinute: 1020,
      endMinute: 1110,
      childStartMinute: 1020,
      childEndMinute: 1080,
    },
  ],
  paymentType: 'VOUCHER_WITH_SURCHARGE',
  surchargeOption: { id: 'so1', name: 'Доплата 5 000', amount: '5000.00' },
  currency: 'KZT',
  basePrice: '30000.00',
  discountType: 'NONE',
  discountPercent: '0',
  discountAmount: '0.00',
  discountValidUntil: null,
  finalPrice: '30000.00',
  voucherFundingAmount: '25000.00',
  parentAmount: '5000.00',
  createdBy: null,
  createdAt: '2026-12-01T00:00:00Z',
  reason: null,
};

const service = {
  id: 'svc1',
  childId: 'c1',
  status: 'ACTIVE',
  category: 'GROUP',
  tariff: { id: 't1', name: 'Групповой 2 раза' },
  branch: { id: 'b1', name: 'Тестовый филиал' },
  group: { id: 'g1', name: 'Группа Вт/Чт' },
  coach: { id: 'k1', fullName: 'Тренер Тестовый' },
  startDate: '2026-12-01',
  plannedEndDate: '2027-01-31',
  endedOn: null,
  endReason: null,
  saleType: 'FIRST_SALE',
  paymentType: 'VOUCHER_WITH_SURCHARGE',
  saleResponsibleAdmin: null,
  current: condition,
  openChangeRequestId: null,
  organizationId: 'o1',
  child: { id: 'c1', fullName: 'Тестова Алина', status: 'ACTIVE' },
  voucherApplicationNumber: 'ЗВ-1',
  voucherInfo: {
    paymentType: 'VOUCHER_WITH_SURCHARGE',
    applicationNumber: 'ЗВ-1',
    createdAt: '2026-12-01T05:00:00Z',
    surchargeAmount: '5000.00',
    surchargeOptionName: 'Доплата 5 000',
    fundingAmount: '25000.00',
  },
  comment: null,
  endComment: null,
  createdBy: null,
  createdAt: '2026-12-01T00:00:00Z',
  conditions: [condition],
  transfers: [],
  changeRequests: [],
  sale: null,
  abilities: { change: false, transfer: false, end: false },
} as unknown as ServiceDetail;

const user = { ...testUser, permissions: ['services.read'] as typeof testUser.permissions };

describe('Карточка услуги', () => {
  beforeEach(() => getMock.mockReset().mockResolvedValue(service));

  it('дни показываются со временем ребёнка, тип оплаты и информация по ваучеру', async () => {
    renderWithAuth('/services/svc1', { status: 'authenticated', user });
    expect(await screen.findByTestId('service-days')).toHaveTextContent(
      'Пн 17:30–18:30, Ср 17:00–18:00',
    );
    expect(screen.getAllByText('Ваучер с доплатой').length).toBeGreaterThan(0);
    const info = screen.getByTestId('voucher-info');
    expect(within(info).getByText('ЗВ-1')).toBeInTheDocument();
    expect(within(info).getByText(/Доплата 5 000/)).toBeInTheDocument();
    expect(within(info).getByText('Номер заявки')).toBeInTheDocument();
  });

  it('карточка без ваучера не показывает блок «Информация по ваучеру»', async () => {
    getMock.mockResolvedValue({
      ...service,
      paymentType: 'REGULAR',
      voucherInfo: null,
      voucherApplicationNumber: null,
    });
    renderWithAuth('/services/svc1', { status: 'authenticated', user });
    await screen.findByTestId('service-days');
    expect(screen.queryByTestId('voucher-info')).toBeNull();
  });
});
