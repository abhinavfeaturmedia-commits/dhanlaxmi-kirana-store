import React, { useEffect, useId, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { type InstallGuideKind, useOnlineStatus, usePWAInstall } from '../hooks/usePWA';
import { StoreLogo } from './StoreLogo';

interface GuideStep {
  icon: React.ReactNode;
  title: string;
  detail: string;
}

function getGuideContent(kind: InstallGuideKind): {
  heading: string;
  subheading: string;
  steps: GuideStep[];
  showCopyLink?: boolean;
} {
  if (kind === 'in_app_ios') {
    return {
      heading: 'Open in Safari to Install',
      subheading: 'In-app browsers (like WhatsApp or Instagram) block home-screen installation.',
      showCopyLink: true,
      steps: [
        {
          icon: <ExternalLink className="w-4 h-4 text-[#0C831F]" aria-hidden="true" />,
          title: 'Open in Safari',
          detail: 'Tap the menu or Safari icon in this app, or copy the link below and paste it into Safari.',
        },
        {
          icon: <Share className="w-4 h-4 text-[#0C831F]" aria-hidden="true" />,
          title: 'Tap the Share button',
          detail: 'Find the square-with-arrow Share icon in Safari’s bottom toolbar.',
        },
        {
          icon: <PlusSquare className="w-4 h-4 text-[#0C831F]" aria-hidden="true" />,
          title: 'Tap "Add to Home Screen"',
          detail: 'Confirm by tapping Add — Dhanlaxmi Kirana Store opens like a real app.',
        },
      ],
    };
  }

  if (kind === 'in_app_android') {
    return {
      heading: 'Open in Chrome to Install',
      subheading: 'In-app browsers (like WhatsApp or Instagram) cannot install apps directly.',
      showCopyLink: true,
      steps: [
        {
          icon: <MoreVertical className="w-4 h-4 text-[#0C831F]" aria-hidden="true" />,
          title: 'Tap the 3-dots menu (⋮)',
          detail: 'Look at the top-right corner of this screen.',
        },
        {
          icon: <ExternalLink className="w-4 h-4 text-[#0C831F]" aria-hidden="true" />,
          title: 'Tap "Open in Chrome"',
          detail: 'Or copy the store link below and open it in Chrome or Samsung Internet.',
        },
        {
          icon: <Download className="w-4 h-4 text-[#0C831F]" aria-hidden="true" />,
          title: 'Tap "Install App"',
          detail: 'Once opened in Chrome, tap Install App for 1-tap grocery ordering.',
        },
      ],
    };
  }

  if (kind === 'ios') {
    return {
      heading: 'Install on iPhone / iPad',
      subheading: 'Add Dhanlaxmi Kirana Store to your Home Screen in 2 quick taps.',
      steps: [
        {
          icon: <Share className="w-4 h-4 text-[#0C831F]" aria-hidden="true" />,
          title: 'Tap the Share icon',
          detail: 'In Safari, tap the Share button (square with upward arrow) at the bottom.',
        },
        {
          icon: <PlusSquare className="w-4 h-4 text-[#0C831F]" aria-hidden="true" />,
          title: 'Tap "Add to Home Screen"',
          detail: 'Scroll the share sheet down and choose Add to Home Screen.',
        },
        {
          icon: <Smartphone className="w-4 h-4 text-[#0C831F]" aria-hidden="true" />,
          title: 'Tap "Add" to finish',
          detail: 'You can now open the store full-screen right from your Home Screen.',
        },
      ],
    };
  }

  if (kind === 'android') {
    return {
      heading: 'Install on Android',
      subheading: 'Add Dhanlaxmi Kirana Store to your phone for fast 1-tap ordering.',
      steps: [
        {
          icon: <MoreVertical className="w-4 h-4 text-[#0C831F]" aria-hidden="true" />,
          title: 'Tap browser menu (⋮)',
          detail: 'Look in the top-right corner of Chrome, Edge, Brave, or Samsung Internet.',
        },
        {
          icon: <Download className="w-4 h-4 text-[#0C831F]" aria-hidden="true" />,
          title: 'Tap "Install app" or "Add to Home screen"',
          detail: 'Confirm by tapping Install when your phone asks.',
        },
        {
          icon: <Smartphone className="w-4 h-4 text-[#0C831F]" aria-hidden="true" />,
          title: 'Launch from your Home Screen',
          detail: 'Opens full-screen with faster repeat loading and offline browsing.',
        },
      ],
    };
  }

  return {
    heading: 'Install Store App',
    subheading: 'Keep Dhanlaxmi Kirana Store one click away on your computer.',
    steps: [
      {
        icon: <Download className="w-4 h-4 text-[#0C831F]" aria-hidden="true" />,
        title: 'Click the Install icon in your address bar',
        detail: 'In Chrome or Edge, look for the small install button on the right side of the URL bar.',
      },
      {
        icon: <MoreVertical className="w-4 h-4 text-[#0C831F]" aria-hidden="true" />,
        title: 'Or open browser menu (⋮)',
        detail: 'Select "Install Dhanlaxmi Kirana Store" or "Cast, save, and share → Install page as app".',
      },
    ],
  };
}

interface PWAInstallButtonProps {
  compact?: boolean;
  /** Shows shorter "Install" text on phones (< 640px) so the search box stays wide. */
  mobileShort?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  mobileShort = false,
}) => {
  const { isInstallable, isInstalled, guideKind, install } = usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (guideOpen && !dlg.open) {
      setCopied(false);
      dlg.showModal();
    } else if (!guideOpen && dlg.open) {
      dlg.close();
    }
  }, [guideOpen]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    const handleClose = () => {
      dlg.returnValue = '';
      setGuideOpen(false);
    };
    dlg.addEventListener('close', handleClose);
    return () => dlg.removeEventListener('close', handleClose);
  }, []);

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
  }, [guideOpen]);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      const result = await install();
      if (result === 'unavailable') {
        setGuideOpen(true);
      }
      return;
    }
    setGuideOpen(true);
  };

  const handleCopyLink = async () => {
    try {
      const url = window.location.origin;
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const guide = getGuideContent(guideKind);

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        aria-label="Install Dhanlaxmi Kirana Store app"
        className={`inline-flex items-center justify-center gap-1.5 rounded-full apple-btn-primary font-bold whitespace-nowrap shrink-0 cursor-pointer ${
          compact
            ? mobileShort
              ? 'px-3 sm:px-3.5 h-[40px] sm:h-auto sm:py-2 text-xs min-h-[36px]'
              : 'px-3.5 py-2 text-xs min-h-[36px]'
            : 'px-5 py-2.5 text-sm min-h-[44px]'
        }`}
      >
        <Download className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" aria-hidden="true" />
        {mobileShort ? (
          <>
            <span className="sm:hidden">Install</span>
            <span className="hidden sm:inline">Install App</span>
          </>
        ) : (
          <span>Install App</span>
        )}
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        className="blinkit-dialog"
      >
        <div className="w-[min(92vw,24rem)] rounded-3xl apple-modal-panel p-5 shadow-2xl border border-[#EAECEF] bg-white">
          <div className="flex items-start justify-between gap-3 mb-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <StoreLogo size="sm" decorative />
              <div className="min-w-0">
                <h1 id={titleId} className="text-base font-extrabold text-neutral-950 leading-tight">
                  {guide.heading}
                </h1>
                <p className="text-[11px] text-neutral-600 mt-0.5 leading-snug">
                  {guide.subheading}
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close install instructions"
              onClick={() => dialogRef.current?.close()}
              className="apple-btn p-2 -mr-1 -mt-1 rounded-full text-neutral-500 hover:bg-neutral-100 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <ol className="space-y-2.5 my-4">
            {guide.steps.map((step, index) => (
              <li
                key={step.title}
                className="flex items-start gap-3 rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] p-3"
              >
                <div className="w-8 h-8 rounded-xl bg-[#F0F9F1] border border-[#0C831F]/20 flex items-center justify-center shrink-0">
                  {step.icon}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-neutral-950">
                    {index + 1}. {step.title}
                  </p>
                  <p className="text-[11px] text-neutral-600 leading-relaxed mt-0.5">
                    {step.detail}
                  </p>
                </div>
              </li>
            ))}
          </ol>

          <div className="flex flex-col gap-2">
            {guide.showCopyLink && (
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-full border border-[#0C831F]/30 bg-[#F0F9F1] px-4 py-2.5 text-xs font-bold text-[#0C831F] hover:bg-[#E2F4E4] min-h-[42px] cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-4 h-4" aria-hidden="true" />
                    <span>Link copied! Paste in Chrome / Safari</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" aria-hidden="true" />
                    <span>Copy Store Link</span>
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              autoFocus
              onClick={() => dialogRef.current?.close()}
              className="w-full rounded-full apple-btn-primary py-2.5 text-sm font-bold min-h-[44px] cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 left-4 z-50 flex items-center gap-2 rounded-full apple-glass-dark px-4 py-2.5 text-xs font-semibold text-white shadow-xl border border-white/10 animate-toast-in"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0 text-amber-400" />
      <span>Offline mode — browsing cached catalog</span>
    </div>
  );
};
