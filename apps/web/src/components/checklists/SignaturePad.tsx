import { Eraser } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useMessages } from '@/shared/i18n';

/**
 * Холст для росчерка пальцем/мышью (изображение подписи). Холст недоступен с клавиатуры — альтернатива
 * для клавиатуры и ассистивных технологий: отметка «подтверждаю». Изображение — не электронная подпись.
 */
export function SignaturePad({
  onSave,
  onCancel,
  saving,
}: {
  onSave: (file: File) => void;
  onCancel: () => void;
  saving?: boolean;
}) {
  const t = useMessages().cl.signature;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [hasInk, setHasInk] = useState(false);

  useEffect(() => {
    const ctx = canvasRef.current?.getContext?.('2d');
    if (!ctx) return;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111827';
  }, []);

  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const sx = rect.width ? canvas.width / rect.width : 1;
    const sy = rect.height ? canvas.height / rect.height : 1;
    return { x: (e.clientX - rect.left) * sx, y: (e.clientY - rect.top) * sy };
  }

  function start(e: React.PointerEvent<HTMLCanvasElement>) {
    const ctx = e.currentTarget.getContext?.('2d');
    if (!ctx) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drawing.current = true;
    const p = point(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + 0.01, p.y + 0.01);
    ctx.stroke();
    setHasInk(true);
  }

  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const ctx = e.currentTarget.getContext?.('2d');
    if (!ctx) return;
    const p = point(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }

  function end() {
    drawing.current = false;
  }

  function clear() {
    const canvas = canvasRef.current;
    canvas?.getContext?.('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  }

  function save() {
    canvasRef.current?.toBlob((blob) => {
      if (blob) onSave(new File([blob], 'signature.png', { type: 'image/png' }));
    }, 'image/png');
  }

  return (
    <div className="space-y-2 rounded-lg border bg-card p-3" data-testid="signature-pad">
      <p className="text-sm text-muted-foreground">{t.drawHint}</p>
      <canvas
        ref={canvasRef}
        width={600}
        height={220}
        role="img"
        aria-label={t.canvasLabel}
        className="h-40 w-full touch-none rounded-md border border-dashed bg-white sm:h-48"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerLeave={end}
        onPointerCancel={end}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={save} disabled={!hasInk || saving}>
          {saving ? t.saving : t.save}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={clear} disabled={!hasInk}>
          <Eraser aria-hidden />
          {t.clear}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={saving}>
          {t.cancel}
        </Button>
      </div>
    </div>
  );
}
