import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type InstallGuideKind = 'ios' | 'in_app_ios' | 'in_app_android' | 'android' | 'desktop';

/**
 * Classifies the shopper's browser so our Install App sheet shows the exact
 * right 2–3 step instructions when the 1-tap native prompt is unavailable.
 */
export function detectInstallGuideKind(
  userAgent: string,
  platform = '',
  maxTouchPoints = 0
): InstallGuideKind {
  const ua = userAgent.toLowerCase();
  const isIOS =
    /iphone|ipad|ipod/.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);
  const isAndroid = /android/.test(ua);
  const isInAppBrowser =
    /whatsapp|instagram|fbav|fban|fb_iab|line\/|snapchat|twitter|linkedinapp|; wv\)|\bwv\b/.test(
      ua
    );

  if (isIOS) {
    return isInAppBrowser ? 'in_app_ios' : 'ios';
  }
  if (isAndroid) {
    return isInAppBrowser ? 'in_app_android' : 'android';
  }
  return 'desktop';
}

interface SharedPWAState {
  deferredPrompt: BeforeInstallPromptEvent | null;
  isInstalled: boolean;
  guideKind: InstallGuideKind;
}

const state: SharedPWAState = {
  deferredPrompt: null,
  isInstalled: false,
  guideKind: 'desktop',
};

const listeners = new Set<() => void>();
let initialized = false;

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

function readIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function initPWAListeners() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  state.isInstalled = readIsStandalone();
  state.guideKind = detectInstallGuideKind(
    window.navigator.userAgent || '',
    window.navigator.platform || '',
    window.navigator.maxTouchPoints || 0
  );

  const handleBeforeInstallPrompt = (e: Event) => {
    e.preventDefault();
    state.deferredPrompt = e as BeforeInstallPromptEvent;
    notify();
  };

  const handleAppInstalled = () => {
    state.isInstalled = true;
    state.deferredPrompt = null;
    notify();
  };

  window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
  window.addEventListener('appinstalled', handleAppInstalled);

  const mq = window.matchMedia('(display-mode: standalone)');
  const handleDisplayChange = () => {
    state.isInstalled = readIsStandalone();
    if (state.isInstalled) {
      state.deferredPrompt = null;
    }
    notify();
  };
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', handleDisplayChange);
  } else if (typeof (mq as MediaQueryList & { addListener?: (cb: () => void) => void }).addListener === 'function') {
    (mq as MediaQueryList & { addListener: (cb: () => void) => void }).addListener(handleDisplayChange);
  }
}

// Start listening immediately when module loads so early beforeinstallprompt events are never missed.
initPWAListeners();

export function usePWAInstall() {
  const [, forceRender] = useState(0);

  useEffect(() => {
    initPWAListeners();
    const onChange = () => forceRender((n) => n + 1);
    listeners.add(onChange);
    // Sync once on mount in case an event fired before effect attached.
    onChange();
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  const install = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const promptEvent = state.deferredPrompt;
    if (!promptEvent) return 'unavailable';
    // A BeforeInstallPromptEvent may only be prompted once per browser specification.
    state.deferredPrompt = null;
    notify();
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        state.isInstalled = true;
        notify();
        return 'accepted';
      }
      return 'dismissed';
    } catch {
      return 'unavailable';
    }
  };

  return {
    isInstallable: Boolean(state.deferredPrompt),
    isInstalled: state.isInstalled,
    isIOS: state.guideKind === 'ios' || state.guideKind === 'in_app_ios',
    guideKind: state.guideKind,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}
