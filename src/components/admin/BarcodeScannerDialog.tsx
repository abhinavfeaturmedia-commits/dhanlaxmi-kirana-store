import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  ExternalLink,
  Flashlight,
  FlashlightOff,
  ImageUp,
  Keyboard,
  Loader2,
  PackageCheck,
  QrCode,
  RefreshCw,
  ScanBarcode,
  ShieldCheck,
  Sparkles,
  SwitchCamera,
  X,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import type {
  BarcodeLookupResponse,
  BarcodeProductSuggestion,
} from '../../utils/barcode';
import { formatINR } from '../../utils/pricing';
import { ProductVisual } from '../ProductVisual';
import type { Product } from '../../types/commerce';

interface NativeDetectedBarcode {
  rawValue?: string;
  format?: string;
}

interface NativeBarcodeDetector {
  detect(source: ImageBitmapSource): Promise<NativeDetectedBarcode[]>;
}

interface NativeBarcodeDetectorCtor {
  new (options?: { formats?: string[] }): NativeBarcodeDetector;
  getSupportedFormats?: () => Promise<string[]>;
}

const SUPPORTED_NATIVE_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'itf',
  'qr_code',
];

interface BarcodeScannerDialogProps {
  open: boolean;
  /** Optional raw barcode passed in from the Edit Product form's Lookup button. */
  initialCode?: string | null;
  /** Whether the user is editing an existing product (defaults "Use photo" checkbox off if it already has a photo). */
  hasExistingPhoto?: boolean;
  onClose: () => void;
  /** Called when the owner clicks "Open Existing Product" on a duplicate match. */
  onOpenExistingProduct: (product: Product) => void;
  /** Called when the owner confirms applying fetched/scanned details to the Add/Edit form. */
  onApplySuggestion: (suggestion: BarcodeProductSuggestion, usePhoto: boolean) => void;
}

type ScannerMode = 'camera' | 'lookup' | 'result';

export const BarcodeScannerDialog: React.FC<BarcodeScannerDialogProps> = ({
  open,
  initialCode = null,
  hasExistingPhoto = false,
  onClose,
  onOpenExistingProduct,
  onApplySuggestion,
}) => {
  const { lookupProductBarcode, categories, showToast } = useStore();

  const dialogRef = useRef<HTMLDialogElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const zxingControlsRef = useRef<{ stop: () => void } | null>(null);
  const isMountedRef = useRef(true);
  const scanningActiveRef = useRef(false);
  const lastHandledRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const titleId = useId();
  const manualInputId = useId();

  const [mode, setMode] = useState<ScannerMode>('camera');
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [decoderLabel, setDecoderLabel] = useState<string>('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [decodingPhoto, setDecodingPhoto] = useState(false);

  const [manualCode, setManualCode] = useState('');
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [activeCode, setActiveCode] = useState('');
  const [result, setResult] = useState<BarcodeLookupResponse | null>(null);
  const [useFetchedPhoto, setUseFetchedPhoto] = useState(true);

  const stopCamera = useCallback(() => {
    scanningActiveRef.current = false;
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (zxingControlsRef.current) {
      try {
        zxingControlsRef.current.stop();
      } catch {
        // Ignore stop race
      }
      zxingControlsRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
    setCameraStarting(false);
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const runBarcodeLookup = useCallback(
    async (rawCode: string) => {
      const clean = rawCode.trim();
      if (!clean) {
        setLookupError('Enter or scan a valid barcode or QR code.');
        return;
      }
      stopCamera();
      setLookupError(null);
      setActiveCode(clean);
      setResult(null);
      setMode('lookup');

      try {
        navigator.vibrate?.(70);
      } catch {
        // Haptic not available
      }

      try {
        const res = await lookupProductBarcode(clean);
        if (!isMountedRef.current) return;
        setResult(res);
        setUseFetchedPhoto(Boolean(res.suggestion?.imageUrl && !hasExistingPhoto));
        setMode('result');
      } catch (err) {
        if (!isMountedRef.current) return;
        setLookupError(
          err instanceof Error && err.message
            ? err.message
            : 'Could not look up that barcode right now. Please try again.'
        );
        setMode('camera');
      }
    },
    [stopCamera, lookupProductBarcode, hasExistingPhoto]
  );

  const handleDecodedCode = useCallback(
    (rawValue: string) => {
      const clean = rawValue.trim();
      if (!clean || !scanningActiveRef.current) return;
      const now = Date.now();
      if (lastHandledRef.current.code === clean && now - lastHandledRef.current.at < 2000) {
        return;
      }
      lastHandledRef.current = { code: clean, at: now };
      void runBarcodeLookup(clean);
    },
    [runBarcodeLookup]
  );

  const getUsableNativeDetector = useCallback(async (): Promise<NativeBarcodeDetector | null> => {
    const Ctor = (window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor })
      .BarcodeDetector;
    if (!Ctor) return null;
    try {
      let usableFormats = SUPPORTED_NATIVE_FORMATS;
      if (typeof Ctor.getSupportedFormats === 'function') {
        const supported = await Ctor.getSupportedFormats();
        if (!supported.includes('ean_13') || !supported.includes('qr_code')) {
          return null;
        }
        usableFormats = SUPPORTED_NATIVE_FORMATS.filter((f) => supported.includes(f));
      }
      return new Ctor({ formats: usableFormats });
    } catch {
      return null;
    }
  }, []);

  const createZxingReader = useCallback(async () => {
    const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
      import('@zxing/browser'),
      import('@zxing/library'),
    ]);
    const hints = new Map<unknown, unknown>();
    hints.set(DecodeHintType.TRY_HARDER, true);
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39,
      BarcodeFormat.ITF,
      BarcodeFormat.QR_CODE,
    ]);
    return new BrowserMultiFormatReader(hints as never);
  }, []);

  const startCamera = useCallback(
    async (preferredFacing: 'environment' | 'user') => {
      stopCamera();
      setCameraError(null);
      setLookupError(null);

      if (typeof window !== 'undefined' && !window.isSecureContext) {
        setCameraError(
          'Live camera needs a secure HTTPS connection on phones. Use "Scan from Photo" or type the barcode below!'
        );
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          'This browser does not support live camera access. Use "Scan from Photo" or type the barcode below!'
        );
        return;
      }

      setCameraStarting(true);
      scanningActiveRef.current = true;

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: preferredFacing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        if (!isMountedRef.current || !scanningActiveRef.current || !dialogRef.current?.open) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }

        streamRef.current = stream;
        const videoTrack = stream.getVideoTracks()[0];
        const caps = videoTrack?.getCapabilities?.() as { torch?: boolean } | undefined;
        setTorchSupported(Boolean(caps?.torch));

        // Enumerate devices after permission granted so count is accurate
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = devices.filter((d) => d.kind === 'videoinput');
          setHasMultipleCameras(videoInputs.length > 1);
        } catch {
          setHasMultipleCameras(false);
        }

        const videoEl = videoRef.current;
        if (!videoEl) {
          stopCamera();
          return;
        }
        videoEl.srcObject = stream;
        videoEl.muted = true;
        videoEl.playsInline = true;
        await videoEl.play();

        if (!isMountedRef.current || !scanningActiveRef.current) {
          stopCamera();
          return;
        }

        setCameraStarting(false);
        setCameraReady(true);

        const nativeDetector = await getUsableNativeDetector();
        if (!isMountedRef.current || !scanningActiveRef.current) {
          stopCamera();
          return;
        }

        if (nativeDetector) {
          setDecoderLabel('Fast built-in scanner');
          const tick = async () => {
            if (!isMountedRef.current || !scanningActiveRef.current || !videoRef.current) return;
            try {
              if (videoRef.current.readyState >= 2) {
                const found = await nativeDetector.detect(videoRef.current);
                const firstRaw = found.find((b) => b.rawValue?.trim())?.rawValue;
                if (firstRaw) {
                  handleDecodedCode(firstRaw);
                  return;
                }
              }
            } catch {
              // Transient frame decode failure — continue polling smoothly
            }
            if (isMountedRef.current && scanningActiveRef.current) {
              pollTimerRef.current = window.setTimeout(() => {
                void tick();
              }, 140);
            }
          };
          void tick();
        } else {
          setDecoderLabel('Universal ZXing scanner');
          const reader = await createZxingReader();
          if (!isMountedRef.current || !scanningActiveRef.current || !videoRef.current) {
            stopCamera();
            return;
          }
          const controls = await reader.decodeFromStream(stream, videoRef.current, (decoded) => {
            if (decoded && scanningActiveRef.current) {
              const text = decoded.getText();
              if (text?.trim()) {
                handleDecodedCode(text);
              }
            }
          });
          zxingControlsRef.current = controls;
          if (!scanningActiveRef.current) {
            controls.stop();
            zxingControlsRef.current = null;
          }
        }
      } catch (err) {
        if (!isMountedRef.current) return;
        stopCamera();
        const name =
          typeof err === 'object' && err && 'name' in err ? String((err as { name: unknown }).name) : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError(
            'Camera permission was blocked. Allow camera access in browser settings, tap "Scan from Photo", or type the barcode below.'
          );
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setCameraError(
            'No camera found on this device. Tap "Scan from Photo" or type the barcode / use a USB scanner below.'
          );
        } else {
          setCameraError(
            'Could not start camera right now. Tap "Scan from Photo" or type the barcode below.'
          );
        }
      }
    },
    [stopCamera, getUsableNativeDetector, createZxingReader, handleDecodedCode]
  );

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next }] as unknown as MediaTrackConstraintSet[],
      });
      setTorchOn(next);
    } catch {
      showToast('Flashlight is not available on this camera.');
    }
  };

  const handleSwitchCamera = () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    void startCamera(next);
  };

  const handlePhotoSelected = async (file: File | null | undefined) => {
    if (!file) return;
    setDecodingPhoto(true);
    setCameraError(null);
    setLookupError(null);
    stopCamera();

    const objectUrl = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.decoding = 'async';
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Could not read that image file.'));
        img.src = objectUrl;
      });

      // Downscale giant camera photos safely so decoding is fast on budget phones
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
      canvas.height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);

      let foundText = '';

      const nativeDetector = await getUsableNativeDetector();
      if (nativeDetector) {
        try {
          const hits = await nativeDetector.detect(canvas);
          foundText = hits.find((h) => h.rawValue?.trim())?.rawValue?.trim() || '';
        } catch {
          // Fall through to ZXing
        }
      }

      if (!foundText) {
        const reader = await createZxingReader();
        try {
          const hit = await reader.decodeFromCanvas(canvas);
          foundText = hit.getText().trim();
        } catch {
          foundText = '';
        }
      }

      if (!isMountedRef.current) return;
      if (foundText) {
        await runBarcodeLookup(foundText);
      } else {
        setCameraError(
          'Could not read a barcode or QR code from that photo. Take a closer, well-lit flat photo of the straight barcode lines — or type the digits below.'
        );
        setMode('camera');
      }
    } catch {
      if (isMountedRef.current) {
        setCameraError('Could not load that image. Please pick a JPG, PNG, or WebP photo.');
      }
    } finally {
      URL.revokeObjectURL(objectUrl);
      if (photoInputRef.current) photoInputRef.current.value = '';
      if (isMountedRef.current) setDecodingPhoto(false);
    }
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopCamera();
    };
  }, [stopCamera]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setResult(null);
      setLookupError(null);
      setCameraError(null);
      setManualCode('');
      dlg.showModal();
      if (initialCode && initialCode.trim()) {
        setManualCode(initialCode.trim());
        void runBarcodeLookup(initialCode.trim());
      } else {
        setMode('camera');
        void startCamera(facingMode);
      }
    } else if (!open && dlg.open) {
      stopCamera();
      dlg.close();
    }
    // Intentionally drive startup only when `open` transitions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialCode]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    const handleClose = () => {
      dlg.returnValue = '';
      stopCamera();
      onClose();
    };
    dlg.addEventListener('close', handleClose);
    return () => dlg.removeEventListener('close', handleClose);
  }, [stopCamera, onClose]);

  // Safari light-dismiss fallback for closedby="any"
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

  const matchedCategoryName = result?.suggestion?.categoryId
    ? categories.find((c) => c.id === result.suggestion?.categoryId)?.name
    : undefined;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="blinkit-dialog blinkit-dialog-sheet"
    >
      {open && (
        <div className="bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAECEF] shadow-2xl w-full max-h-[92dvh] flex flex-col overflow-hidden">
          {/* Header */}
          <div className="bg-white px-5 py-3.5 border-b border-[#EAECEF] flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-8 h-8 rounded-xl bg-[#F0F9F1] text-[#0C831F] flex items-center justify-center shrink-0">
                <ScanBarcode className="w-4 h-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h1 id={titleId} className="text-base font-extrabold text-neutral-950 truncate">
                  Scan Barcode or QR
                </h1>
                <p className="text-[11px] text-neutral-500 truncate">
                  Auto-fills product info from your store or free databases
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close barcode scanner"
              onClick={() => dialogRef.current?.close()}
              className="apple-btn w-9 h-9 rounded-full bg-neutral-100 text-neutral-700 hover:bg-neutral-200 flex items-center justify-center cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {/* Body */}
          <div className="p-4 sm:p-5 overflow-y-auto space-y-4 text-xs safe-sheet-bottom">
            {mode === 'camera' && (
              <>
                {/* Live Camera Viewfinder */}
                <div className="relative rounded-2xl overflow-hidden bg-neutral-950 aspect-[4/3] sm:aspect-[16/10] flex items-center justify-center border border-black/10">
                  <video
                    ref={videoRef}
                    muted
                    playsInline
                    className={`w-full h-full object-cover ${cameraReady ? 'opacity-100' : 'opacity-0'}`}
                  />

                  {/* Viewfinder guide frame */}
                  {cameraReady && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 flex items-center justify-center"
                    >
                      <div className="w-[74%] h-[54%] max-w-[300px] max-h-[190px] rounded-2xl border-2 border-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.42)] relative">
                        <div className="absolute left-3 right-3 top-1/2 -translate-y-1/2 h-0.5 bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.9)]" />
                      </div>
                    </div>
                  )}

                  {/* Camera Controls Overlay */}
                  {cameraReady && (torchSupported || hasMultipleCameras) && (
                    <div className="absolute top-3 right-3 flex items-center gap-2">
                      {torchSupported && (
                        <button
                          type="button"
                          onClick={() => void handleToggleTorch()}
                          aria-label={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
                          className="w-9 h-9 rounded-full bg-black/65 text-white hover:bg-black/80 flex items-center justify-center cursor-pointer"
                        >
                          {torchOn ? (
                            <FlashlightOff className="w-4 h-4" />
                          ) : (
                            <Flashlight className="w-4 h-4" />
                          )}
                        </button>
                      )}
                      {hasMultipleCameras && (
                        <button
                          type="button"
                          onClick={handleSwitchCamera}
                          aria-label="Switch camera"
                          className="w-9 h-9 rounded-full bg-black/65 text-white hover:bg-black/80 flex items-center justify-center cursor-pointer"
                        >
                          <SwitchCamera className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  )}

                  {cameraReady && decoderLabel && (
                    <span className="absolute bottom-2.5 left-1/2 -translate-x-1/2 rounded-full bg-black/65 text-white px-3 py-1 text-[10.5px] font-semibold whitespace-nowrap">
                      Point at barcode or QR · {decoderLabel}
                    </span>
                  )}

                  {(cameraStarting || decodingPhoto) && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white bg-neutral-950/90 px-4 text-center">
                      <Loader2 className="w-6 h-6 animate-spin text-emerald-400" aria-hidden="true" />
                      <p className="text-xs font-bold">
                        {decodingPhoto ? 'Reading barcode from photo...' : 'Starting camera...'}
                      </p>
                    </div>
                  )}

                  {!cameraStarting && !cameraReady && !decodingPhoto && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-white px-6 text-center">
                      <Camera className="w-8 h-8 text-emerald-400" aria-hidden="true" />
                      <p className="text-xs font-semibold text-neutral-200 leading-relaxed max-w-xs">
                        {cameraError || 'Camera is paused.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => void startCamera(facingMode)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#0C831F] px-4 py-2 text-xs font-bold text-white hover:bg-[#0A6B19] cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Try Camera Again</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-neutral-500 inline-flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#0C831F] shrink-0" aria-hidden="true" />
                    <span>Camera video stays on your device — never uploaded.</span>
                  </p>
                  <button
                    type="button"
                    disabled={decodingPhoto}
                    onClick={() => photoInputRef.current?.click()}
                    className="apple-btn-secondary inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    <ImageUp className="w-3.5 h-3.5 text-[#0C831F]" aria-hidden="true" />
                    <span>Scan from Photo</span>
                  </button>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="sr-only"
                    onChange={(e) => void handlePhotoSelected(e.target.files?.[0])}
                  />
                </div>

                {lookupError && (
                  <p
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-900"
                  >
                    {lookupError}
                  </p>
                )}

                {/* Manual / USB Barcode Gun Entry */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runBarcodeLookup(manualCode);
                  }}
                  className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] p-3 space-y-2"
                >
                  <label
                    htmlFor={manualInputId}
                    className="text-[11px] font-bold text-neutral-700 flex items-center gap-1.5"
                  >
                    <Keyboard className="w-3.5 h-3.5 text-[#0C831F]" aria-hidden="true" />
                    <span>Or type barcode / use USB scanner</span>
                  </label>
                  <div className="flex gap-2">
                    <input
                      id={manualInputId}
                      type="text"
                      inputMode="text"
                      value={manualCode}
                      onChange={(e) => setManualCode(e.target.value)}
                      placeholder="e.g. 8903553535437 or 690225106993"
                      className="apple-input flex-1 rounded-xl px-3 py-2 text-xs font-mono-num bg-white min-h-[40px]"
                    />
                    <button
                      type="submit"
                      className="apple-btn-primary rounded-xl px-4 py-2 text-xs font-bold cursor-pointer min-h-[40px]"
                    >
                      Lookup
                    </button>
                  </div>
                </form>
              </>
            )}

            {mode === 'lookup' && (
              <div className="py-10 text-center space-y-3">
                <Loader2 className="w-8 h-8 animate-spin text-[#0C831F] mx-auto" aria-hidden="true" />
                <div>
                  <p className="text-sm font-extrabold text-neutral-950">
                    Looking up product info...
                  </p>
                  <p className="mt-1 text-xs font-mono-num text-neutral-500 break-all max-w-sm mx-auto">
                    {activeCode}
                  </p>
                  <p className="mt-1 text-[11px] text-neutral-500">
                    Checking your store catalog first, then Open Food Facts &amp; UPCitemdb...
                  </p>
                </div>
              </div>
            )}

            {mode === 'result' && result && (
              <div className="space-y-4">
                {/* 1. Already exists in store DB */}
                {result.status === 'found_local' && result.existingProduct && (
                  <>
                    <div className="rounded-2xl border border-[#0C831F]/30 bg-[#F0F9F1] p-4 space-y-3">
                      <div className="flex items-start gap-2.5">
                        <PackageCheck className="w-5 h-5 text-[#0C831F] shrink-0 mt-0.5" aria-hidden="true" />
                        <div>
                          <p className="text-sm font-extrabold text-emerald-950">
                            Already in your store!
                          </p>
                          <p className="text-[11px] text-emerald-900 mt-0.5">
                            Open it to update price, stock, or variants instead of adding a duplicate.
                          </p>
                        </div>
                      </div>
                      <div className="rounded-xl bg-white border border-black/[0.08] p-3 flex items-center gap-3">
                        <div className="w-12 h-12 rounded-xl overflow-hidden bg-neutral-50 border border-[#EAECEF] shrink-0">
                          <ProductVisual
                            src={result.existingProduct.imageUrl}
                            alt={result.existingProduct.name}
                            categoryId={result.existingProduct.categoryId}
                            compact
                            className="w-full h-full"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="font-extrabold text-neutral-950 truncate">
                            {result.existingProduct.name}
                          </p>
                          <p className="text-[11px] text-neutral-600 truncate">
                            {result.existingProduct.brand} · {result.existingProduct.unit}
                          </p>
                          <p className="text-[11px] font-bold text-[#0C831F] mt-0.5 tabular-nums">
                            {formatINR(result.existingProduct.sellingPrice)} (MRP{' '}
                            {formatINR(result.existingProduct.mrp)}) · Stock:{' '}
                            {result.existingProduct.stockQty}
                          </p>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setMode('camera');
                          void startCamera(facingMode);
                        }}
                        className="apple-btn-secondary rounded-full px-4 py-2.5 text-xs font-bold cursor-pointer"
                      >
                        Scan Another
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onOpenExistingProduct(result.existingProduct!);
                          dialogRef.current?.close();
                        }}
                        className="apple-btn-primary rounded-full px-5 py-2.5 text-xs font-bold cursor-pointer"
                      >
                        Open Existing Product
                      </button>
                    </div>
                  </>
                )}

                {/* 2. Found online or in QR data */}
                {result.status === 'found_external' && result.suggestion && (
                  <>
                    <div className="rounded-2xl border border-[#2563EB]/30 bg-[#EFF6FF] p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5">
                          <Sparkles className="w-5 h-5 text-[#2563EB] shrink-0 mt-0.5" aria-hidden="true" />
                          <div>
                            <p className="text-sm font-extrabold text-blue-950">
                              Product details found!
                            </p>
                            <p className="text-[11px] text-blue-900 mt-0.5">
                              {result.message}
                            </p>
                          </div>
                        </div>
                        {result.sourceLabel && (
                          <span className="rounded-full bg-white px-2.5 py-0.5 text-[10px] font-extrabold text-[#2563EB] border border-[#2563EB]/25 shrink-0">
                            {result.sourceLabel}
                          </span>
                        )}
                      </div>

                      <div className="rounded-xl bg-white border border-black/[0.08] p-3 flex items-start gap-3">
                        {result.suggestion.imageUrl ? (
                          <img
                            src={result.suggestion.imageUrl}
                            alt={result.suggestion.name || 'Scanned product'}
                            referrerPolicy="no-referrer"
                            className="w-16 h-16 rounded-xl object-contain bg-neutral-50 border border-[#EAECEF] shrink-0"
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-xl bg-[#F0F9F1] text-[#0C831F] flex items-center justify-center shrink-0">
                            <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="text-sm font-extrabold text-neutral-950 leading-snug">
                            {result.suggestion.name || '(Name missing — please add)'}
                          </p>
                          <div className="flex flex-wrap gap-1.5 text-[10.5px] font-semibold">
                            <span className="rounded-full bg-neutral-100 px-2 py-0.5 font-mono-num text-neutral-800">
                              {result.suggestion.barcode}
                            </span>
                            {result.suggestion.brand && (
                              <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-neutral-700">
                                {result.suggestion.brand}
                              </span>
                            )}
                            {result.suggestion.unit && (
                              <span className="rounded-full bg-[#F0F9F1] px-2 py-0.5 text-[#0A6B19]">
                                {result.suggestion.unit}
                              </span>
                            )}
                            {matchedCategoryName && (
                              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-900">
                                {matchedCategoryName}
                              </span>
                            )}
                            {result.suggestion.expiryDate && (
                              <span className="rounded-full bg-blue-50 px-2 py-0.5 text-blue-900">
                                Exp: {result.suggestion.expiryDate}
                              </span>
                            )}
                          </div>
                          {result.suggestion.description && (
                            <p className="text-[11px] text-neutral-600 line-clamp-2">
                              {result.suggestion.description}
                            </p>
                          )}
                        </div>
                      </div>

                      {result.suggestion.imageUrl && (
                        <label className="inline-flex items-center gap-2 text-[11px] font-bold text-blue-950 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={useFetchedPhoto}
                            onChange={(e) => setUseFetchedPhoto(e.target.checked)}
                            className="w-4 h-4 accent-[#0C831F]"
                          />
                          <span>Use this product photo (you can also upload your own later)</span>
                        </label>
                      )}
                    </div>

                    <div className="flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setMode('camera');
                          void startCamera(facingMode);
                        }}
                        className="apple-btn-secondary rounded-full px-4 py-2.5 text-xs font-bold cursor-pointer"
                      >
                        Scan Another
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onApplySuggestion(result.suggestion!, useFetchedPhoto);
                          dialogRef.current?.close();
                        }}
                        className="apple-btn-primary rounded-full px-5 py-2.5 text-xs font-bold cursor-pointer"
                      >
                        Fill Product Form
                      </button>
                    </div>
                  </>
                )}

                {/* 3. Plain brand webpage QR */}
                {result.status === 'qr_url_only' && (
                  <>
                    <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 space-y-2.5">
                      <div className="flex items-start gap-2.5">
                        <QrCode className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                        <div>
                          <p className="text-sm font-extrabold text-amber-950">
                            Brand webpage QR detected
                          </p>
                          <p className="text-xs text-amber-900 mt-1 leading-relaxed">
                            {result.message}
                          </p>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => dialogRef.current?.close()}
                        className="apple-btn-secondary rounded-full px-4 py-2.5 text-xs font-bold cursor-pointer"
                      >
                        Close
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('camera');
                          void startCamera(facingMode);
                        }}
                        className="apple-btn-primary rounded-full px-5 py-2.5 text-xs font-bold cursor-pointer"
                      >
                        Scan Straight Barcode
                      </button>
                    </div>
                  </>
                )}

                {/* 4. Not listed online yet */}
                {result.status === 'not_found' && (
                  <>
                    <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 space-y-2.5">
                      <div className="flex items-start gap-2.5">
                        <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="text-sm font-extrabold text-amber-950">
                            Not listed in free online databases yet
                          </p>
                          <p className="text-xs text-amber-900 mt-1 leading-relaxed">
                            {result.message}
                          </p>
                        </div>
                      </div>
                      {result.parsed.primaryBarcode && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] pt-1">
                          <span className="rounded-full bg-white border border-amber-200 px-2.5 py-0.5 font-mono-num font-bold text-neutral-900">
                            {result.parsed.primaryBarcode}
                          </span>
                          {result.parsed.countryHint && (
                            <span className="rounded-full bg-white border border-amber-200 px-2.5 py-0.5 font-bold text-amber-950">
                              {result.parsed.countryHint}
                            </span>
                          )}
                          {result.parsed.checkDigitValid === false && (
                            <span className="rounded-full bg-red-100 border border-red-200 px-2.5 py-0.5 font-bold text-red-900">
                              Check digit mismatch — rescan?
                            </span>
                          )}
                        </div>
                      )}
                      {result.googleSearchUrl && (
                        <a
                          href={result.googleSearchUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-full bg-white border border-amber-300 px-3 py-1.5 text-[11px] font-bold text-amber-950 hover:bg-amber-100"
                        >
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Look up name on Google</span>
                        </a>
                      )}
                    </div>

                    <div className="flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setMode('camera');
                          void startCamera(facingMode);
                        }}
                        className="apple-btn-secondary rounded-full px-4 py-2.5 text-xs font-bold cursor-pointer"
                      >
                        Scan Again
                      </button>
                      {result.parsed.primaryBarcode && (
                        <button
                          type="button"
                          onClick={() => {
                            onApplySuggestion(
                              result.suggestion || { barcode: result.parsed.primaryBarcode },
                              false
                            );
                            dialogRef.current?.close();
                          }}
                          className="apple-btn-primary rounded-full px-5 py-2.5 text-xs font-bold cursor-pointer"
                        >
                          Use Barcode &amp; Add Manually
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
};

export default BarcodeScannerDialog;
