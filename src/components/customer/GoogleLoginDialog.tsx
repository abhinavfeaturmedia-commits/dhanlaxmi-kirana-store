import React, { useEffect, useId, useRef, useState } from 'react';
import { Loader2, ShieldCheck, X } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { StoreLogo } from '../StoreLogo';

interface GoogleLoginDialogProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
}

/**
 * One-click Google Sign-In / Sign-Up modal built on native `<dialog>` with
 * declarative `closedby="any"` light dismiss and coordinate-based fallback
 * for browsers without `closedBy` support.
 */
export const GoogleLoginDialog: React.FC<GoogleLoginDialogProps> = ({
  open,
  onClose,
  title = 'Sign in with Google',
  subtitle = 'One click to place orders, save delivery addresses, and track deliveries.',
}) => {
  const { signInWithGoogle, storeSettings } = useStore();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setError(null);
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    const handleClose = () => {
      dlg.returnValue = '';
      onClose();
    };
    dlg.addEventListener('close', handleClose);
    return () => dlg.removeEventListener('close', handleClose);
  }, [onClose]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg || 'closedBy' in HTMLDialogElement.prototype) return;
    const outside = (e: PointerEvent) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = outside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && outside(e)) dlg.close();
    };
    dlg.addEventListener('pointerdown', onDown);
    dlg.addEventListener('pointerup', onUp);
    return () => {
      dlg.removeEventListener('pointerdown', onDown);
      dlg.removeEventListener('pointerup', onUp);
    };
  }, [open]);

  const handleGoogleLogin = async () => {
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const ok = await signInWithGoogle();
      if (ok) {
        onClose();
      } else {
        setError('Google sign-in was cancelled or could not finish. Please try again.');
      }
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Unable to sign in with Google right now. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="blinkit-dialog"
    >
      <div className="bg-white rounded-3xl w-[min(92vw,24rem)] overflow-hidden shadow-2xl border border-[#EAECEF]">
        <div className="blinkit-header-gradient px-5 pt-5 pb-4 text-center relative">
          <button
            type="button"
            aria-label="Close sign in dialog"
            onClick={() => dialogRef.current?.close()}
            className="w-8 h-8 rounded-full bg-white/90 text-neutral-700 hover:bg-white flex items-center justify-center absolute top-3.5 right-3.5 shadow-xs cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
          <div className="flex justify-center mb-2.5">
            <StoreLogo size="md" decorative />
          </div>
          <h1 id={titleId} className="text-lg font-extrabold text-neutral-950 tracking-tight">
            {title}
          </h1>
          <p className="text-xs text-neutral-700 mt-1 max-w-xs mx-auto leading-relaxed">
            {subtitle}
          </p>
        </div>

        <div className="p-5 space-y-4">
          <div className="rounded-2xl bg-[#F0F9F1] border border-[#0C831F]/20 px-3.5 py-2.5 flex items-start gap-2.5 text-[11px] text-neutral-700">
            <ShieldCheck className="w-4 h-4 text-[#0C831F] shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Your Google account keeps your saved addresses and order history safe across all devices. No passwords or OTP codes needed.
            </span>
          </div>

          {error && (
            <p
              role="status"
              aria-live="polite"
              className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700"
            >
              {error}
            </p>
          )}

          <button
            type="button"
            autoFocus
            disabled={submitting}
            onClick={() => void handleGoogleLogin()}
            className="blinkit-btn-primary w-full min-h-[48px] rounded-xl text-sm font-extrabold inline-flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Signing in...</span>
              </>
            ) : (
              <>
                <svg className="w-4 h-4 bg-white rounded-full p-0.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.5 12.3c0-.8-.1-1.6-.2-2.4H12v4.5h6.5c-.3 1.5-1.1 2.8-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.7z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.2 0-5.8-2.1-6.8-5H1.2v3.1C3.2 21.4 7.3 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.2 14.3c-.2-.7-.4-1.5-.4-2.3s.1-1.6.4-2.3V6.6H1.2C.4 8.2 0 10.1 0 12s.4 3.8 1.2 5.4l4-3.1z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.7c1.8 0 3.3.6 4.6 1.8l3.4-3.4C18 1.2 15.2 0 12 0 7.3 0 3.2 2.6 1.2 6.6l4 3.1c1-2.9 3.6-5 6.8-5z"
                  />
                </svg>
                <span>Continue with Google</span>
              </>
            )}
          </button>

          <p className="text-[11px] text-center text-neutral-500">
            By continuing, you agree to shop with {storeSettings.storeName}.
          </p>
        </div>
      </div>
    </dialog>
  );
};
