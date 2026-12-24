import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { SuggestedDiscount } from '@izumrud/shared';
import { describe, expect, it, vi } from 'vitest';
import { DiscountFields } from './DiscountFields';
import { DiscountSuggestions } from './DiscountSuggestions';
import {
  discountComplete,
  discountMissing,
  discountServerErrors,
  optionSelected,
  optionToInput,
  suggestionOptions,
} from './discount';

vi.mock('@/shared/auth/auth-context', () => ({ useAuth: () => ({ can: () => true }) }));

describe('discountMissing', () => {
  it('возвращает незаполненные поля по виду скидки', () => {
    expect(discountMissing({ type: 'NONE' })).toEqual([]);
    expect(discountMissing({ type: 'LARGE_FAMILY' })).toEqual(['percent', 'validUntil']);
    expect(discountMissing({ type: 'OTHER', percent: '10' })).toEqual(['reason']);
    expect(discountComplete({ type: 'PROMO', percent: '10' })).toBe(true);
  });
});

describe('DiscountFields', () => {
  const wrap = (percent?: string) => (
    <QueryClientProvider client={new QueryClient()}>
      <DiscountFields
        value={{ type: 'PROMO', ...(percent ? { percent } : {}) }}
        onChange={() => undefined}
        childId={null}
        category={null}
      />
    </QueryClientProvider>
  );

  it('подсвечивает пустой процент и снимает ошибку после заполнения', () => {
    const { rerender } = render(wrap());
    const input = screen.getByLabelText('Процент скидки');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText(/Укажите процент скидки/)).toBeInTheDocument();
    rerender(wrap('10'));
    expect(screen.getByLabelText('Процент скидки')).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByText(/Укажите процент скидки/)).toBeNull();
  });
});

const profile: SuggestedDiscount = {
  source: 'PROFILE_BASIS',
  basisId: 'root1',
  type: 'LARGE_FAMILY',
  percent: '10.00',
  validUntil: '2027-09-01',
  relativeChild: null,
  reason: null,
  document: { id: 'd1', expiresAt: '2027-09-01' },
  missingFields: [],
};
const family: SuggestedDiscount = {
  source: 'FAMILY_AUTO',
  basisId: null,
  type: 'FAMILY',
  percent: null,
  validUntil: null,
  relativeChild: { id: 'c2', fullName: 'Брат Тестов' },
  relativeCandidates: [
    { id: 'c2', fullName: 'Брат Тестов' },
    { id: 'c3', fullName: 'Сестра Тестова' },
  ],
  reason: null,
  document: null,
  missingFields: ['percent'],
};

describe('discountServerErrors (С5)', () => {
  it('сопоставляет details discount.* полям формы и игнорирует прочие', () => {
    expect(
      discountServerErrors({
        details: [
          { field: 'discount.percent', messages: ['Неверный процент'] },
          { field: 'discount.type', messages: ['Нет удостоверения'] },
          { field: 'tariffId', messages: ['x'] },
        ],
      }),
    ).toEqual({ percent: 'Неверный процент', type: 'Нет удостоверения' });
    expect(discountServerErrors(null)).toEqual({});
  });
});

describe('предложенные скидки (С1–С3)', () => {
  it('«Семейная» раскрывается по брату/сестре, профиль подставляется без суммирования', () => {
    const options = suggestionOptions([profile, family]);
    expect(options.map((o) => o.key)).toEqual(['root1', 'family:c2', 'family:c3']);
    expect(optionToInput(options[0]!)).toEqual({
      type: 'LARGE_FAMILY',
      percent: '10',
      validUntil: '2027-09-01',
      basisId: 'root1',
    });
    expect(optionToInput(options[2]!)).toEqual({ type: 'FAMILY', relativeChildId: 'c3' });
    expect(optionSelected(options[2]!, { type: 'FAMILY', relativeChildId: 'c3' })).toBe(true);
    expect(optionSelected(options[1]!, { type: 'FAMILY', relativeChildId: 'c3' })).toBe(false);
  });

  it('карточки выбираются с клавиатуры, показывают подсказки о недоступных основаниях', () => {
    const onPick = vi.fn();
    render(
      <MemoryRouter>
        <DiscountSuggestions
          options={suggestionOptions([profile, family])}
          unavailable={[
            {
              basisId: 'root9',
              type: 'LARGE_FAMILY',
              code: 'DOCUMENT_MISSING',
              message: 'Нет действующего удостоверения',
            },
          ]}
          childId="c1"
          value={{ type: 'NONE' }}
          onPick={onPick}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Из профиля: Многодетная/)).toBeInTheDocument();
    expect(screen.getByText(/10%/)).toBeInTheDocument();
    expect(screen.getByText(/до 01.09.2027/)).toBeInTheDocument();
    expect(screen.getByText('Семейная — брат/сестра: Сестра Тестова')).toBeInTheDocument();
    expect(screen.getAllByText(/Нужно заполнить: процент скидки/)).toHaveLength(2);
    expect(
      screen.getByText(/применяется только одна скидка|действует только одна скидка/),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Загрузите удостоверение/ })).toHaveAttribute(
      'href',
      '/children/c1?tab=documents',
    );
    fireEvent.click(
      screen.getByRole('button', { name: /Семейная — брат\/сестра: Сестра Тестова/ }),
    );
    expect(onPick).toHaveBeenCalledWith({ type: 'FAMILY', relativeChildId: 'c3' });
  });

  it('DiscountFields показывает ошибку сервера у поля и помечает его невалидным', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DiscountFields
          value={{ type: 'PROMO', percent: '10' }}
          onChange={() => undefined}
          childId={null}
          category={null}
          serverErrors={{ percent: 'Процент выше допустимого' }}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByLabelText('Процент скидки')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Процент выше допустимого')).toBeInTheDocument();
  });
});
