import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Bike, ChevronLeft, ShieldCheck, Store, User } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { validateIndianPhone } from '../../utils/pricing';
import { ProductVisual } from '../ProductVisual';
import { StoreLogo } from '../StoreLogo';
import { DeliveryLoginForm } from '../delivery/DeliveryLoginForm';

type LoginRoleTab = 'customer' | 'delivery' | 'admin';

interface PhoneLoginDialogProps {
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  onSwitchToDelivery?: () => void;
  onSwitchToAdmin?: () => void;
  initialRole?: LoginRoleTab;
}

export const PhoneLoginDialog: React.FC<PhoneLoginDialogProps> = ({
  open,
  onClose,
  onSuccess,
  onSwitchToDelivery,
  onSwitchToAdmin,
  initialRole = 'customer',
}) => {
  const {
    products,
    requestCustomerPhoneOtp,
    verifyCustomerPhoneOtp,
    signInWithGoogle,
    storeSettings,
  } = useStore();
  const [roleTab, setRoleTab] = useState<LoginRoleTab>(initialRole);
  const [phoneInput, setPhoneInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [otpStep, setOtpStep] = useState<'phone' | 'otp'>('phone');
  const [otpInput, setOtpInput] = useState('');
  const [previewOtpCode, setPreviewOtpCode] = useState<string | null>(null);
  const [submittingOtp, setSubmittingOtp] = useState(false);
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const customerTabId = useId();
  const deliveryTabId = useId();
  const adminTabId = useId();

  useEffect(() => {
    if (open) {
      setRoleTab(initialRole);
    }
  }, [open, initialRole]);

  const tileProducts = useMemo(() => products.filter((p) => p.active && p.imageUrl).slice(0, 8), [products]);
  const cleanedPhone = phoneInput.replace(/\D/g, '').slice(0, 10);
  const isPhoneValid = validateIndianPhone(cleanedPhone);
  const showPhoneError = phoneTouched && !isPhoneValid && Boolean(error);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const onCloseEvt = () => {
      dialog.returnValue = '';
      setError(null);
      setPhoneTouched(false);
      setOtpStep('phone');
      setOtpInput('');
      setPreviewOtpCode(null);
      onCloseRef.current();
    };
    dialog.addEventListener('close', onCloseEvt);
    return () => dialog.removeEventListener('close', onCloseEvt);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
    const outside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = outside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && outside(e)) dialog.close();
    };
    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, [open]);

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhoneTouched(true);
    setError(null);
    if (!isPhoneValid) {
      setError('Enter a valid 10-digit Indian mobile number starting with 6–9.');
      return;
    }
    setSubmittingOtp(true);
    try {
      const res = await requestCustomerPhoneOtp(cleanedPhone);
      if (!res.ok) {
        setError(res.error || 'Unable to send OTP.');
        return;
      }
      setPreviewOtpCode(res.previewOtp || null);
      setOtpStep('otp');
    } finally {
      setSubmittingOtp(false);
    }
  };

  const handleVerifyOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanOtp = otpInput.replace(/\D/g, '').slice(0, 6);
    if (cleanOtp.length !== 6) {
      setError('Enter the 6-digit OTP verification code.');
      return;
    }
    setSubmittingOtp(true);
    try {
      const res = await verifyCustomerPhoneOtp(cleanedPhone, cleanOtp, nameInput.trim() || undefined);
      if (!res.ok) {
        setError(res.error || 'Incorrect OTP code.');
        return;
      }
      setOtpStep('phone');
      setOtpInput('');
      setPreviewOtpCode(null);
      onClose();
      onSuccess?.();
    } finally {
      setSubmittingOtp(false);
    }
  };

  const roleTabs: Array<{
    id: LoginRoleTab;
    tabDomId: string;
    label: string;
    Icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'customer', tabDomId: customerTabId, label: 'Customer', Icon: User },
    { id: 'delivery', tabDomId: deliveryTabId, label: 'Delivery Guy', Icon: Bike },
    { id: 'admin', tabDomId: adminTabId, label: 'Store Admin', Icon: Store },
  ];

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="blinkit-dialog blinkit-dialog-sheet"
    >
      <div className="bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl border border-[#EAECEF] max-h-[90dvh] overflow-y-auto">
        {/* Top Playful Grocery Showcase Grid */}
        <div className="relative bg-gradient-to-b from-[#F4FAFC] via-[#F7FBFC] to-white px-4 pt-4 pb-3">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign-in dialog"
            className="absolute top-3.5 left-3.5 z-10 w-9 h-9 rounded-full bg-white shadow-md border border-[#EAECEF] flex items-center justify-center text-neutral-800 hover:bg-neutral-50 cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          <div className="grid grid-cols-4 gap-2 max-w-md mx-auto pt-2 opacity-95">
            {tileProducts.map((p) => (
              <div
                key={p.id}
                className="aspect-square rounded-2xl bg-[#EEF6FA] border border-white p-1.5 overflow-hidden shadow-2xs"
              >
                <ProductVisual
                  src={p.imageUrl}
                  alt=""
                  categoryId={p.categoryId}
                  compact
                  className="w-full h-full rounded-xl"
                />
              </div>
            ))}
          </div>
        </div>

        {/* Center Brand & Role Switcher Tabs */}
        <div className="px-5 sm:px-6 pb-6 pt-2 text-center space-y-4">
          <div className="inline-flex flex-col items-center">
            <div className="w-12 h-12 rounded-2xl bg-[#F8CB46] p-1.5 shadow-sm flex items-center justify-center mb-2">
              <StoreLogo size="md" decorative />
            </div>
            <h1 id={titleId} className="text-lg sm:text-xl font-extrabold text-neutral-950 tracking-tight">
              {roleTab === 'delivery'
                ? 'Delivery Partner Login'
                : roleTab === 'admin'
                  ? 'Store Owner & Staff Login'
                  : "Kolhapur's trusted same-day kirana"}
            </h1>
            <p className="text-xs font-semibold text-neutral-500 mt-0.5">
              {roleTab === 'delivery'
                ? `Sign in to view your assigned routes & COD QR collection`
                : roleTab === 'admin'
                  ? `Manage ${storeSettings.storeName} orders, inventory, and staff`
                  : `Log in or sign up to sync addresses & savings at ${storeSettings.storeName}`}
            </p>
          </div>

          {/* Accessible Role Tabs (Customer | Delivery Guy | Store Admin) */}
          <div className="max-w-sm mx-auto">
            <div
              {...({ focusgroup: 'tablist nomemory' } as Record<string, string>)}
              role="tablist"
              aria-label="Choose account login type"
              className="dk-tablist flex items-stretch gap-1 rounded-2xl bg-[#F4F6FB] p-1 border border-[#EAECEF]"
            >
              {roleTabs.map(({ id, tabDomId, label, Icon }) => {
                const selected = roleTab === id;
                return (
                  <button
                    key={id}
                    id={tabDomId}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    {...(selected ? { focusgroupstart: '' } : {})}
                    onClick={() => {
                      setRoleTab(id);
                      setError(null);
                    }}
                    className={`flex-1 min-h-[40px] rounded-xl px-2 py-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                      selected
                        ? 'bg-white text-[#0C831F] shadow-2xs'
                        : 'text-neutral-600 hover:text-neutral-950'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* PANEL 1: CUSTOMER LOGIN */}
          <div
            role="tabpanel"
            aria-labelledby={customerTabId}
            hidden={roleTab !== 'customer'}
            tabIndex={roleTab === 'customer' ? 0 : undefined}
          >
            <div className="max-w-sm mx-auto space-y-3">
              {otpStep === 'phone' ? (
                <form onSubmit={handleRequestOtp} noValidate className="space-y-3 text-left">
                  <div className="flex items-center gap-2">
                    <div className="h-[46px] px-3 rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] flex items-center gap-1.5 shrink-0 text-sm font-bold text-neutral-800">
                      <span aria-hidden="true">🇮🇳</span>
                      <span>+91</span>
                    </div>
                    <input
                      type="tel"
                      inputMode="numeric"
                      autoFocus={roleTab === 'customer'}
                      autoComplete="tel-national"
                      enterKeyHint="next"
                      maxLength={10}
                      value={cleanedPhone}
                      aria-invalid={showPhoneError ? 'true' : 'false'}
                      onBlur={() => setPhoneTouched(true)}
                      onChange={(e) => {
                        setPhoneInput(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="Enter 10-digit mobile"
                      aria-label="10-digit Indian mobile number"
                      className="dk-validated flex-1 h-[46px] rounded-xl border border-[#DCE1EA] bg-white px-3.5 text-base sm:text-sm font-semibold font-mono-num text-neutral-950 placeholder:font-sans placeholder:font-normal placeholder:text-neutral-400 focus:border-[#0C831F] focus:ring-2 focus:ring-[#0C831F]/15 focus:outline-none"
                    />
                  </div>

                  <input
                    type="text"
                    autoComplete="name"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="Your name (optional)"
                    aria-label="Your name"
                    className="w-full h-[42px] rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3.5 text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:bg-white focus:border-[#0C831F] focus:outline-none"
                  />

                  {error && <p role="alert" className="text-xs font-semibold text-red-600">{error}</p>}

                  <button
                    type="submit"
                    disabled={submittingOtp}
                    className="blinkit-btn-primary w-full h-[46px] rounded-xl text-sm font-extrabold transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {submittingOtp ? 'Sending OTP...' : 'Get Verification OTP'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtpSubmit} noValidate className="space-y-3 text-left">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-neutral-600">
                      OTP sent to <strong className="font-mono-num text-neutral-950">+91 {cleanedPhone}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setOtpStep('phone');
                        setOtpInput('');
                        setError(null);
                      }}
                      className="font-bold text-[#0C831F] hover:underline cursor-pointer"
                    >
                      Change
                    </button>
                  </div>

                  {previewOtpCode && (
                    <div className="rounded-xl bg-[#F0F9F1] border border-[#0C831F]/25 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                      <span className="text-[#0A6B19] font-semibold">
                        Demo SMS Code: <strong className="font-mono-num">{previewOtpCode}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => setOtpInput(previewOtpCode)}
                        className="rounded-lg bg-white border border-[#0C831F]/30 px-2 py-0.5 text-[11px] font-extrabold text-[#0C831F] hover:bg-emerald-50 cursor-pointer"
                      >
                        Fill Code
                      </button>
                    </div>
                  )}

                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    maxLength={6}
                    value={otpInput}
                    onChange={(e) => {
                      setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                      if (error) setError(null);
                    }}
                    placeholder="Enter 6-digit OTP"
                    aria-label="6-digit OTP verification code"
                    className="w-full h-[46px] rounded-xl border border-[#DCE1EA] bg-white px-3.5 text-center tracking-[0.35em] text-base font-extrabold font-mono-num text-neutral-950 placeholder:tracking-normal placeholder:font-sans placeholder:font-normal placeholder:text-neutral-400 focus:border-[#0C831F] focus:ring-2 focus:ring-[#0C831F]/15 focus:outline-none"
                  />

                  {error && <p role="alert" className="text-xs font-semibold text-red-600">{error}</p>}

                  <button
                    type="submit"
                    disabled={submittingOtp}
                    className="blinkit-btn-primary w-full h-[46px] rounded-xl text-sm font-extrabold transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {submittingOtp ? 'Verifying...' : 'Verify OTP & Sign In'}
                  </button>
                </form>
              )}

              <div className="pt-1 space-y-2">
                <button
                  type="button"
                  onClick={async () => {
                    await signInWithGoogle();
                    onClose();
                    onSuccess?.();
                  }}
                  className="w-full h-[44px] rounded-xl border border-[#DCE1EA] bg-white hover:bg-neutral-50 text-xs font-bold text-neutral-700 inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4 text-[#0C831F]" />
                  Or continue with Google Account
                </button>
                <p className="text-[10.5px] text-neutral-400 leading-relaxed">
                  By continuing, you agree to {storeSettings.storeName}&apos;s neighbourhood delivery terms.
                </p>
              </div>
            </div>
          </div>

          {/* PANEL 2: DELIVERY PARTNER LOGIN */}
          <div
            role="tabpanel"
            aria-labelledby={deliveryTabId}
            hidden={roleTab !== 'delivery'}
            tabIndex={roleTab === 'delivery' ? 0 : undefined}
          >
            <div className="max-w-sm mx-auto">
              <DeliveryLoginForm
                compact
                onSuccess={() => {
                  onClose();
                  onSwitchToDelivery?.();
                }}
              />
            </div>
          </div>

          {/* PANEL 3: STORE ADMIN / STAFF LOGIN */}
          <div
            role="tabpanel"
            aria-labelledby={adminTabId}
            hidden={roleTab !== 'admin'}
            tabIndex={roleTab === 'admin' ? 0 : undefined}
          >
            <div className="max-w-sm mx-auto space-y-3 text-left">
              <div className="rounded-2xl border border-[#0C831F]/25 bg-[#F0F9F1] p-3.5 text-xs text-neutral-700 space-y-1">
                <p className="font-extrabold text-neutral-950">Store Owner &amp; Backoffice Staff</p>
                <p className="text-[11px] leading-relaxed">
                  Sign in with your verified Google account to manage orders, assign delivery riders, update stock, and reconcile payments.
                </p>
              </div>

              <button
                type="button"
                onClick={async () => {
                  await signInWithGoogle();
                  onClose();
                  onSwitchToAdmin?.();
                }}
                className="apple-btn-primary w-full min-h-[46px] rounded-xl text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Sign In with Google &amp; Open Admin</span>
              </button>

              {onSwitchToAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSwitchToAdmin();
                  }}
                  className="w-full min-h-[42px] rounded-xl border border-[#DCE1EA] bg-white hover:bg-neutral-50 text-xs font-bold text-neutral-700 cursor-pointer"
                >
                  Open Store Operations Workspace
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
};
