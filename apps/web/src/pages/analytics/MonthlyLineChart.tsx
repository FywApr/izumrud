import type { ClientWorkSeriesPoint } from '@izumrud/shared';
import { useId } from 'react';
import { useMessages } from '@/shared/i18n';
import { formatPercent } from '@/shared/lib/format';

const W = 720;
const H = 280;
const PAD = { l: 40, r: 16, t: 14, b: 34 };

function monthLabel(month: string) {
  const [y = 0, mo = 1] = month.slice(0, 7).split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString('ru-RU', {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  });
}

interface Line {
  key: string;
  label: string;
  color: string;
  values: (number | null)[];
}

/** Сегменты линии: точки с NO_DATA разрывают линию, не рисуются как 0. */
function segments(values: (number | null)[], x: (i: number) => number, y: (v: number) => number) {
  const out: string[] = [];
  let cur: string[] = [];
  values.forEach((v, i) => {
    if (v === null) {
      if (cur.length > 1) out.push(cur.join(' '));
      cur = [];
    } else cur.push(`${x(i)},${y(v)}`);
  });
  if (cur.length > 1) out.push(cur.join(' '));
  return out;
}

/**
 * Доступный SVG-график: две отдельные линии (продление и удержание, ТЗ 2.4.3) и линия цели.
 * Месяцы без данных остаются разрывом; полные значения дублируются таблицей для скринридеров.
 */
export function MonthlyLineChart({
  items,
  targetPercent,
}: {
  items: ClientWorkSeriesPoint[];
  targetPercent: string;
}) {
  const an = useMessages().an;
  const t = an.clientWork;
  const id = useId();
  const num = (p: string | null) => (p === null ? null : Number(p.replace(',', '.')));
  const lines: Line[] = [
    {
      key: 'renewal',
      label: t.seriesRenewal,
      color: '#0f766e',
      values: items.map((i) => (i.renewal.status === 'OK' ? num(i.renewal.percent) : null)),
    },
    {
      key: 'retention',
      label: t.seriesRetention,
      color: '#d97706',
      values: items.map((i) => (i.retention.status === 'OK' ? num(i.retention.percent) : null)),
    },
  ];
  const n = items.length;
  const x = (i: number) =>
    n <= 1 ? PAD.l + (W - PAD.l - PAD.r) / 2 : PAD.l + (i * (W - PAD.l - PAD.r)) / (n - 1);
  const y = (v: number) =>
    PAD.t + ((100 - Math.min(100, Math.max(0, v))) * (H - PAD.t - PAD.b)) / 100;
  const target = num(targetPercent);
  const step = Math.max(1, Math.ceil(n / 8));

  return (
    <figure className="space-y-3" data-testid="monthly-chart">
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm" aria-label={t.chartAria}>
        {lines.map((l) => (
          <li key={l.key} className="flex items-center gap-2">
            <span
              aria-hidden
              className="inline-block h-0.5 w-6 rounded"
              style={{ background: l.color }}
            />
            {l.label}
          </li>
        ))}
        {target !== null ? (
          <li className="flex items-center gap-2 text-muted-foreground">
            <span
              aria-hidden
              className="inline-block w-6 border-t-2 border-dashed border-muted-foreground"
            />
            {t.seriesTarget} {targetPercent} %
          </li>
        ) : null}
      </ul>
      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-labelledby={`${id}-title`}
          className="h-auto w-full min-w-[540px]"
        >
          <title id={`${id}-title`}>{t.chartAria}</title>
          {[0, 25, 50, 75, 100].map((g) => (
            <g key={g}>
              <line
                x1={PAD.l}
                x2={W - PAD.r}
                y1={y(g)}
                y2={y(g)}
                stroke="currentColor"
                className="text-border"
              />
              <text
                x={PAD.l - 6}
                y={y(g) + 4}
                textAnchor="end"
                className="fill-muted-foreground"
                fontSize="13"
              >
                {g}
              </text>
            </g>
          ))}
          {target !== null ? (
            <line
              x1={PAD.l}
              x2={W - PAD.r}
              y1={y(target)}
              y2={y(target)}
              stroke="currentColor"
              strokeDasharray="5 4"
              className="text-muted-foreground"
            />
          ) : null}
          {items.map((it, i) =>
            i % step === 0 ? (
              <text
                key={it.month}
                x={x(i)}
                y={H - 10}
                textAnchor="middle"
                className="fill-muted-foreground"
                fontSize="13"
              >
                {monthLabel(it.month)}
              </text>
            ) : null,
          )}
          {lines.map((l) => (
            <g key={l.key} data-testid={`series-${l.key}`}>
              {segments(l.values, x, y).map((pts) => (
                <polyline
                  key={pts}
                  points={pts}
                  fill="none"
                  stroke={l.color}
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                />
              ))}
              {items.map((it, i) => {
                const v = l.values[i];
                return v === null || v === undefined ? null : (
                  <circle key={it.month} cx={x(i)} cy={y(v)} r="3.5" fill={l.color}>
                    <title>{`${l.label}: ${monthLabel(it.month)} — ${formatPercent(v)}`}</title>
                  </circle>
                );
              })}
            </g>
          ))}
        </svg>
      </div>
      <table className="sr-only">
        <caption>{t.chartTable}</caption>
        <thead>
          <tr>
            <th scope="col">{t.month}</th>
            <th scope="col">{t.seriesRenewal}</th>
            <th scope="col">{t.seriesRetention}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((it) => (
            <tr key={it.month}>
              <th scope="row">{monthLabel(it.month)}</th>
              <td>
                {it.renewal.status === 'OK' && it.renewal.percent
                  ? formatPercent(it.renewal.percent)
                  : an.noData}
              </td>
              <td>
                {it.retention.status === 'OK' && it.retention.percent
                  ? formatPercent(it.retention.percent)
                  : an.noData}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
