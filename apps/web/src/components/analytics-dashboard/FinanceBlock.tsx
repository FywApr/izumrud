import type { KpiFinanceBlock, KpiFotBlock } from '@izumrud/shared';
import { useMessages } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CellValue } from './CellValue';
import { KpiCardView, type DrillRequest } from './KpiCardView';
import { ScrollTable } from './ScrollTable';
import { StatusText } from './StatusText';

function FotMonthChart({ months }: { months: KpiFotBlock['byMonth'] }) {
  const t = useMessages().ad.finance;
  // Высота столбца — только визуальная пропорция реальных значений (Number() здесь не участвует в расчётах денег).
  const max = Math.max(...months.flatMap((x) => [Number(x.accrued), Number(x.net)]), 0);
  const h = (v: string) => (max > 0 ? Math.max(2, Math.round((Number(v) / max) * 100)) : 2);
  return (
    <figure className="space-y-2">
      <div
        role="img"
        aria-label={t.chartLabel}
        className="surface flex h-44 items-end gap-3 overflow-x-auto p-3"
      >
        {months.map((x) => (
          <div key={x.month} className="flex h-full min-w-12 flex-1 flex-col justify-end gap-1">
            <div className="flex flex-1 items-end justify-center gap-1">
              <div
                className="w-4 rounded-t bg-emerald-600"
                style={{ height: `${h(x.accrued)}%` }}
                title={`${t.accrued}: ${formatMoney(x.accrued)}`}
              />
              <div
                className="w-4 rounded-t bg-sky-500"
                style={{ height: `${h(x.net)}%` }}
                title={`${t.net}: ${formatMoney(x.net)}`}
              />
            </div>
            <span className="text-center text-[11px] text-muted-foreground">{x.month}</span>
          </div>
        ))}
      </div>
      <figcaption className="flex gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1">
          <span className="size-2.5 rounded-sm bg-emerald-600" aria-hidden />
          {t.accrued}
        </span>
        <span className="flex items-center gap-1">
          <span className="size-2.5 rounded-sm bg-sky-500" aria-hidden />
          {t.net}
        </span>
      </figcaption>
    </figure>
  );
}

function Stat({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="surface min-w-0 p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{formatMoney(value)}</dd>
    </div>
  );
}

function FotSection({ fot }: { fot: KpiFotBlock }) {
  const m = useMessages();
  const t = m.ad.finance;
  const ok = fot.status === 'OK';
  return (
    <section className="space-y-3" aria-label={t.fotTitle}>
      <h3 className="text-base font-semibold">{t.fotTitle}</h3>
      {!ok ? (
        <p className="surface p-4 text-sm">
          <StatusText
            status={fot.status}
            questionId={fot.methodology.questionId}
            reason={fot.reason}
            className="text-muted-foreground"
          />
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label={t.fotTotal} value={fot.accrued} />
            <Stat label={t.fotToPay} value={fot.net} />
            <Stat label={t.fotPaid} value={fot.paidOut} />
            <Stat label={t.fotUnpaid} value={fot.unpaid} />
          </dl>
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="surface p-3">
              <dt className="text-xs text-muted-foreground">{t.withheld}</dt>
              <dd>
                <CellValue cell={fot.withheld} unit="MONEY_KZT" />
              </dd>
            </div>
            <div className="surface p-3">
              <dt className="text-xs text-muted-foreground">{t.fotToTurnover}</dt>
              <dd>
                <CellValue cell={fot.fotToTurnover} unit="PERCENT" />
              </dd>
            </div>
            <div className="surface p-3">
              <dt className="text-xs text-muted-foreground">{t.byBranch}</dt>
              <dd>
                <CellValue cell={fot.byBranch} unit="MONEY_KZT" />
              </dd>
            </div>
          </dl>
          {fot.byRole.length > 0 ? (
            <ScrollTable label={t.byRole}>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t.category}</TableHead>
                  <TableHead scope="col">{t.employees}</TableHead>
                  <TableHead scope="col">{t.accrued}</TableHead>
                  <TableHead scope="col">{t.net}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {fot.byRole.map((r) => (
                  <TableRow key={r.category}>
                    <TableCell className="font-medium">{r.label}</TableCell>
                    <TableCell className="tabular-nums">{r.employees}</TableCell>
                    <TableCell className="tabular-nums">{formatMoney(r.accrued)}</TableCell>
                    <TableCell className="tabular-nums">{formatMoney(r.net)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </ScrollTable>
          ) : null}
          {fot.byMonth.length > 0 ? (
            <div className="space-y-2">
              <h4 className="text-sm font-medium">{t.byMonth}</h4>
              <FotMonthChart months={fot.byMonth} />
              <ScrollTable label={t.byMonth}>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{t.month}</TableHead>
                    <TableHead scope="col">{t.accrued}</TableHead>
                    <TableHead scope="col">{t.net}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {fot.byMonth.map((x) => (
                    <TableRow key={x.month}>
                      <TableCell>{x.month}</TableCell>
                      <TableCell className="tabular-nums">{formatMoney(x.accrued)}</TableCell>
                      <TableCell className="tabular-nums">{formatMoney(x.net)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </ScrollTable>
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {t.source}: {m.ad.card.sources.FOT_BLOCK}
          </p>
        </>
      )}
    </section>
  );
}

/** Финансовый блок (ТЗ 2.5.4): начислено, оплачено, оборот, задолженность и остатки — раздельные карточки. */
export function FinanceBlock({
  data,
  onDrill,
}: {
  data: KpiFinanceBlock;
  onDrill: (r: DrillRequest) => void;
}) {
  const t = useMessages().ad.finance;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t.note}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <KpiCardView card={data.charged} onDrill={onDrill} />
        <KpiCardView card={data.paid} onDrill={onDrill} />
        <KpiCardView card={data.turnover} onDrill={onDrill} />
        <KpiCardView card={data.debt} onDrill={onDrill} />
        <KpiCardView card={data.positiveBalances} onDrill={onDrill} note={t.positiveBalancesNote} />
      </div>
      {data.notes.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          {data.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
      <FotSection fot={data.fot} />
    </div>
  );
}
