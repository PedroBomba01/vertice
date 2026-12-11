import { useEffect, useRef, useState } from 'react';
import { Crop, X } from 'lucide-react';
import { bridge } from '../lib/bridge';
import { useStore } from '../lib/store';
import { openFlashcardModal } from '../lib/flashcardDraft';
import { flashcardImageHtml } from '../lib/fsrs';
import { cancelScreenSnip, useScreenSnip, type CaptureRect } from '../lib/snip';

export function SnipOverlayHost() {
  const req = useScreenSnip((s) => s.request);
  const closeSnip = useScreenSnip((s) => s.close);
  const notify = useStore((s) => s.notify);

  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [capturing, setCapturing] = useState(false);
  const dragRef = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);

  useEffect(() => {
    if (!req) {
      setDrag(null);
      setCapturing(false);
      dragRef.current = null;
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancelScreenSnip();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [req]);

  if (!req || capturing) return null;

  const rect: CaptureRect | null = drag
    ? {
        x: Math.min(drag.x0, drag.x1),
        y: Math.min(drag.y0, drag.y1),
        width: Math.abs(drag.x1 - drag.x0),
        height: Math.abs(drag.y1 - drag.y0),
      }
    : null;

  const finishCapture = async (box: CaptureRect) => {
    const activeReq = req;
    setCapturing(true);
    setDrag(null);
    dragRef.current = null;

    // Aguarda 2 frames para garantir que o overlay sumiu antes do capturePage
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

    let dataUrl: string | null = null;
    try {
      dataUrl = await bridge.captureRect(box);
    } catch {
      dataUrl = null;
    }

    closeSnip();
    setCapturing(false);

    if (!dataUrl) {
      notify('Não foi possível capturar o print agora. Você também pode colar uma imagem com Ctrl+V no editor do card.');
      activeReq.onCancel?.();
      return;
    }

    if (activeReq.onCaptured) {
      activeReq.onCaptured(dataUrl);
      return;
    }

    const imgHtml = flashcardImageHtml(dataUrl, 'Print');
    if (!imgHtml) {
      notify('Imagem capturada inválida.');
      return;
    }

    openFlashcardModal({
      kind: 'basic',
      front: imgHtml,
      subjectId: activeReq.subjectId,
      topicId: activeReq.topicId,
      source: activeReq.source,
    });
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('.snip-toolbar')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const next = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY };
    dragRef.current = next;
    setDrag(next);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const next = { ...dragRef.current, x1: e.clientX, y1: e.clientY };
    dragRef.current = next;
    setDrag(next);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const d = dragRef.current;
    dragRef.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
    const box: CaptureRect = {
      x: Math.min(d.x0, d.x1),
      y: Math.min(d.y0, d.y1),
      width: Math.abs(d.x1 - d.x0),
      height: Math.abs(d.y1 - d.y0),
    };
    if (box.width < 16 || box.height < 16) {
      setDrag(null);
      return;
    }
    void finishCapture(box);
  };

  return (
    <div
      className={`snip-overlay${rect ? ' dragging' : ''}`}
      role="dialog"
      aria-label="Recortar print para flashcard"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onContextMenu={(e) => {
        e.preventDefault();
        cancelScreenSnip();
      }}
    >
      <div className="snip-toolbar">
        <Crop size={14} />
        <span>{req.hint || 'Arraste na tela para recortar a imagem do flashcard'}</span>
        <span className="snip-sep">·</span>
        <span className="snip-esc">Esc cancela</span>
        <button
          type="button"
          className="snip-cancel"
          onClick={(e) => {
            e.stopPropagation();
            cancelScreenSnip();
          }}
        >
          <X size={13} />Cancelar
        </button>
      </div>

      {rect && rect.width > 2 && rect.height > 2 && (
        <div
          className="snip-box"
          style={{
            left: rect.x,
            top: rect.y,
            width: rect.width,
            height: rect.height,
          }}
        >
          <span className="snip-dims num">
            {Math.round(rect.width)} × {Math.round(rect.height)}
          </span>
        </div>
      )}
    </div>
  );
}
