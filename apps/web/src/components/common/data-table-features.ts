import { tableFeatures, type ColumnDef } from '@tanstack/react-table';

/** Базовый набор возможностей таблицы: сортировка/фильтрация/пагинация выполняются на сервере. */
export const dataTableFeatures = tableFeatures({});
export type DataTableFeatures = typeof dataTableFeatures;
// Тип значения ячейки зависит от колонки; any здесь — стандартная практика для гетерогенных колонок.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type DataTableColumn<TData extends object> = ColumnDef<DataTableFeatures, TData, any>;
