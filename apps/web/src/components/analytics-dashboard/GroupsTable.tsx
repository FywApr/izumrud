import type { KpiGroupRow } from '@izumrud/shared';
import { PERMISSIONS } from '@izumrud/shared';
import { Link } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { CellValue } from './CellValue';
import { ScrollTable } from './ScrollTable';

/** Таблица групп (ТЗ 2.5.2): группа, тренер, филиал, дети, лимит, нагрузка, посещаемость, продление, оборот. */
export function GroupsTable({ rows }: { rows: KpiGroupRow[] }) {
  const t = useMessages().ad.tables;
  const { can } = useAuth();
  const canOpen = can(PERMISSIONS.GROUPS_READ);
  if (rows.length === 0) return <EmptyState title={t.emptyGroups} />;
  return (
    <ScrollTable label={t.group}>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">{t.group}</TableHead>
          <TableHead scope="col">{t.coach}</TableHead>
          <TableHead scope="col">{t.branch}</TableHead>
          <TableHead scope="col">{t.children}</TableHead>
          <TableHead scope="col">{t.limit}</TableHead>
          <TableHead scope="col">{t.peakLoad}</TableHead>
          <TableHead scope="col">{t.attendance}</TableHead>
          <TableHead scope="col">{t.renewal}</TableHead>
          <TableHead scope="col">{t.turnover}</TableHead>
          <TableHead scope="col">{t.freePlaces}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.groupId}>
            <TableCell className="font-medium">
              {canOpen ? (
                <Link className="text-primary hover:underline" to={`/groups/${r.groupId}`}>
                  {r.name}
                </Link>
              ) : (
                r.name
              )}
            </TableCell>
            <TableCell>{r.coach.fullName}</TableCell>
            <TableCell>{r.branch.name}</TableCell>
            <TableCell>
              <CellValue cell={r.children} unit="COUNT" />
            </TableCell>
            <TableCell>
              <CellValue cell={r.limit} unit="COUNT" />
            </TableCell>
            <TableCell>
              <CellValue cell={r.peakLoad} unit="PERCENT" />
            </TableCell>
            <TableCell>
              <CellValue cell={r.avgAttendance} unit="PERCENT" />
            </TableCell>
            <TableCell>
              <CellValue cell={r.renewal} unit="PERCENT" />
            </TableCell>
            <TableCell>
              <CellValue cell={r.turnover} unit="MONEY_KZT" />
            </TableCell>
            <TableCell>
              <CellValue cell={r.freePlaces} unit="COUNT" />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </ScrollTable>
  );
}
