import React, { useState } from 'react';
import { Download, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWA';
import { StoreLogo } from './StoreLogo';

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center justify-center gap-2 rounded-full apple-btn-primary font-bold whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'px-3.5 py-2 text-xs min-h-[36px]' : 'px-5 py-2.5 text-sm min-h-[44px]'
        }`}
      >
        <Download className="w-4 h-4" />
        Install App
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="apple-btn inline-flex items-center gap-2 rounded-full border border-neutral-200/90 bg-white px-3.5 py-2 text-xs font-bold text-neutral-800 hover:bg-neutral-50 hover:border-neutral-300 whitespace-nowrap shrink-0 min-h-[40px] cursor-pointer shadow-xs"
        >
          <Download className="w-3.5 h-3.5 text-[#0C831F]" />
          Install on iOS
        </button>

        {showIOSGuide && (
          <div
            onClick={() => setShowIOSGuide(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-backdrop-in"
            role="dialog"
            aria-modal="true"
            aria-label="Install Dhanlaxmi Kirana Store on iOS"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-3xl apple-modal-panel p-6 animate-modal-in"
            >
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <StoreLogo size="sm" decorative />
                  <h3 className="text-base font-extrabold text-neutral-950 truncate">
                    Install Dhanlaxmi Kirana Store
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label="Close install instructions"
                  onClick={() => setShowIOSGuide(false)}
                  className="apple-btn p-2 rounded-full text-neutral-500 hover:bg-neutral-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-sm text-neutral-600 leading-relaxed">
                1. Tap the <strong>Share</strong> icon in Safari&apos;s toolbar.
                <br />
                2. Scroll down and tap <strong>Add to Home Screen</strong> for instant 1-tap grocery ordering.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-full apple-btn-primary py-2.5 text-sm font-bold min-h-[44px] cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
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
