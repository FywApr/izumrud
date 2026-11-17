import { CHILD_STATUS_LABELS, type ChildStatus } from '@izumrud/shared';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';

const TONES: Record<ChildStatus, StatusTone> = {
  TRIAL: 'info',
  COLD: 'warning',
  ACTIVE: 'success',
  EXPELLED: 'danger',
  ARCHIVED: 'neutral',
};

export function ChildStatusBadge({
  status,
  className,
}: {
  status: ChildStatus;
  className?: string;
}) {
  return (
    <StatusBadge label={CHILD_STATUS_LABELS[status]} tone={TONES[status]} className={className} />
  );
}
