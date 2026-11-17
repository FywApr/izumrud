import type { ConflictCandidate } from '@izumrud/shared';
import { ExternalLink } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useMessages } from '@/shared/i18n';

interface DuplicateDialogProps {
  open: boolean;
  candidates: ConflictCandidate[];
  message?: string;
  /** Путь к карточке кандидата (ребёнок или родитель). */
  hrefFor: (candidate: ConflictCandidate) => string;
  onConfirm: () => void;
  onCancel: () => void;
  pending?: boolean;
}

/** Предупреждение о возможном дубликате: открыть существующую карточку или подтвердить создание. */
export function DuplicateDialog({
  open,
  candidates,
  message,
  hrefFor,
  onConfirm,
  onCancel,
  pending,
}: DuplicateDialogProps) {
  const m = useMessages().cp.create;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.duplicateTitle}</DialogTitle>
          <DialogDescription>{message ?? m.duplicateText}</DialogDescription>
        </DialogHeader>
        <ul className="space-y-2" data-testid="duplicate-candidates">
          {candidates.map((candidate) => (
            <li
              key={candidate.id}
              className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm"
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">{candidate.label}</span>
                {candidate.description ? (
                  <span className="block truncate text-xs text-muted-foreground">
                    {candidate.description}
                  </span>
                ) : null}
              </span>
              <Button asChild variant="outline" size="sm">
                <Link to={hrefFor(candidate)} target="_blank" rel="noreferrer">
                  {m.duplicateOpen}
                  <ExternalLink aria-hidden />
                </Link>
              </Button>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={pending}>
            {m.cancel}
          </Button>
          <Button onClick={onConfirm} disabled={pending}>
            {m.duplicateConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
