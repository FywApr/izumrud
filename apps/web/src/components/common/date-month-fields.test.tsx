import { zodResolver } from '@hookform/resolvers/zod';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ControlledDateField } from './ControlledDateMonth';
import { DateField } from './DateField';
import { DateTimeField } from './DateTimeField';
import { FormField } from './FormField';
import { isoToRu, maskDateInput, ruToIso } from './date-utils';
import { MonthField } from './MonthField';
import { formatMonthRu } from './month-utils';

describe('русские поля даты и месяца', () => {
  it('преобразует ISO в ДД.ММ.ГГГГ и обратно, отбрасывая несуществующие даты', () => {
    expect(isoToRu('2026-12-18')).toBe('18.12.2026');
    expect(ruToIso('18.12.2026')).toBe('2026-12-18');
    expect(ruToIso('31.02.2026')).toBeNull();
    expect(ruToIso('abc')).toBeNull();
  });

  it('месяц выводится по-русски', () => {
    expect(formatMonthRu('2026-12')).toBe('декабрь 2026');
    expect(formatMonthRu('2026-11-01')).toBe('ноябрь 2026');
  });

  it('DateField применяет только корректную дату', () => {
    const seen: string[] = [];
    function Host() {
      const [v, setV] = useState('2026-12-01');
      return (
        <DateField
          id="d"
          value={v}
          onChange={(iso) => {
            seen.push(iso);
            setV(iso);
          }}
        />
      );
    }
    render(<Host />);
    const input = screen.getByDisplayValue('01.12.2026');
    fireEvent.change(input, { target: { value: '45.13.2026' } });
    // Несуществующая дата не теряется: текст остаётся, значение формы сбрасывается, показана ошибка.
    expect(seen).toEqual(['']);
    expect(input).toHaveValue('45.13.2026');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Такой даты нет в календаре');
    expect(input.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id);
    fireEvent.change(input, { target: { value: '15.12.2026' } });
    expect(seen).toEqual(['', '2026-12-15']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('MonthField показывает русские названия и меняет месяц', () => {
    const seen: string[] = [];
    render(<MonthField label="Месяц отчёта" value="2026-12" onChange={(v) => seen.push(v)} />);
    expect(screen.getByRole('option', { name: 'декабрь' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Месяц отчёта: месяц'), { target: { value: '3' } });
    expect(seen).toEqual(['2026-03']);
  });

  it('ruToIso понимает 8 цифр подряд и ISO-вставку', () => {
    expect(ruToIso('18122026')).toBe('2026-12-18');
    expect(ruToIso('2026-12-18')).toBe('2026-12-18');
    expect(ruToIso('2026.12.18')).toBe('2026-12-18');
    expect(ruToIso('1.2.2026')).toBe('2026-02-01');
    expect(ruToIso('32122026')).toBeNull();
  });

  it('маска сама ставит точки и не мешает удалению', () => {
    expect(maskDateInput('18', '1')).toBe('18.');
    expect(maskDateInput('181', '18.')).toBe('18.1');
    expect(maskDateInput('18.122', '18.12')).toBe('18.12.2');
    expect(maskDateInput('18122026', '')).toBe('18.12.2026');
    expect(maskDateInput('18.', '18.1')).toBe('18');
    expect(maskDateInput('2026-12-18', '')).toBe('18.12.2026');
  });

  function Host({ min, max, start = '' }: { min?: string; max?: string; start?: string }) {
    const [v, setV] = useState(start);
    return (
      <>
        <DateField id="d" aria-label="Дата" value={v} min={min} max={max} onChange={setV} />
        <output data-testid="committed">{v}</output>
      </>
    );
  }

  it('при наборе цифр подставляет точки и применяет дату', async () => {
    const user = userEvent.setup();
    render(<Host />);
    const input = screen.getByLabelText('Дата');
    await user.type(input, '18122026');
    expect(input).toHaveValue('18.12.2026');
    expect(screen.getByTestId('committed')).toHaveTextContent('2026-12-18');
  });

  it('вставка ISO превращается в ДД.ММ.ГГГГ', async () => {
    const user = userEvent.setup();
    render(<Host />);
    const input = screen.getByLabelText('Дата');
    await user.click(input);
    await user.paste('2026-03-09');
    expect(input).toHaveValue('09.03.2026');
    expect(screen.getByTestId('committed')).toHaveTextContent('2026-03-09');
  });

  it('неполный ввод не стирается при потере фокуса и показывает формат', async () => {
    const user = userEvent.setup();
    render(<Host start="2026-12-01" />);
    const input = screen.getByLabelText('Дата');
    await user.clear(input);
    await user.type(input, '12.0');
    await user.tab(); // кнопка календаря
    await user.tab(); // фокус ушёл из поля
    expect(input).toHaveValue('12.0');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Введите дату в формате ДД.ММ.ГГГГ');
    // Старая дата не остаётся «в силе» втихую.
    expect(screen.getByTestId('committed')).toHaveTextContent('');
  });

  it('вне диапазона показывает текст «Не раньше / Не позже»', () => {
    const { unmount } = render(<Host start="2026-01-01" min="2026-02-01" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Не раньше 01.02.2026');
    unmount();
    render(<Host start="2026-12-31" max="2026-12-20" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Не позже 20.12.2026');
  });

  it('календарь выбирает дату, закрывается и возвращает фокус в поле', async () => {
    const user = userEvent.setup();
    render(<Host start="2026-12-10" max="2026-12-20" />);
    await user.click(screen.getByRole('button', { name: 'Открыть календарь' }));
    const day = await screen.findByRole('button', { name: /15 декабря 2026/ });
    await user.click(day);
    expect(screen.getByLabelText('Дата')).toHaveValue('15.12.2026');
    expect(screen.getByTestId('committed')).toHaveTextContent('2026-12-15');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByLabelText('Дата')).toHaveFocus();
  });

  it('в календаре дни вне min/max недоступны', async () => {
    const user = userEvent.setup();
    render(<Host start="2026-12-10" max="2026-12-20" />);
    await user.click(screen.getByRole('button', { name: 'Открыть календарь' }));
    const late = await screen.findByRole('button', { name: /25 декабря 2026/ });
    expect(late).toBeDisabled();
  });

  describe('React Hook Form', () => {
    const schema = z.object({
      birth: z
        .string()
        .min(1, 'Укажите дату')
        .regex(/^\d{4}-\d{2}-\d{2}$/, 'Укажите дату'),
    });
    function FormHost({ onSubmit }: { onSubmit: (v: unknown) => void }) {
      const { control, handleSubmit, formState } = useForm({
        resolver: zodResolver(schema),
        defaultValues: { birth: '' },
      });
      return (
        <form onSubmit={handleSubmit(onSubmit)}>
          <FormField label="Дата рождения" error={formState.errors.birth}>
            <ControlledDateField control={control} name="birth" />
          </FormField>
          <button type="submit">Сохранить</button>
        </form>
      );
    }

    it('текст-мусор блокирует отправку и показывает ошибку даты, а не «Укажите дату»', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      render(<FormHost onSubmit={onSubmit} />);
      await user.type(screen.getByLabelText('Дата рождения'), '31.02.2026');
      await user.click(screen.getByRole('button', { name: 'Сохранить' }));
      expect(onSubmit).not.toHaveBeenCalled();
      const alerts = screen.getAllByRole('alert');
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toHaveTextContent('Такой даты нет в календаре');
      expect(screen.getByLabelText('Дата рождения')).toHaveValue('31.02.2026');
    });

    it('пустое поле даёт ошибку схемы, корректная дата отправляется', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      render(<FormHost onSubmit={onSubmit} />);
      await user.click(screen.getByRole('button', { name: 'Сохранить' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Укажите дату');
      await user.type(screen.getByLabelText('Дата рождения'), '09032020');
      await user.click(screen.getByRole('button', { name: 'Сохранить' }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalled());
      expect(onSubmit.mock.calls[0]?.[0]).toEqual({ birth: '2020-03-09' });
    });
  });

  it('MonthField с allowEmpty: при «—» год пустой и недоступен', () => {
    const seen: string[] = [];
    render(<MonthField label="Период" value="" allowEmpty onChange={(v) => seen.push(v)} />);
    const year = screen.getByLabelText('Период: год');
    expect(year).toBeDisabled();
    expect(year).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Период: месяц'), { target: { value: '5' } });
    expect(seen[0]).toMatch(/^\d{4}-05$/);
  });

  it('DateTimeField собирает ГГГГ-ММ-ДДTЧЧ:ММ из даты и времени', async () => {
    const user = userEvent.setup();
    const seen: string[] = [];
    function TimeHost() {
      const [v, setV] = useState('');
      return (
        <DateTimeField
          id="dt"
          value={v}
          timeLabel="Начало: время"
          onChange={(x) => {
            seen.push(x);
            setV(x);
          }}
        />
      );
    }
    render(<TimeHost />);
    await user.type(document.getElementById('dt') as HTMLInputElement, '16122026');
    expect(seen).toEqual([]);
    fireEvent.change(screen.getByLabelText('Начало: время'), { target: { value: '09:30' } });
    expect(seen).toEqual(['2026-12-16T09:30']);
  });
});
