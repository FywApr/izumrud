/**
 * Восстановление истории тренеров группы (M6, docs/employees-payroll-delta.md §4). Чистая функция.
 * Вход: тренер группы сейчас, дата создания, события COACH_CHANGED (outbox) по возрастанию времени.
 * Цепочка согласована, если from первого события — начальный тренер, to каждого = from следующего,
 * to последнего = текущий тренер группы. Иначе история недостоверна (BACKFILL_UNCERTAIN).
 */
export interface CoachChangeEvent {
  at: Date;
  from: string | null;
  to: string | null;
}

export interface BackfillInterval {
  coachId: string;
  from: string;
  to: string | null;
  source: 'BACKFILL_CURRENT' | 'BACKFILL_OUTBOX' | 'BACKFILL_UNCERTAIN';
  uncertain: boolean;
  note: string | null;
}

const day = (d: Date) => d.toISOString().slice(0, 10);
const prevDay = (s: string) => day(new Date(Date.parse(`${s}T00:00:00Z`) - 86_400_000));

export function reconstructCoachHistory(input: {
  currentCoachId: string;
  createdAt: Date;
  events: readonly CoachChangeEvent[];
  /** Число записей аудита group.updated с изменением тренера (перекрёстная проверка). */
  auditCoachChanges?: number;
}): BackfillInterval[] {
  const created = day(input.createdAt);
  const events = [...input.events]
    .filter((e) => e.from !== e.to)
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const auditMismatch =
    input.auditCoachChanges !== undefined && input.auditCoachChanges !== events.length;
  const uncertain = (note: string): BackfillInterval[] => [
    {
      coachId: input.currentCoachId,
      from: created,
      to: null,
      source: 'BACKFILL_UNCERTAIN',
      uncertain: true,
      note,
    },
  ];

  if (events.length === 0) {
    if (auditMismatch)
      return uncertain(
        `Событий смены тренера нет, но в аудите изменений тренера: ${input.auditCoachChanges}`,
      );
    return [
      {
        coachId: input.currentCoachId,
        from: created,
        to: null,
        source: 'BACKFILL_CURRENT',
        uncertain: false,
        note: 'Событий смены тренера нет: текущий тренер с даты создания',
      },
    ];
  }
  // Согласованность цепочки.
  let ok = events.every((e) => e.from && e.to);
  for (let i = 1; ok && i < events.length; i++) ok = events[i]!.from === events[i - 1]!.to;
  if (ok) ok = events.at(-1)!.to === input.currentCoachId;
  if (!ok) return uncertain('Цепочка событий COACH_CHANGED не сходится с текущим тренером группы');
  if (auditMismatch)
    return uncertain(
      `Событий outbox: ${events.length}, изменений тренера в аудите: ${input.auditCoachChanges}`,
    );

  const out: BackfillInterval[] = [];
  let from = created;
  let coach = events[0]!.from!;
  for (const e of events) {
    const at = day(e.at);
    if (at <= from) {
      // Смена в день создания/в тот же день: интервал нулевой длины не создаётся.
      coach = e.to!;
      continue;
    }
    out.push({
      coachId: coach,
      from,
      to: prevDay(at),
      source: 'BACKFILL_OUTBOX',
      uncertain: false,
      note: null,
    });
    from = at;
    coach = e.to!;
  }
  out.push({
    coachId: coach,
    from,
    to: null,
    source: 'BACKFILL_OUTBOX',
    uncertain: false,
    note: null,
  });
  return out;
}
