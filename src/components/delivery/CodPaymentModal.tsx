import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  Check,
  CheckCircle2,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { formatINR } from '../../utils/pricing';
import { parseApiJsonResponse, tryReadOptionalJson } from '../../utils/http';
import { buildUpiAppIntentUrl, validateUpiUtr } from '../../utils/upiIntent';
import { UpiQrMatrix } from '../UpiQrMatrix';
import type { CodCollectionMethod, DeliveryDriverSession } from '../../types/commerce';
import type { DriverOrderView } from '../../utils/deliveryAuth';

interface CodPaymentModalProps {
  order: DriverOrderView | null;
  initialMode: 'UPI_QR' | 'CASH';
  driver: DeliveryDriverSession;
  onClose: () => void;
}

interface CompletedReceipt {
  orderNumber: string;
  customerName: string;
  amount: number;
  method: CodCollectionMethod;
  transactionRef: string;
  timestamp: string;
  driverName: string;
}

export const CodPaymentModal: React.FC<CodPaymentModalProps> = ({
  order,
  initialMode,
  driver,
  onClose,
}) => {
  const { storeSettings, driverToken, completeDeliveryOrder, showToast } = useStore();
  const [mode, setMode] = useState<'UPI_QR' | 'CASH'>(initialMode);
  const [utrInput, setUtrInput] = useState('');
  const [utrTouched, setUtrTouched] = useState(false);
  const [loadingIntent, setLoadingIntent] = useState(false);
  const [checkingGateway, setCheckingGateway] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<CompletedReceipt | null>(null);

  const [qrIntent, setQrIntent] = useState<{
    gatewayOrderId: string;
    upiUri: string;
    isDemoMode: boolean;
    demoSettlementToken?: { paymentId: string; signature: string };
  } | null>(null);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const utrInputId = useId();
  const qrTabId = useId();
  const cashTabId = useId();

  useEffect(() => {
    setMode(initialMode);
    setUtrInput('');
    setUtrTouched(false);
    setError(null);
    setReceipt(null);
    setQrIntent(null);
  }, [order?.id, initialMode]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (order && !dialog.open) {
      dialog.showModal();
    } else if (!order && dialog.open) {
      dialog.close();
    }
  }, [order]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onClose]);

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
  }, [order]);

  const merchantPayeeName = storeSettings.upiPayeeName || storeSettings.storeName;

  const fallbackExactUpiUri = useMemo(() => {
    if (!order) return '';
    return buildUpiAppIntentUrl({
      appId: 'any',
      upiId: storeSettings.upiId,
      payeeName: merchantPayeeName,
      amount: order.amountToCollect || order.grandTotal,
      transactionRef: order.orderNumber,
      note: `${storeSettings.storeName} COD #${order.orderNumber}`,
    });
  }, [order, storeSettings.upiId, storeSettings.storeName, merchantPayeeName]);

  // Initialize server payment intent whenever QR mode is active for a pending COD order
  useEffect(() => {
    if (!order || mode !== 'UPI_QR' || receipt || qrIntent) return;
    let active = true;
    setLoadingIntent(true);
    fetch('/api/payments/create-order', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(driverToken ? { 'x-driver-token': driverToken } : {}),
      },
      body: JSON.stringify({
        amount: order.amountToCollect || order.grandTotal,
        orderNumber: order.orderNumber,
        idempotencyKey: `cod-doorstep-${order.id}-${order.grandTotal}`,
        method: 'UPI_QR',
        upiId: storeSettings.upiId,
        payeeName: merchantPayeeName,
      }),
    })
      .then((r) => tryReadOptionalJson<{
        gatewayOrderId?: string;
        upiUri?: string;
        isDemoMode?: boolean;
        demoSettlementToken?: { paymentId: string; signature: string };
      }>(r))
      .then((data) => {
        if (!active || !data?.gatewayOrderId) return;
        setQrIntent({
          gatewayOrderId: data.gatewayOrderId,
          upiUri: data.upiUri || fallbackExactUpiUri,
          isDemoMode: Boolean(data.isDemoMode),
          demoSettlementToken: data.demoSettlementToken,
        });
      })
      .catch(() => {
        // Fallback exact-amount UPI URI still works offline
      })
      .finally(() => {
        if (active) setLoadingIntent(false);
      });

    return () => {
      active = false;
    };
  }, [
    order,
    mode,
    receipt,
    qrIntent,
    storeSettings.upiId,
    merchantPayeeName,
    fallbackExactUpiUri,
    driverToken,
  ]);

  if (!order) {
    return <dialog ref={dialogRef} className="blinkit-dialog" />;
  }

  const exactAmount = order.amountToCollect || order.grandTotal;
  const cleanUtr = utrInput.replace(/\D/g, '').slice(0, 12);
  const showUtrError = utrTouched && cleanUtr.length > 0 && !validateUpiUtr(cleanUtr);

  const handleCheckGatewayStatus = async () => {
    if (!qrIntent?.gatewayOrderId || checkingGateway) return;
    setCheckingGateway(true);
    setError(null);
    try {
      const res = await fetch(`/api/payments/status/${encodeURIComponent(qrIntent.gatewayOrderId)}`);
      const data = await tryReadOptionalJson<{
        status?: string;
        transactionRef?: string | null;
      }>(res);
      if (!data) {
        showToast('Waiting for customer UPI scan — confirm below once paid.');
        return;
      }
      if (data.status === 'paid' && data.transactionRef) {
        const done = await completeDeliveryOrder({
          orderId: order.id,
          collectionMethod: 'UPI_QR',
          transactionRef: data.transactionRef,
          gatewayOrderId: qrIntent.gatewayOrderId,
          isDemoPayment: qrIntent.isDemoMode,
        });
        if (done.ok && done.order) {
          setReceipt({
            orderNumber: done.order.orderNumber,
            customerName: done.order.customerName,
            amount: exactAmount,
            method: 'UPI_QR',
            transactionRef: done.order.paymentTransactionId || data.transactionRef,
            timestamp: done.order.collectedAt || new Date().toISOString(),
            driverName: driver.name,
          });
        }
      } else {
        showToast('Not settled via gateway yet. Ask customer to scan QR or enter 12-digit UTR.');
      }
    } catch {
      showToast('Unable to reach server — confirm UTR or payment on customer phone.');
    } finally {
      setCheckingGateway(false);
    }
  };

  const handleConfirmQrPayment = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (submitting) return;
    setError(null);

    if (cleanUtr.length > 0 && !validateUpiUtr(cleanUtr)) {
      setUtrTouched(true);
      setError('Enter a valid 12-digit UPI UTR / Reference number, or leave it blank.');
      return;
    }

    setSubmitting(true);
    try {
      let txRef = '';
      let gatewayId = qrIntent?.gatewayOrderId;

      try {
        const verifyRes = await fetch('/api/delivery/verify-cod-qr', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(driverToken ? { 'x-driver-token': driverToken } : {}),
          },
          body: JSON.stringify({
            gatewayOrderId: qrIntent?.gatewayOrderId,
            orderNumber: order.orderNumber,
            expectedAmount: exactAmount,
            utrNumber: cleanUtr || undefined,
            driverId: driver.driverId,
            driverConfirmed: true,
            paymentId: !cleanUtr ? qrIntent?.demoSettlementToken?.paymentId : undefined,
            signature: !cleanUtr ? qrIntent?.demoSettlementToken?.signature : undefined,
          }),
        });
        const ct = verifyRes.headers.get('content-type') || '';
        if (ct.includes('application/json') && verifyRes.status !== 404 && verifyRes.status !== 405 && verifyRes.status < 500) {
          const verifyData = await parseApiJsonResponse<{
            verified?: boolean;
            transactionRef?: string;
            gatewayOrderId?: string;
          }>(verifyRes, 'Could not confirm doorstep QR payment.');
          if (!verifyRes.ok || !verifyData.verified) {
            setError(verifyData.error || 'Could not confirm doorstep QR payment.');
            return;
          }
          txRef = verifyData.transactionRef || '';
          gatewayId = verifyData.gatewayOrderId || gatewayId;
        } else {
          txRef = cleanUtr
            ? `UTR-${cleanUtr}`
            : `QR-${order.orderNumber}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
        }
      } catch {
        // Offline / local fallback if Express verification API is unreachable
        txRef = cleanUtr
          ? `UTR-${cleanUtr}`
          : `QR-${order.orderNumber}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      }

      const done = await completeDeliveryOrder({
        orderId: order.id,
        collectionMethod: 'UPI_QR',
        transactionRef: txRef,
        gatewayOrderId: gatewayId,
        isDemoPayment: Boolean(qrIntent?.isDemoMode),
      });

      if (!done.ok || !done.order) {
        setError(done.error || 'Failed to complete order.');
        return;
      }

      setReceipt({
        orderNumber: done.order.orderNumber,
        customerName: done.order.customerName,
        amount: exactAmount,
        method: 'UPI_QR',
        transactionRef: done.order.paymentTransactionId || txRef,
        timestamp: done.order.collectedAt || new Date().toISOString(),
        driverName: driver.name,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmCashReceived = async () => {
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const done = await completeDeliveryOrder({
        orderId: order.id,
        collectionMethod: 'CASH',
      });
      if (!done.ok || !done.order) {
        setError(done.error || 'Unable to complete COD cash order.');
        return;
      }
      setReceipt({
        orderNumber: done.order.orderNumber,
        customerName: done.order.customerName,
        amount: exactAmount,
        method: 'CASH',
        transactionRef: done.order.paymentTransactionId || `CASH-${done.order.orderNumber}`,
        timestamp: done.order.collectedAt || new Date().toISOString(),
        driverName: driver.name,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="blinkit-dialog blinkit-dialog-sheet"
    >
      <div className="bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl border border-[#EAECEF] max-h-[92dvh] flex flex-col">
        {/* Top Modal Header */}
        <div className="px-5 py-4 border-b border-[#EAECEF] bg-[#F8FAFC] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#0C831F]">
              {receipt ? 'Payment Confirmation' : 'Cash On Delivery Collection'}
            </p>
            <h1 id={titleId} className="text-base font-extrabold text-neutral-950 truncate">
              Order #{order.orderNumber} · {order.customerName}
            </h1>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close payment collection dialog"
            className="w-9 h-9 rounded-full bg-white border border-[#EAECEF] text-neutral-700 hover:bg-neutral-100 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-4">
          {receipt ? (
            /* PAYMENT CONFIRMATION RECEIPT (Can be shown directly to customer!) */
            <div className="space-y-4 text-center animate-fade-up">
              <div className="w-16 h-16 mx-auto rounded-full bg-[#0C831F] text-white flex items-center justify-center shadow-lg shadow-emerald-600/30 animate-pop">
                <Check className="w-8 h-8 stroke-[3]" />
              </div>

              <div>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#F0F9F1] border border-[#0C831F]/25 px-3 py-1 text-[11px] font-extrabold text-[#0C831F]">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  PAYMENT CONFIRMED &amp; DELIVERED
                </span>
                <p className="mt-2 text-3xl font-extrabold text-neutral-950 font-mono-num">
                  {formatINR(receipt.amount)}
                </p>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Show this payment confirmation to {receipt.customerName}
                </p>
              </div>

              <div className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] p-4 text-left text-xs space-y-2">
                <div className="flex justify-between gap-2">
                  <span className="text-neutral-500">Store</span>
                  <span className="font-bold text-neutral-900">{storeSettings.storeName}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-neutral-500">Order Number</span>
                  <span className="font-mono-num font-extrabold text-neutral-950">#{receipt.orderNumber}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-neutral-500">Payment Mode</span>
                  <span className="font-extrabold text-[#0C831F]">
                    {receipt.method === 'UPI_QR' ? 'Exact-Amount UPI QR' : 'Cash Received'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-neutral-500">Confirmation Ref</span>
                  <span className="font-mono-num font-bold text-neutral-900">{receipt.transactionRef}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-neutral-500">Collected By</span>
                  <span className="font-semibold text-neutral-800">{receipt.driverName}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-neutral-500">Confirmed At</span>
                  <span className="font-mono-num text-neutral-700">
                    {new Date(receipt.timestamp).toLocaleString('en-IN', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </span>
                </div>
              </div>

              <button
                type="button"
                autoFocus
                onClick={onClose}
                className="blinkit-btn-primary w-full min-h-[48px] rounded-xl text-sm font-extrabold cursor-pointer"
              >
                Done &amp; Back to Route
              </button>
            </div>
          ) : (
            <>
              {/* Exact Amount Banner */}
              <div className="rounded-2xl bg-[#FFFBEB] border border-amber-300/80 px-4 py-3 flex items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-amber-900">
                    Exact Amount to Collect
                  </p>
                  <p className="text-xs text-amber-800 mt-0.5">
                    {order.bagItems.length} item{order.bagItems.length === 1 ? '' : 's'} ({order.totalItemUnits} units)
                  </p>
                </div>
                <span className="text-2xl font-extrabold font-mono-num text-neutral-950">
                  {formatINR(exactAmount)}
                </span>
              </div>

              {/* Payment Method Tabs (UPI QR vs Cash Received) */}
              <div
                {...({ focusgroup: 'tablist nomemory' } as Record<string, string>)}
                role="tablist"
                aria-label="Doorstep COD collection method"
                className="dk-tablist grid grid-cols-2 gap-1.5 rounded-2xl bg-[#F4F6FB] p-1 border border-[#EAECEF]"
              >
                <button
                  id={qrTabId}
                  type="button"
                  role="tab"
                  aria-selected={mode === 'UPI_QR'}
                  {...(mode === 'UPI_QR' ? { focusgroupstart: '' } : {})}
                  onClick={() => {
                    setMode('UPI_QR');
                    setError(null);
                  }}
                  className={`min-h-[44px] rounded-xl px-3 py-2 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    mode === 'UPI_QR'
                      ? 'bg-white text-[#0C831F] shadow-2xs'
                      : 'text-neutral-600 hover:text-neutral-950'
                  }`}
                >
                  <QrCode className="w-4 h-4" aria-hidden="true" />
                  <span>Show UPI QR</span>
                </button>
                <button
                  id={cashTabId}
                  type="button"
                  role="tab"
                  aria-selected={mode === 'CASH'}
                  {...(mode === 'CASH' ? { focusgroupstart: '' } : {})}
                  onClick={() => {
                    setMode('CASH');
                    setError(null);
                  }}
                  className={`min-h-[44px] rounded-xl px-3 py-2 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    mode === 'CASH'
                      ? 'bg-white text-[#0C831F] shadow-2xs'
                      : 'text-neutral-600 hover:text-neutral-950'
                  }`}
                >
                  <Banknote className="w-4 h-4" aria-hidden="true" />
                  <span>Cash Received</span>
                </button>
              </div>

              {error && (
                <div
                  role="status"
                  aria-live="polite"
                  className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-semibold text-red-800 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-red-700 mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              {/* TAB PANEL 1: EXACT-AMOUNT DYNAMIC UPI QR */}
              <div
                role="tabpanel"
                aria-labelledby={qrTabId}
                hidden={mode !== 'UPI_QR'}
                tabIndex={mode === 'UPI_QR' ? 0 : undefined}
              >
                <form onSubmit={(e) => void handleConfirmQrPayment(e)} className="space-y-4">
                  <div className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] p-4 flex flex-col items-center text-center space-y-3">
                    <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#0C831F]">
                      <QrCode className="w-4 h-4" />
                      <span>Scan with GPay / PhonePe / Paytm / BHIM</span>
                    </div>

                    <div className="relative">
                      <UpiQrMatrix
                        forceDynamicQr
                        value={qrIntent?.upiUri || fallbackExactUpiUri}
                        size={208}
                        payeeName={merchantPayeeName}
                      />
                      {loadingIntent && (
                        <div className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-neutral-500">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          <span>Syncing server payment session...</span>
                        </div>
                      )}
                    </div>

                    <div className="space-y-0.5">
                      <p className="text-sm font-extrabold text-neutral-950 tabular-nums">
                        Exact Amount: {formatINR(exactAmount)}
                      </p>
                      <p className="text-[11px] font-semibold text-neutral-600">
                        Payee: {merchantPayeeName} · <span className="font-mono-num">{storeSettings.upiId}</span>
                      </p>
                      <p className="text-[11px] text-neutral-500">
                        Amount {formatINR(exactAmount)} is locked automatically inside this QR code.
                      </p>
                    </div>

                    {qrIntent?.gatewayOrderId && (
                      <button
                        type="button"
                        disabled={checkingGateway}
                        onClick={() => void handleCheckGatewayStatus()}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE1EA] bg-white px-3.5 py-1.5 text-xs font-bold text-neutral-800 hover:bg-neutral-50 cursor-pointer disabled:opacity-60"
                      >
                        {checkingGateway ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0C831F]" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5 text-[#0C831F]" />
                        )}
                        <span>Check Live Payment Status</span>
                      </button>
                    )}
                  </div>

                  {/* Optional 12-digit UTR from customer confirmation */}
                  <div className="space-y-1">
                    <label htmlFor={utrInputId} className="block text-xs font-bold text-neutral-800">
                      Customer 12-Digit UPI UTR / Ref No. (Optional)
                    </label>
                    <span className="block text-[11px] text-neutral-500">
                      Check the payment confirmation on customer&apos;s phone and enter UTR if visible
                    </span>
                    <input
                      id={utrInputId}
                      type="text"
                      inputMode="numeric"
                      maxLength={12}
                      value={cleanUtr}
                      aria-invalid={showUtrError ? 'true' : 'false'}
                      onBlur={() => setUtrTouched(true)}
                      onChange={(e) => {
                        setUtrInput(e.target.value.replace(/\D/g, '').slice(0, 12));
                        if (error) setError(null);
                      }}
                      placeholder="e.g. 412345678901"
                      className={`dk-validated w-full min-h-[46px] rounded-xl border border-[#DCE1EA] bg-white px-3.5 text-base sm:text-sm font-mono-num font-semibold text-neutral-950 focus:border-[#0C831F] focus:ring-2 focus:ring-[#0C831F]/15 focus:outline-none ${
                        showUtrError ? 'user-invalid-fallback' : ''
                      }`}
                    />
                    {showUtrError && (
                      <p className="text-xs font-semibold text-red-700">
                        UTR must be exactly 12 digits (or leave empty to confirm visually).
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="blinkit-btn-primary w-full min-h-[48px] rounded-xl px-4 text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Confirming QR Payment...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Confirm QR Payment ({formatINR(exactAmount)}) &amp; Complete</span>
                      </>
                    )}
                  </button>
                </form>
              </div>

              {/* TAB PANEL 2: CASH RECEIVED */}
              <div
                role="tabpanel"
                aria-labelledby={cashTabId}
                hidden={mode !== 'CASH'}
                tabIndex={mode === 'CASH' ? 0 : undefined}
              >
                <div className="space-y-4">
                  <div className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] p-5 text-center space-y-2">
                    <div className="w-12 h-12 mx-auto rounded-2xl bg-[#F0F9F1] text-[#0C831F] flex items-center justify-center">
                      <Banknote className="w-6 h-6" />
                    </div>
                    <p className="text-xs font-bold text-neutral-600">
                      Collect cash in hand from <strong className="text-neutral-950">{order.customerName}</strong>
                    </p>
                    <p className="text-3xl font-extrabold font-mono-num text-neutral-950">
                      {formatINR(exactAmount)}
                    </p>
                    <p className="text-[11px] text-neutral-500 max-w-xs mx-auto leading-relaxed">
                      Verify cash notes before tapping below. This will mark the order as{' '}
                      <strong>Paid &amp; Delivered</strong> and show the payment confirmation receipt.
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleConfirmCashReceived()}
                    className="blinkit-btn-primary w-full min-h-[48px] rounded-xl px-4 text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Completing Order...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Cash Received ({formatINR(exactAmount)}) &amp; Complete Order</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
};
