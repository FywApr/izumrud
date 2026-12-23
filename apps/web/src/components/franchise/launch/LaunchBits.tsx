import { LAUNCH_STAGE_STATUS_LABELS, type LaunchStageStatus } from '@izumrud/shared';
import { Link } from 'react-router';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useMessages } from '@/shared/i18n';
import { actionErrorMessage } from '../franchise-utils';
import { isRestrictedError, STAGE_STATUS_TONE } from './launch-utils';

export function StageStatusBadge({ status }: { status: LaunchStageStatus }) {
  return (
    <StatusBadge label={LAUNCH_STAGE_STATUS_LABELS[status]} tone={STAGE_STATUS_TONE[status]} />
  );
}

/** Ошибка действия: 409 FRANCHISE_RESTRICTED объясняется отдельно со ссылкой на отчётность организации. */
export function ActionError({
  error,
  fallback,
  organizationId,
}: {
  error: unknown;
  fallback: string;
  organizationId?: string;
}) {
  const t = useMessages().frl.restricted;
  if (!error) return null;
  if (isRestrictedError(error)) {
    return (
      <div
        role="alert"
        className="space-y-1 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900"
        data-testid="restricted-error"
      >
        <p className="font-semibold">{t.title}</p>
        <p>{actionErrorMessage(error, t.hint)}</p>
        {organizationId ? (
          <Link
            to={`/franchise/${organizationId}?tab=reports`}
            className="font-medium underline hover:text-primary"
          >
            {t.link}
          </Link>
        ) : null}
      </div>
    );
  }
  return (
    <p role="alert" className="text-sm font-medium text-destructive">
      {actionErrorMessage(error, fallback)}
    </p>
  );
}
