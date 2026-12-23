import type { KpiBranchRow } from '@izumrud/shared';
import { Link } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useMessages } from '@/shared/i18n';
import { CellValue } from './CellValue';
import { ScrollTable } from './ScrollTable';
import { fill } from './kpi-format';

/** Таблица филиалов (ТЗ 2.5.2): название — ссылка в аналитику филиала. */
export function BranchesTable({
  rows,
  query,
}: {
  rows: KpiBranchRow[];
  /** Сохраняемые параметры (период) для страницы аналитики филиала. */
  query: string;
}) {
  const t = useMessages().ad.tables;
  if (rows.length === 0) return <EmptyState title={t.emptyBranches} />;
  return (
    <ScrollTable label={t.branch}>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">{t.branch}</TableHead>
          <TableHead scope="col">{t.children}</TableHead>
          <TableHead scope="col">{t.groups}</TableHead>
          <TableHead scope="col">{t.avgLoad}</TableHead>
          <TableHead scope="col">{t.turnover}</TableHead>
          <TableHead scope="col">{t.renewal}</TableHead>
          <TableHead scope="col">{t.retention}</TableHead>
          <TableHead scope="col">{t.attendance}</TableHead>
          <TableHead scope="col">{t.debt}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.branchId}>
            <TableCell className="font-medium">
              <Link
                className="text-primary hover:underline"
                to={`/analytics/branches/${r.branchId}${query}`}
                aria-label={fill(t.openBranchAnalytics, { name: r.name })}
              >
                {r.name}
              </Link>
            </TableCell>
            <TableCell>
              <CellValue cell={r.children} unit="COUNT" />
            </TableCell>
            <TableCell>
              <CellValue cell={r.groups} unit="COUNT" />
            </TableCell>
            <TableCell>
              <CellValue cell={r.avgLoad} unit="PERCENT" />
            </TableCell>
            <TableCell>
              <CellValue cell={r.mainServicesTurnover} unit="MONEY_KZT" />
            </TableCell>
            <TableCell>
              <CellValue cell={r.renewal} unit="PERCENT" />
            </TableCell>
            <TableCell>
              <CellValue cell={r.retention} unit="PERCENT" />
            </TableCell>
            <TableCell>
              <CellValue cell={r.attendance} unit="PERCENT" />
            </TableCell>
            <TableCell>
              <CellValue cell={r.debt} unit="MONEY_KZT" />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </ScrollTable>
  );
}
