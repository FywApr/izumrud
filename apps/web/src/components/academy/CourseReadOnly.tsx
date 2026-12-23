import type { AcademyCourseDetailView } from '@izumrud/shared';
import { Check } from 'lucide-react';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useMessages } from '@/shared/i18n';

/** Опубликованный (или архивный) курс: только просмотр состава и теста; верные ответы видит администратор. */
export function CourseReadOnly({ course }: { course: AcademyCourseDetailView }) {
  const all = useMessages().acad;
  const t = all.course;
  const e = all.editor;
  const test = course.test;
  return (
    <div className="space-y-6" data-testid="course-readonly">
      {course.description ? (
        <p className="max-w-3xl text-sm whitespace-pre-line">{course.description}</p>
      ) : null}
      <section className="surface space-y-3 p-4" aria-labelledby="ro-materials">
        <h2 id="ro-materials" className="text-base font-semibold">
          {t.materials}
        </h2>
        {course.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.materialsEmpty}</p>
        ) : (
          <ol className="divide-y rounded-lg border">
            {course.items.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-2 p-3">
                <span className="w-6 text-sm text-muted-foreground tabular-nums">
                  {i.position + 1}.
                </span>
                <span className="min-w-0 flex-1 font-medium break-words">{i.material.title}</span>
                {i.material.currentVersion ? (
                  <span className="text-xs text-muted-foreground">
                    {t.version(i.material.currentVersion)}
                  </span>
                ) : null}
                {i.material.archived ? (
                  <StatusBadge label={t.archivedMaterial} tone="warning" />
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </section>
      <section className="surface space-y-3 p-4" aria-labelledby="ro-test">
        <h2 id="ro-test" className="text-base font-semibold">
          {e.testTitle}
        </h2>
        {test ? (
          <>
            <p className="text-sm">
              {test.title} ·{' '}
              {test.passingPercent === null
                ? all.test.noThreshold
                : all.test.passing(test.passingPercent)}
              {test.maxAttempts !== null ? ` · ${all.test.attemptsLimit(test.maxAttempts)}` : ''}
            </p>
            <ol className="space-y-3">
              {test.questions.map((q, qi) => (
                <li key={q.id} className="rounded-lg border p-3">
                  <p className="font-medium">
                    {qi + 1}. {q.text}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {q.kind === 'SINGLE' ? all.test.single : all.test.multi}
                  </p>
                  <ul className="mt-2 space-y-1">
                    {q.options.map((o) => (
                      <li key={o.id} className="flex items-center gap-2 text-sm">
                        {o.isCorrect ? (
                          <>
                            <Check className="size-4 text-emerald-600" aria-hidden />
                            <span className="sr-only">{all.course.correctMark}: </span>
                          </>
                        ) : (
                          <span className="size-4" aria-hidden />
                        )}
                        {o.text}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{e.testHint}</p>
        )}
      </section>
    </div>
  );
}
