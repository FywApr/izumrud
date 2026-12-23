import { useTable } from '@tanstack/react-table';
import type { ReactNode } from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';
import { LoadingSkeleton } from './LoadingSkeleton';

import { dataTableFeatures, type DataTableColumn } from './data-table-features';

export type { DataTableColumn } from './data-table-features';

interface DataTableProps<TData extends object> {
  columns: DataTableColumn<TData>[];
  data: TData[] | undefined;
  getRowId?: (row: TData) => string;
  isLoading?: boolean;
  error?: { message?: string; requestId?: string } | null;
  onRetry?: () => void;
  emptyTitle: string;
  emptyDescription?: ReactNode;
  caption?: string;
  className?: string;
  /** Подвал внутри карточки таблицы (например, пагинация), как в макетах ТЗ. */
  footer?: ReactNode;
  /** Доп. классы ячеек колонки по её id (адаптивное скрытие, закрепление). */
  columnClassName?: Partial<Record<string, string>>;
  /** Доп. классы строки (например, подсветка просроченных). */
  rowClassName?: (row: TData) => string | undefined;
}

const EMPTY: never[] = [];

/**
 * Таблица данных на TanStack Table v9 + shadcn/ui. На узких экранах прокручивается
 * горизонтально внутри карточки — сама страница горизонтально не прокручивается.
 */
export function DataTable<TData extends object>({
  columns,
  data,
  getRowId,
  isLoading,
  error,
  onRetry,
  emptyTitle,
  emptyDescription,
  caption,
  className,
  footer,
  columnClassName,
  rowClassName,
}: DataTableProps<TData>) {
  const table = useTable({
    features: dataTableFeatures,
    columns,
    data: data ?? (EMPTY as TData[]),
    ...(getRowId ? { getRowId: (row: TData) => getRowId(row) } : {}),
  });

  if (isLoading) return <LoadingSkeleton variant="table" />;
  if (error)
    return <ErrorState description={error.message} requestId={error.requestId} onRetry={onRetry} />;
  if (!data || data.length === 0)
    return <EmptyState title={emptyTitle} description={emptyDescription} />;

  return (
    <div className={cn('surface overflow-hidden', className)}>
      <Table>
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <TableHeader className="bg-muted/50">
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id} className="hover:bg-transparent">
              {group.headers.map((header) => (
                <TableHead
                  key={header.id}
                  className={cn(
                    'h-11 px-2 text-[13px] font-medium whitespace-nowrap text-muted-foreground first:pl-4 last:pr-4',
                    columnClassName?.[header.column.id],
                  )}
                >
                  {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.map((row) => (
            <TableRow
              key={row.id}
              className={cn('border-border/60 hover:bg-accent/30', rowClassName?.(row.original))}
            >
              {row.getAllCells().map((cell) => (
                <TableCell
                  key={cell.id}
                  className={cn(
                    'px-2 py-2.5 align-middle text-[13px] whitespace-normal first:pl-4 last:pr-4',
                    columnClassName?.[cell.column.id],
                  )}
                >
                  <table.FlexRender cell={cell} />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {footer ? <div className="border-t border-border/60 px-5 py-3">{footer}</div> : null}
    </div>
  );
}
