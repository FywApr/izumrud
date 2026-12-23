import type { PnlCorrectionsMode, PnlFixationInfo } from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Pagination } from '@/components/common/Pagination';
import { pnlApi } from '@/shared/api/pnl-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime, formatMoney } from '@/shared/lib/format';
import { monthToApi } from './pnl-utils';

const PAGE_SIZE = 20;

const monthLabel = (iso: string) => `${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** Блок «Корректировки прошлых периодов»: ребёнок, филиал, исходный месяц, сумма, причина, автор. */
export function PnlCorrections({
  organizationId,
  branchId,
  month,
  fixation,
}: {
  organizationId: string | undefined;
  branchId: string | undefined;
  month: string;
  fixation: PnlFixationInfo | null;
}) {
  const m = useMessages();
  const t = m.pnl.corrections;
  const [mode, setMode] = useState<PnlCorrectionsMode>('ENTERED_IN_MONTH');
  const [page, setPage] = useState(1);
  const effective: PnlCorrectionsMode = fixation ? mode : 'ENTERED_IN_MONTH';
  const q = useQuery({
    queryKey: [
      'pnl',
      'corrections',
      organizationId,
      branchId,
      month,
      effective,
      fixation?.version,
      page,
    ],
    queryFn: () =>
      pnlApi.corrections({
        ...(organizationId ? { organizationId } : {}),
        ...(branchId ? { branchId } : {}),
        month: monthToApi(month),
        mode: effective,
        ...(fixation && effective === 'AFTER_FIXATION' ? { version: fixation.version } : {}),
        page,
        pageSize: PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
  });
  const data = q.data;

  return (
    <section aria-labelledby="pnl-corrections-title" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="pnl-corrections-title" className="text-lg font-semibold">
          {t.title}
        </h2>
        {fixation ? (
          <FilterSelect
            label={t.modeLabel}
            value={mode}
            className="lg:w-64"
            onChange={(v) => {
              setMode(v as PnlCorrectionsMode);
              setPage(1);
            }}
            options={[
              { value: 'ENTERED_IN_MONTH', label: t.ENTERED_IN_MONTH },
              { value: 'AFTER_FIXATION', label: t.AFTER_FIXATION },
            ]}
          />
        ) : null}
      </div>
      {q.isLoading ? <LoadingSkeleton variant="table" /> : null}
      {q.isError ? (
        <ErrorState title={t.loadError} error={q.error} onRetry={() => void q.refetch()} />
      ) : null}
      {data ? (
        <>
          {data.limitations.length > 0 ? (
            <ul className="space-y-1 text-xs text-muted-foreground" aria-label={m.pnl.limitations}>
              {data.limitations.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          ) : null}
          {data.items.length === 0 ? (
            <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
              {t.empty}
            </p>
          ) : (
            <div
              className="surface overflow-x-auto"
              role="region"
              aria-label={t.caption}
              tabIndex={0}
            >
              <table className="w-full min-w-max border-separate border-spacing-0 text-sm">
                <caption className="sr-only">{t.caption}</caption>
                <thead>
                  <tr>
                    {[
                      t.kind,
                      t.child,
                      t.branch,
                      t.sourceMonth,
                      t.enteredAt,
                      t.amount,
                      t.reason,
                      t.author,
                    ].map((h, i) => (
                      <th
                        key={h}
                        scope="col"
                        className={`bg-muted px-3 py-2 font-medium whitespace-nowrap ${i === 5 ? 'text-right' : 'text-left'}`}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((c) => (
                    <tr
                      key={`${c.source}-${c.sourceId}`}
                      className={c.affectsResult ? '' : 'text-muted-foreground'}
                    >
                      <td className="border-t px-3 py-2">
                        {t.sources[c.source]}
                        {c.number ? ` ${c.number}` : ''}
                        {!c.affectsResult ? (
                          <span className="block text-xs">{t.notAffecting}</span>
                        ) : null}
                      </td>
                      <td className="border-t px-3 py-2">{c.childName ?? '—'}</td>
                      <td className="border-t px-3 py-2">{c.branchName ?? '—'}</td>
                      <td className="border-t px-3 py-2 whitespace-nowrap">
                        {monthLabel(c.sourceMonth)}
                      </td>
                      <td className="border-t px-3 py-2 whitespace-nowrap">
                        {formatDateTime(c.enteredAt)}
                      </td>
                      <td
                        className={`border-t px-3 py-2 text-right tabular-nums whitespace-nowrap ${c.amount.startsWith('-') ? 'text-rose-600' : ''}`}
                      >
                        {formatMoney(c.amount)}
                      </td>
                      <td className="max-w-xs border-t px-3 py-2">{c.reason ?? '—'}</td>
                      <td className="border-t px-3 py-2">{c.author?.fullName ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-sm">
            {t.total}:{' '}
            <span className="font-semibold tabular-nums">{formatMoney(data.totalAmount)}</span>
          </p>
          <Pagination
            page={data.meta.page}
            pageSize={data.meta.pageSize}
            total={data.meta.total}
            onPageChange={setPage}
            pageSizeOptions={[PAGE_SIZE]}
          />
        </>
      ) : null}
    </section>
  );
}
