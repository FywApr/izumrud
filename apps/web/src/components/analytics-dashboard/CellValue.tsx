import type { KpiCell, KpiUnit } from '@izumrud/shared';
import { StatusText } from './StatusText';
import { formatByUnit } from './kpi-format';

/** Ячейка таблицы: число (только при статусе OK) либо статус с причиной. */
export function CellValue({ cell, unit }: { cell: KpiCell; unit: KpiUnit }) {
  if (cell.status === 'OK' && cell.value !== null)
    return <span className="whitespace-nowrap tabular-nums">{formatByUnit(cell.value, unit)}</span>;
  return (
    <StatusText status={cell.status} questionId={cell.questionId} reason={cell.reason} compact />
  );
}
