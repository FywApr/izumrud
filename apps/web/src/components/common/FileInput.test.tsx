import type { ChangeEvent } from 'react';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { FileInput } from './FileInput';

const pdf = (name = 'check.pdf') => new File(['x'], name, { type: 'application/pdf' });

describe('FileInput', () => {
  it('показывает русские тексты и связывается с меткой', () => {
    render(
      <>
        <label htmlFor="f">Чек</label>
        <FileInput id="f" />
      </>,
    );
    expect(screen.getByLabelText('Чек')).toHaveAttribute('type', 'file');
    expect(screen.getByText('Выбрать файл')).toBeInTheDocument();
    expect(screen.getByText('Файл не выбран')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Убрать файл' })).toBeNull();
  });

  it('выбор файла: имя, onChange с FileList, прокидывание accept', async () => {
    const onChange = vi.fn();
    render(<FileInput id="f" accept="application/pdf" onChange={onChange} />);
    const input = document.getElementById('f') as HTMLInputElement;
    expect(input).toHaveAttribute('accept', 'application/pdf');
    await userEvent.upload(input, pdf());
    expect(screen.getByText('check.pdf')).toBeInTheDocument();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(
      (onChange.mock.calls[0]?.[0] as ChangeEvent<HTMLInputElement>).target.files?.[0]?.name,
    ).toBe('check.pdf');
  });

  it('несколько файлов', async () => {
    render(<FileInput id="f" multiple />);
    expect(screen.getByText('Выбрать файлы')).toBeInTheDocument();
    await userEvent.upload(document.getElementById('f') as HTMLInputElement, [
      pdf('a.pdf'),
      pdf('b.pdf'),
    ]);
    expect(screen.getByText(/Выбрано файлов: 2/)).toBeInTheDocument();
  });

  it('кнопка «×» очищает выбор и уведомляет onChange', async () => {
    const seen: number[] = [];
    render(<FileInput id="f" onChange={(e) => seen.push(e.target.files?.length ?? 0)} />);
    await userEvent.upload(document.getElementById('f') as HTMLInputElement, pdf());
    await userEvent.click(screen.getByRole('button', { name: 'Убрать файл' }));
    expect(screen.getByText('Файл не выбран')).toBeInTheDocument();
    expect((document.getElementById('f') as HTMLInputElement).files).toHaveLength(0);
    expect(seen).toEqual([1, 0]);
  });

  it('управляемое value: сброс родителем очищает подпись', async () => {
    function Host() {
      const [f, setF] = useState<File | null>(null);
      return (
        <>
          <FileInput id="f" value={f} onChange={(e) => setF(e.target.files?.[0] ?? null)} />
          <button onClick={() => setF(null)}>reset</button>
        </>
      );
    }
    render(<Host />);
    await userEvent.upload(document.getElementById('f') as HTMLInputElement, pdf());
    expect(screen.getByText('check.pdf')).toBeInTheDocument();
    await userEvent.click(screen.getByText('reset'));
    expect(screen.getByText('Файл не выбран')).toBeInTheDocument();
  });

  it('aria-атрибуты и disabled', () => {
    render(<FileInput id="f" disabled aria-invalid aria-describedby="hint" />);
    const input = document.getElementById('f') as HTMLInputElement;
    expect(input).toBeDisabled();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input.getAttribute('aria-describedby')).toContain('hint');
  });
});
