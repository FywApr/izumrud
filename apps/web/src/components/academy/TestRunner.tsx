import type { AcademyAssignmentDetailView, AcademyAttemptView } from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { academyApi } from '@/shared/api/academy-api';
import { useMessages } from '@/shared/i18n';
import { academyKeys } from './academy-utils';

/** Итог попытки: «сдал/не сдал» только при заданном администратором пороге, иначе информационный результат. */
export function AttemptVerdict({ attempt }: { attempt: AcademyAttemptView }) {
  const t = useMessages().acad.test;
  if (attempt.passed === null) return <StatusBadge label={t.resultInformational} tone="info" />;
  return attempt.passed ? (
    <StatusBadge label={t.resultPassed} tone="success" />
  ) : (
    <StatusBadge label={t.resultNotPassed} tone="danger" />
  );
}

/** Прохождение теста: оценка выполняется на сервере, правильные ответы обучающемуся не передаются. */
export function TestRunner({ assignment }: { assignment: AcademyAssignmentDetailView }) {
  const t = useMessages().acad.test;
  const qc = useQueryClient();
  const test = assignment.test;
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [invalid, setInvalid] = useState(false);
  const [result, setResult] = useState<AcademyAttemptView | null>(null);
  const submit = useMutation({
    mutationFn: () =>
      academyApi.submitAttempt(
        assignment.id,
        (test?.questions ?? []).map((q) => ({ questionId: q.id, optionIds: answers[q.id] ?? [] })),
      ),
    onSuccess: async (r) => {
      setResult(r.attempt);
      setAnswers({});
      await qc.invalidateQueries({ queryKey: academyKeys.my });
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.failed)),
  });
  if (!test) return null;
  const locked = assignment.status === 'COMPLETED' || assignment.cancelledAt !== null;
  const limit = test.maxAttempts;
  const used = assignment.attempts.length;
  const exhausted = limit !== null && used >= limit;

  const set = (qid: string, ids: string[]) => {
    setInvalid(false);
    setAnswers((prev) => ({ ...prev, [qid]: ids }));
  };

  return (
    <section
      className="surface space-y-4 p-4"
      aria-labelledby="learn-test"
      data-testid="test-runner"
    >
      <h2 id="learn-test" className="text-base font-semibold">
        {t.title}: {test.title}
      </h2>
      <p className="text-sm text-muted-foreground">
        {test.passingPercent === null ? t.noThreshold : t.passing(test.passingPercent)}
        {limit !== null
          ? ` · ${t.attemptsLimit(limit)} · ${t.attemptsLeft(Math.max(0, limit - used))}`
          : ''}
      </p>
      {result ? (
        <div
          role="status"
          className="space-y-2 rounded-lg border bg-muted/40 p-3"
          data-testid="test-result"
        >
          <p className="font-medium">{t.resultTitle}</p>
          <p className="text-sm">
            {t.resultScore(result.correctCount, result.totalCount, result.scorePercent)}
          </p>
          <AttemptVerdict attempt={result} />
        </div>
      ) : null}
      {locked ? (
        <p className="text-sm text-muted-foreground">{t.locked}</p>
      ) : exhausted ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {t.limitReached}
        </p>
      ) : (
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (test.questions.some((q) => (answers[q.id] ?? []).length === 0)) {
              setInvalid(true);
              return;
            }
            submit.mutate();
          }}
        >
          {test.questions.map((q, qi) => (
            <fieldset key={q.id} className="space-y-2 rounded-lg border p-3">
              <legend className="px-1 text-sm font-medium">
                {t.questionN(qi + 1, test.questions.length)}. {q.text}
              </legend>
              <p className="text-xs text-muted-foreground">
                {q.kind === 'SINGLE' ? t.single : t.multi}
              </p>
              {q.kind === 'SINGLE' ? (
                <RadioGroup
                  value={answers[q.id]?.[0] ?? ''}
                  onValueChange={(v) => set(q.id, [v])}
                  aria-label={q.text}
                >
                  {q.options.map((o) => (
                    <div key={o.id} className="flex items-center gap-2">
                      <RadioGroupItem value={o.id} id={`opt-${o.id}`} />
                      <Label htmlFor={`opt-${o.id}`} className="font-normal">
                        {o.text}
                      </Label>
                    </div>
                  ))}
                </RadioGroup>
              ) : (
                <div className="space-y-2">
                  {q.options.map((o) => {
                    const cur = answers[q.id] ?? [];
                    return (
                      <div key={o.id} className="flex items-center gap-2">
                        <Checkbox
                          id={`opt-${o.id}`}
                          checked={cur.includes(o.id)}
                          onCheckedChange={(c) =>
                            set(q.id, c === true ? [...cur, o.id] : cur.filter((x) => x !== o.id))
                          }
                        />
                        <Label htmlFor={`opt-${o.id}`} className="font-normal">
                          {o.text}
                        </Label>
                      </div>
                    );
                  })}
                </div>
              )}
            </fieldset>
          ))}
          {invalid ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {t.answerRequired}
            </p>
          ) : null}
          <Button type="submit" disabled={submit.isPending} data-testid="test-submit">
            {submit.isPending ? t.submitting : result ? t.again : t.submit}
          </Button>
        </form>
      )}
    </section>
  );
}
