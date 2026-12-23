import { CHECKLIST_ANSWER_TYPE_LABELS, type ChecklistVersionView } from '@izumrud/shared';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useMessages } from '@/shared/i18n';

/** Структура версии шаблона только для чтения (опубликованные версии неизменяемы). */
export function TemplateStructureView({ version }: { version: ChecklistVersionView }) {
  const t = useMessages().cl.editor;
  if (version.sections.length === 0)
    return <p className="text-sm text-muted-foreground">{t.noSections}</p>;
  return (
    <div className="space-y-4" data-testid="template-structure">
      {version.description ? (
        <p className="text-sm break-words whitespace-pre-wrap text-muted-foreground">
          {version.description}
        </p>
      ) : null}
      {version.sections.map((s, si) => (
        <section key={s.id} className="surface space-y-2 p-4" aria-labelledby={`sec-${s.id}`}>
          <h3 id={`sec-${s.id}`} className="text-base font-semibold">
            {si + 1}. {s.title}
          </h3>
          <ol className="space-y-2">
            {s.items.map((i, ii) => (
              <li key={i.id} className="rounded-lg border bg-card p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium break-words">
                    {si + 1}.{ii + 1} {i.title}
                  </span>
                  {i.required ? <StatusBadge label={t.requiredBadge} tone="warning" /> : null}
                  <StatusBadge label={CHECKLIST_ANSWER_TYPE_LABELS[i.answerType]} tone="neutral" />
                </div>
                {i.description ? (
                  <p className="mt-1 text-sm break-words text-muted-foreground">{i.description}</p>
                ) : null}
                {i.options.length > 0 ? (
                  <p className="mt-1 text-sm text-muted-foreground">
                    {t.options}: {i.options.join(' · ')}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}
