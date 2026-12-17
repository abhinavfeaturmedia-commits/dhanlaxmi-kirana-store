import React, { useId, useRef, useState } from 'react';
import { AlertCircle, Bike, Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { isValidDriverPin, normalizeIndianPhone } from '../../utils/deliveryAuth';
import { validateIndianPhone } from '../../utils/pricing';
import type { DeliveryDriverSession } from '../../types/commerce';

interface DeliveryLoginFormProps {
  onSuccess?: (driver: DeliveryDriverSession) => void;
  compact?: boolean;
}

export const DeliveryLoginForm: React.FC<DeliveryLoginFormProps> = ({
  onSuccess,
  compact = false,
}) => {
  const { deliverySignInWithPin, deliverySignInWithGoogle, storeSettings } = useStore();
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [pinTouched, setPinTouched] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const phoneRef = useRef<HTMLInputElement>(null);
  const pinRef = useRef<HTMLInputElement>(null);

  const phoneId = useId();
  const phoneHintId = useId();
  const phoneErrorId = useId();
  const pinId = useId();
  const pinHintId = useId();
  const pinErrorId = useId();
  const toggleWarningId = useId();

  const cleanPhone = normalizeIndianPhone(phone);
  const cleanPin = pin.replace(/\D/g, '').slice(0, 6);
  const isPhoneValid = validateIndianPhone(cleanPhone);
  const isPinValid = isValidDriverPin(cleanPin);

  const showPhoneError = (phoneTouched || submitAttempted) && !isPhoneValid;
  const showPinError = (pinTouched || submitAttempted) && !isPinValid;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitAttempted(true);
    setServerError(null);

    if (!isPhoneValid) {
      phoneRef.current?.focus();
      return;
    }
    if (!isPinValid) {
      pinRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const res = await deliverySignInWithPin(cleanPhone, cleanPin);
      if (!res.ok || !res.driver) {
        setServerError(res.error || 'Unable to verify delivery partner login.');
        return;
      }
      onSuccess?.(res.driver);
    } catch (err) {
      setServerError(
        err instanceof Error && err.message
          ? err.message
          : 'Unable to sign in right now. Please check your mobile number and PIN.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleDriverLogin = async () => {
    if (googleSubmitting || submitting) return;
    setServerError(null);
    setGoogleSubmitting(true);
    try {
      const res = await deliverySignInWithGoogle();
      if (!res.ok || !res.driver) {
        setServerError(res.error || 'Could not sign in with Google.');
        return;
      }
      onSuccess?.(res.driver);
    } catch (err) {
      setServerError(
        err instanceof Error && err.message
          ? err.message
          : 'Google sign-in failed. Try signing in with your Mobile + PIN.'
      );
    } finally {
      setGoogleSubmitting(false);
    }
  };

  return (
    <div className={compact ? 'space-y-3.5 text-left' : 'space-y-4 text-left'}>
      <form
        method="post"
        noValidate
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-3.5"
      >
        {/* Driver Registered Mobile Number */}
        <div className="space-y-1">
          <label htmlFor={phoneId} className="block text-xs font-bold text-neutral-800">
            Driver Mobile Number <span aria-hidden="true" className="text-red-600">*</span>
          </label>
          <span id={phoneHintId} className="block text-[11px] text-neutral-500">
            10-digit mobile registered by {storeSettings.storeName}
          </span>
          <div className="flex items-center gap-2">
            <div className="h-[46px] px-3 rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] flex items-center gap-1.5 shrink-0 text-sm font-bold text-neutral-800">
              <span aria-hidden="true">🇮🇳</span>
              <span>+91</span>
            </div>
            <input
              ref={phoneRef}
              id={phoneId}
              name="driver_phone"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              enterKeyHint="next"
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              required
              pattern="[6-9][0-9]{9}"
              maxLength={16}
              value={cleanPhone}
              aria-invalid={showPhoneError ? 'true' : 'false'}
              aria-describedby={showPhoneError ? `${phoneHintId} ${phoneErrorId}` : phoneHintId}
              onBlur={() => setPhoneTouched(true)}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, '');
                setPhone(digits.length > 10 ? digits.slice(-10) : digits);
                if (serverError) setServerError(null);
              }}
              placeholder="9822011223"
              className={`dk-validated flex-1 min-h-[46px] rounded-xl border border-[#DCE1EA] bg-white px-3.5 text-base sm:text-sm font-semibold font-mono-num text-neutral-950 placeholder:font-sans placeholder:font-normal placeholder:text-neutral-400 focus:border-[#0C831F] focus:ring-2 focus:ring-[#0C831F]/15 focus:outline-none ${
                showPhoneError ? 'user-invalid-fallback' : ''
              }`}
            />
          </div>
          {showPhoneError && (
            <p id={phoneErrorId} className="text-xs font-semibold text-red-700 flex items-center gap-1 pt-0.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Enter a valid 10-digit Indian mobile number starting with 6–9.</span>
            </p>
          )}
        </div>

        {/* Driver 4-6 Digit PIN */}
        <div className="space-y-1">
          <label htmlFor={pinId} className="block text-xs font-bold text-neutral-800">
            Delivery Partner PIN <span aria-hidden="true" className="text-red-600">*</span>
          </label>
          <span id={pinHintId} className="block text-[11px] text-neutral-500">
            4 to 6 digit numeric PIN from store owner
          </span>
          <div className="relative flex items-center">
            <input
              ref={pinRef}
              id={pinId}
              name="driver_pin"
              type={showPin ? 'text' : 'password'}
              inputMode="numeric"
              autoComplete="current-password"
              enterKeyHint="done"
              required
              minLength={4}
              maxLength={6}
              pattern="[0-9]{4,6}"
              value={cleanPin}
              aria-invalid={showPinError ? 'true' : 'false'}
              aria-describedby={showPinError ? `${pinHintId} ${pinErrorId}` : pinHintId}
              onBlur={() => setPinTouched(true)}
              onChange={(e) => {
                setPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                if (serverError) setServerError(null);
              }}
              placeholder="Enter 4-digit PIN"
              className={`dk-validated w-full min-h-[46px] rounded-xl border border-[#DCE1EA] bg-white pl-3.5 pr-12 text-base sm:text-sm font-semibold font-mono-num tracking-widest text-neutral-950 placeholder:tracking-normal placeholder:font-sans placeholder:font-normal placeholder:text-neutral-400 focus:border-[#0C831F] focus:ring-2 focus:ring-[#0C831F]/15 focus:outline-none ${
                showPinError ? 'user-invalid-fallback' : ''
              }`}
            />
            <button
              type="button"
              aria-pressed={showPin}
              aria-label={showPin ? 'Hide delivery PIN' : 'Show delivery PIN'}
              aria-describedby={toggleWarningId}
              onClick={() => setShowPin((v) => !v)}
              className="absolute right-1.5 w-9 h-9 rounded-lg flex items-center justify-center text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 cursor-pointer"
            >
              {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
            <span id={toggleWarningId} className="sr-only">
              This will display your delivery PIN on the screen.
            </span>
          </div>
          {showPinError && (
            <p id={pinErrorId} className="text-xs font-semibold text-red-700 flex items-center gap-1 pt-0.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Enter your 4 to 6 digit numeric delivery PIN.</span>
            </p>
          )}
        </div>

        {serverError && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl bg-red-50 border border-red-200 px-3 py-2.5 text-xs font-semibold text-red-800 flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 text-red-700 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{serverError}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="blinkit-btn-primary w-full min-h-[48px] rounded-xl text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
        >
          {submitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              <span>Signing In...</span>
            </>
          ) : (
            <>
              <Bike className="w-4 h-4" aria-hidden="true" />
              <span>Sign In as Delivery Partner</span>
            </>
          )}
        </button>
      </form>

      {/* Quick Demo Rider Fill & Driver Google Sign-In */}
      <div className="space-y-2 pt-1">
        <div className="rounded-xl border border-emerald-200/80 bg-[#F0F9F1] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="text-neutral-700">
            <span className="font-extrabold text-neutral-950">Demo Rider:</span>{' '}
            <span className="font-mono-num">9822011223</span> · PIN{' '}
            <span className="font-mono-num font-bold">1234</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setPhone('9822011223');
              setPin('1234');
              setServerError(null);
            }}
            className="rounded-lg bg-white border border-[#0C831F]/30 px-2.5 py-1 font-extrabold text-[#0C831F] hover:bg-emerald-50 cursor-pointer"
          >
            Fill Demo Rider
          </button>
        </div>

        <button
          type="button"
          disabled={googleSubmitting}
          onClick={() => void handleGoogleDriverLogin()}
          className="w-full min-h-[44px] rounded-xl border border-[#DCE1EA] bg-white hover:bg-neutral-50 text-xs font-bold text-neutral-700 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
        >
          {googleSubmitting ? (
            <Loader2 className="w-4 h-4 animate-spin text-[#0C831F]" />
          ) : (
            <ShieldCheck className="w-4 h-4 text-[#0C831F]" />
          )}
          <span>Or sign in with Driver Google Account</span>
        </button>
      </div>
    </div>
  );
};
