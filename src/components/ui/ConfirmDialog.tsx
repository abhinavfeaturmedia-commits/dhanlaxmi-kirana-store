import React, { useEffect, useId, useRef } from 'react';
import { AlertTriangle, X } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning' | 'primary';
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

/**
 * Accessible native <dialog> confirmation prompt with autofocus placed on the
 * safe Cancel action per modern-web-guidance.
 */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    const onClose = () => {
      dlg.returnValue = '';
      onCancel();
    };
    dlg.addEventListener('close', onClose);
    return () => dlg.removeEventListener('close', onClose);
  }, [onCancel]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg || 'closedBy' in HTMLDialogElement.prototype) return;
    const isOutside = (e: PointerEvent) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dlg.close();
    };
    dlg.addEventListener('pointerdown', onDown);
    dlg.addEventListener('pointerup', onUp);
    return () => {
      dlg.removeEventListener('pointerdown', onDown);
      dlg.removeEventListener('pointerup', onUp);
    };
  }, [open]);

  const confirmClass =
    tone === 'danger'
      ? 'bg-red-600 hover:bg-red-700 text-white'
      : tone === 'warning'
        ? 'bg-amber-600 hover:bg-amber-700 text-white'
        : 'bg-[#0C831F] hover:bg-[#0A6B19] text-white';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="blinkit-dialog"
    >
      {open && (
        <div className="bg-white rounded-3xl p-6 max-w-md w-[min(92vw,25rem)] shadow-2xl border border-[#EAECEF] space-y-4 text-xs">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  tone === 'danger'
                    ? 'bg-red-50 text-red-600'
                    : tone === 'warning'
                      ? 'bg-amber-50 text-amber-700'
                      : 'bg-[#F0F9F1] text-[#0C831F]'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </span>
              <div>
                <h2 id={titleId} className="text-base font-extrabold text-neutral-950">
                  {title}
                </h2>
                <p id={descId} className="mt-1 text-neutral-600 leading-relaxed">
                  {description}
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close confirmation dialog"
              onClick={onCancel}
              className="w-8 h-8 rounded-full bg-neutral-100 text-neutral-600 hover:bg-neutral-200 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              autoFocus
              disabled={busy}
              onClick={onCancel}
              className="apple-btn-secondary rounded-xl px-4 py-2 font-bold cursor-pointer disabled:opacity-50"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onConfirm()}
              className={`rounded-xl px-4 py-2 font-extrabold cursor-pointer disabled:opacity-60 ${confirmClass}`}
            >
              {busy ? 'Working...' : confirmLabel}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
};
