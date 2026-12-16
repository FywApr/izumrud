import { Copy, TriangleAlert } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useMessages } from '@/shared/i18n';

/**
 * Одноразовый показ секрета webhook. Секрет живёт только в props этого окна: после закрытия
 * родитель сбрасывает состояние, в кэш запросов и хранилища он не попадает.
 */
export function WebhookSecretDialog({
  secret,
  webhookUrl,
  onClose,
}: {
  secret: string;
  webhookUrl: string;
  onClose: () => void;
}) {
  const m = useMessages().crm.webhook;
  const id = useId();
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      toast.success(m.copied);
    } catch {
      toast.error(m.copyFailed);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        onInteractOutside={(e) => e.preventDefault()}
        data-testid="webhook-secret-dialog"
      >
        <DialogHeader>
          <DialogTitle>{m.dialogTitle}</DialogTitle>
          <DialogDescription className="flex gap-2 text-amber-800">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{m.dialogWarning}</span>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-secret`}>{m.secret}</Label>
            <div className="flex gap-2">
              <Input
                id={`${id}-secret`}
                readOnly
                value={secret}
                autoComplete="off"
                spellCheck={false}
                className="min-w-0 font-mono text-xs"
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button type="button" variant="outline" onClick={() => void copy()}>
                <Copy aria-hidden />
                {copied ? m.copied : m.copy}
              </Button>
            </div>
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium">{m.url}</p>
            <p className="font-mono text-xs break-all">{webhookUrl}</p>
            <p className="text-xs text-muted-foreground">{m.headerHint}</p>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            {m.close}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
