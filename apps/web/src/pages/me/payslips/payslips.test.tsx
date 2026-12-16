import type { CurrentUser, PayslipDetail, PayslipListItem } from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { ru } from '@/shared/i18n';
import { renderWithAuth, testUser } from '@/test/render';

const listMock = vi.fn();
const detailMock = vi.fn();
const pdfMock = vi.fn();
const managerPdfMock = vi.fn();
const statementMock = vi.fn();
const downloadMock = vi.fn();

vi.mock('@/shared/api/payroll-payouts-api', () => ({
  payrollPayoutsApi: {
    myPayslips: (...a: unknown[]) => listMock(...a),
    myPayslip: (...a: unknown[]) => detailMock(...a),
    myPayslipPdf: (...a: unknown[]) => pdfMock(...a),
    statementPayslipPdf: (...a: unknown[]) => managerPdfMock(...a),
    statementPayouts: vi.fn(),
    register: vi.fn(),
    reverse: vi.fn(),
    periodPayouts: vi.fn(),
    exportFile: vi.fn(),
  },
}));
vi.mock('@/shared/api/payroll-calc-api', () => ({
  payrollCalcApi: { statement: (...a: unknown[]) => statementMock(...a) },
}));
vi.mock('@/shared/api/care-api', async (orig) => ({
  ...(await orig<typeof import('@/shared/api/care-api')>()),
  downloadBlob: (...a: unknown[]) => downloadMock(...a),
}));

const P = ru.payPay.payslip;
const ID = '11111111-2222-4333-8444-555555555555';
const user = (permissions: string[]): CurrentUser => ({
  ...testUser,
  permissions: permissions as CurrentUser['permissions'],
});
const OWN = ['payroll.read.own'];

const item = (over: Partial<PayslipListItem> = {}): PayslipListItem => ({
  id: ID,
  month: '2026-11',
  payType: 'FIXED',
  accrued: '100000.00',
  taxes: '10000.00',
  net: '90000.00',
  paid: '0.00',
  remaining: '90000.00',
  payoutStatus: 'TO_PAY',
  periodStatus: 'APPROVED',
  ...over,
});

const fixedDetail = (over: Partial<PayslipDetail> = {}): PayslipDetail => ({
  ...item(),
  bonuses: '5000.00',
  deductions: '1000.00',
  employeeName: 'Тестовый Сотрудник',
  personnelNumber: 'E-1',
  positionName: 'Администратор',
  departmentName: null,
  lines: [
    {
      block: 'SALARY',
      label: 'Оклад',
      amount: '95000.00',
      quantity: null,
      ratePercent: null,
      status: 'OK',
      basis: {},
    },
    {
      block: 'EXTRA_PAY',
      label: 'Доплата за подмену',
      amount: '5000.00',
      quantity: null,
      ratePercent: null,
      status: 'OK',
      basis: {},
    },
    {
      block: 'DEDUCTION',
      label: 'Удержание за инвентарь',
      amount: '-1000.00',
      quantity: null,
      ratePercent: null,
      status: 'OK',
      basis: {},
    },
    {
      block: 'TAX',
      label: 'ИПН',
      amount: '-9000.00',
      quantity: null,
      ratePercent: null,
      status: 'OK',
      basis: {},
    },
  ],
  coach: null,
  comments: [
    { text: 'Отличная работа', authorName: 'Руководитель Тест', createdAt: '2026-12-02T05:00:00Z' },
  ],
  history: [],
  payouts: [],
  ...over,
});

const coachDetail = (): PayslipDetail =>
  fixedDetail({
    payType: 'PERCENT_OF_PAYMENTS',
    lines: [
      {
        block: 'MAIN_GROUPS',
        label: 'Основные группы',
        amount: '40000.00',
        quantity: '200000.00',
        ratePercent: '20.0000',
        status: 'OK',
        basis: {},
      },
    ],
    coach: {
      expectedIfAllPaid: '50000.00',
      actualBasis: '200000.00',
      debtShortfall: '10000.00',
      lessons: [{ kind: 'REGULAR', groupName: 'Группа А', count: 12 }],
      substitutions: [
        { role: 'SUBSTITUTE', lessonDate: '2026-11-10', amount: '3000.00', status: 'OK' },
      ],
      children: [
        { childName: 'Ребёнок Тест', attributedAmount: '20000.00', earnedAmount: '4000.00' },
      ],
    },
  });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Мой расчётный лист: список', () => {
  it('связан, листов нет — пустое состояние', async () => {
    listMock.mockResolvedValue({ linked: true, items: [] });
    renderWithAuth('/me/payslips', { user: user(OWN), status: 'authenticated' });
    expect(await screen.findByTestId('payslips-empty')).toHaveTextContent(P.empty);
    expect(screen.queryByTestId('payslips-not-linked')).toBeNull();
  });

  it('linked=false — отдельное состояние «Учётная запись не связана с сотрудником»', async () => {
    listMock.mockResolvedValue({ linked: false, items: [] });
    renderWithAuth('/me/payslips', { user: user(OWN), status: 'authenticated' });
    expect(await screen.findByTestId('payslips-not-linked')).toHaveTextContent(
      'Учётная запись не связана с сотрудником',
    );
    expect(screen.queryByTestId('payslips-empty')).toBeNull();
  });

  it('ошибка загрузки — состояние ошибки с повтором', async () => {
    listMock.mockRejectedValue(new ApiError(500, 'INTERNAL_ERROR', 'Сбой'));
    renderWithAuth('/me/payslips', { user: user(OWN), status: 'authenticated' });
    expect(await screen.findByText(P.loadFailed)).toBeInTheDocument();
  });

  it('список своих периодов со статусом выплаты и переходом к листу', async () => {
    listMock.mockResolvedValue({
      linked: true,
      items: [item({ payoutStatus: 'PAID', paid: '90000.00' })],
    });
    renderWithAuth('/me/payslips', { user: user(OWN), status: 'authenticated' });
    const link = await screen.findByRole('link', { name: /Открыть расчётный лист за Ноябрь 2026/ });
    expect(link).toHaveAttribute('href', `/me/payslips/${ID}`);
    expect(screen.getByText('Выплачено')).toBeInTheDocument();
  });

  it('без payroll.read.own страница недоступна', async () => {
    renderWithAuth('/me/payslips', { user: user([]), status: 'authenticated' });
    await waitFor(() => expect(listMock).not.toHaveBeenCalled());
  });
});

describe('Мой расчётный лист: детали', () => {
  it('фиксированная оплата: общий блок и разделы, без блока тренера', async () => {
    detailMock.mockResolvedValue(fixedDetail());
    renderWithAuth(`/me/payslips/${ID}`, { user: user(OWN), status: 'authenticated' });
    const totals = await screen.findByTestId('payslip-totals');
    expect(within(totals).getByText(P.bonuses).nextSibling).toHaveTextContent('5');
    expect(within(totals).getByText(P.deductions).nextSibling).toHaveTextContent('1');
    for (const label of [P.period, P.accrued, P.taxes, P.net, P.paid, P.remaining, P.status])
      expect(within(totals).getAllByText(label).length).toBeGreaterThan(0);
    expect(
      within(screen.getByTestId('payslip-section-bonuses')).getByText('Доплата за подмену'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('payslip-section-deductions')).getByText('Удержание за инвентарь'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('payslip-section-taxes')).getByText('ИПН'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('payslip-comments')).toHaveTextContent('Отличная работа');
    expect(screen.getByTestId('payslip-comments')).toHaveTextContent('Руководитель Тест');
    expect(screen.queryByTestId('payslip-coach')).toBeNull();
    expect(screen.queryByRole('link', { name: P.earningsBasis })).toBeNull();
  });

  it('тренер: занятия по видам и группам, замены, по детям, недополучено; ссылка на базу', async () => {
    detailMock.mockResolvedValue(coachDetail());
    renderWithAuth(`/me/payslips/${ID}`, {
      user: user([...OWN, 'payroll.attribution.read.own']),
      status: 'authenticated',
    });
    const coach = await screen.findByTestId('payslip-coach');
    expect(within(coach).getByText(P.shortfall)).toBeInTheDocument();
    expect(within(coach).getByText('Группа А')).toBeInTheDocument();
    expect(within(coach).getByText('Занятие группы')).toBeInTheDocument();
    expect(within(coach).getByText('12')).toBeInTheDocument();
    expect(within(coach).getByText(P.roles.SUBSTITUTE!)).toBeInTheDocument();
    expect(within(coach).getByText('Ребёнок Тест')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: P.earningsBasis })).toHaveAttribute(
      'href',
      '/me/earnings-basis',
    );
  });

  it('только свои данные: id из URL уходит лишь в /me/payslips/:id и /me/payslips/:id/pdf', async () => {
    const u = userEvent.setup();
    detailMock.mockResolvedValue(fixedDetail());
    pdfMock.mockResolvedValue({ blob: new Blob(['%PDF']), fileName: 'p.pdf' });
    renderWithAuth(`/me/payslips/${ID}`, { user: user(OWN), status: 'authenticated' });
    await u.click(await screen.findByRole('button', { name: P.pdf }));
    await waitFor(() => expect(downloadMock).toHaveBeenCalled());
    expect(detailMock).toHaveBeenCalledWith(ID);
    expect(pdfMock).toHaveBeenCalledWith(ID, '2026-11');
    expect(statementMock).not.toHaveBeenCalled();
    expect(managerPdfMock).not.toHaveBeenCalled();
  });

  it('чужой или неутверждённый лист (404) — «не найден»; некорректный id не запрашивается', async () => {
    detailMock.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Расчётный лист не найден'));
    const { unmount } = renderWithAuth(`/me/payslips/${ID}`, {
      user: user(OWN),
      status: 'authenticated',
    });
    expect(await screen.findByTestId('payslip-not-found')).toHaveTextContent(P.notFound);
    unmount();
    detailMock.mockClear();
    renderWithAuth('/me/payslips/not-a-uuid', { user: user(OWN), status: 'authenticated' });
    expect(await screen.findByText(P.notFound)).toBeInTheDocument();
    expect(detailMock).not.toHaveBeenCalled();
  });

  it('PDF: 409 «Шаблон не загружен» — понятное сообщение', async () => {
    const u = userEvent.setup();
    detailMock.mockResolvedValue(fixedDetail());
    pdfMock.mockRejectedValue(
      new ApiError(
        409,
        'TEMPLATE_NOT_UPLOADED',
        'Шаблон не загружен: «Расчётный лист». Загрузите шаблон.',
      ),
    );
    renderWithAuth(`/me/payslips/${ID}`, { user: user(OWN), status: 'authenticated' });
    await u.click(await screen.findByRole('button', { name: P.pdf }));
    const alert = await screen.findByTestId('payslip-template-missing');
    expect(alert).toHaveTextContent(P.templateMissingTitle);
    expect(alert).toHaveTextContent(P.templateMissingText);
  });
});
