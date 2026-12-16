import type { RankApplicationStatus, RankItemOutcome } from '@izumrud/shared';
import { RANK_APPLICATION_STATUS_LABELS, RANK_ITEM_OUTCOME_LABELS } from '@izumrud/shared';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';

const STATUS_TONES: Record<RankApplicationStatus, StatusTone> = {
  DRAFT: 'neutral',
  SUBMITTED: 'info',
  IN_REVIEW: 'warning',
  FILED: 'info',
  CLOSED: 'success',
};

const OUTCOME_TONES: Record<RankItemOutcome, StatusTone> = {
  PENDING: 'neutral',
  RANK_ASSIGNED: 'success',
  REJECTED: 'danger',
};

export function RankStatusBadge({ status }: { status: RankApplicationStatus }) {
  return <StatusBadge tone={STATUS_TONES[status]} label={RANK_APPLICATION_STATUS_LABELS[status]} />;
}

export function RankOutcomeBadge({ outcome }: { outcome: RankItemOutcome }) {
  return <StatusBadge tone={OUTCOME_TONES[outcome]} label={RANK_ITEM_OUTCOME_LABELS[outcome]} />;
}
