import { useEffect, useState, useCallback } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __pxDeferredPrompt?: BeforeInstallPromptEvent | null;
    __pxSwRegistration?: ServiceWorkerRegistration | null;
  }
}

const PROMPT_EVENT_NAME = 'px-pwa-prompt-updated';
const INSTALLED_EVENT_NAME = 'px-pwa-installed-updated';
const MODAL_EVENT_NAME = 'px-pwa-modal-toggle';
const SW_UPDATE_EVENT_NAME = 'px-pwa-sw-update';

let globalModalOpen = false;
let globalSwWaiting: ServiceWorker | null = null;

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    window.__pxDeferredPrompt = e as BeforeInstallPromptEvent;
    window.dispatchEvent(new Event(PROMPT_EVENT_NAME));
  });

  window.addEventListener('appinstalled', () => {
    window.__pxDeferredPrompt = null;
    window.dispatchEvent(new Event(INSTALLED_EVENT_NAME));
  });
}

function checkIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function notifyServiceWorkerUpdate(waitingWorker: ServiceWorker) {
  globalSwWaiting = waitingWorker;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(SW_UPDATE_EVENT_NAME));
  }
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    typeof window !== 'undefined' ? window.__pxDeferredPrompt || null : null
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => checkIsStandalone());
  const [showInstructionsModal, setShowInstructionsModalState] = useState<boolean>(
    () => globalModalOpen
  );
  const [swUpdateAvailable, setSwUpdateAvailable] = useState<boolean>(() =>
    Boolean(globalSwWaiting)
  );
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const userAgent =
    typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
  const isEdge = userAgent.includes('edg/');
  const isChrome = userAgent.includes('chrome/') && !isEdge;
  const isIOS = /iphone|ipad|ipod/.test(userAgent);

  const setShowInstructionsModal = useCallback((open: boolean) => {
    globalModalOpen = open;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(MODAL_EVENT_NAME, { detail: open }));
    } else {
      setShowInstructionsModalState(open);
    }
  }, []);

  useEffect(() => {
    const syncPrompt = () => {
      setDeferredPrompt(window.__pxDeferredPrompt || null);
    };
    const syncInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setShowInstructionsModal(false);
    };
    const syncModal = (e: Event) => {
      const custom = e as CustomEvent<boolean>;
      setShowInstructionsModalState(Boolean(custom.detail));
    };
    const syncSwUpdate = () => {
      setSwUpdateAvailable(Boolean(globalSwWaiting));
    };
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const handleMediaChange = (e: MediaQueryListEvent) => {
      setIsInstalled(e.matches || checkIsStandalone());
    };

    window.addEventListener(PROMPT_EVENT_NAME, syncPrompt);
    window.addEventListener(INSTALLED_EVENT_NAME, syncInstalled);
    window.addEventListener(MODAL_EVENT_NAME, syncModal);
    window.addEventListener(SW_UPDATE_EVENT_NAME, syncSwUpdate);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    mediaQuery.addEventListener('change', handleMediaChange);

    // Sync initial state on mount
    setIsInstalled(checkIsStandalone());
    if (window.__pxDeferredPrompt) {
      setDeferredPrompt(window.__pxDeferredPrompt);
    }

    return () => {
      window.removeEventListener(PROMPT_EVENT_NAME, syncPrompt);
      window.removeEventListener(INSTALLED_EVENT_NAME, syncInstalled);
      window.removeEventListener(MODAL_EVENT_NAME, syncModal);
      window.removeEventListener(SW_UPDATE_EVENT_NAME, syncSwUpdate);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      mediaQuery.removeEventListener('change', handleMediaChange);
    };
  }, [setShowInstructionsModal]);

  const handleInstallClick = useCallback(async (): Promise<'accepted' | 'dismissed' | 'instructions'> => {
    const promptEvent = window.__pxDeferredPrompt || deferredPrompt;
    if (promptEvent) {
      try {
        await promptEvent.prompt();
        const { outcome } = await promptEvent.userChoice;
        if (outcome === 'accepted') {
          window.__pxDeferredPrompt = null;
          setDeferredPrompt(null);
          setIsInstalled(true);
          return 'accepted';
        }
        return 'dismissed';
      } catch {
        setShowInstructionsModal(true);
        return 'instructions';
      }
    }
    setShowInstructionsModal(true);
    return 'instructions';
  }, [deferredPrompt, setShowInstructionsModal]);

  const applySwUpdate = useCallback(() => {
    if (globalSwWaiting) {
      globalSwWaiting.postMessage({ type: 'SKIP_WAITING' });
      globalSwWaiting = null;
      setSwUpdateAvailable(false);
    } else {
      window.location.reload();
    }
  }, []);

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isEdge,
    isChrome,
    isIOS,
    isOnline,
    showInstructionsModal,
    setShowInstructionsModal,
    handleInstallClick,
    swUpdateAvailable,
    applySwUpdate,
  };
}
