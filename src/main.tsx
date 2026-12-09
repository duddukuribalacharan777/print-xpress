import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { notifyServiceWorkerUpdate } from './hooks/usePWAInstall';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((registration) => {
        window.__pxSwRegistration = registration;

        if (registration.waiting) {
          notifyServiceWorkerUpdate(registration.waiting);
        }

        registration.addEventListener('updatefound', () => {
          const installingWorker = registration.installing;
          if (!installingWorker) return;
          installingWorker.addEventListener('statechange', () => {
            if (
              installingWorker.state === 'installed' &&
              navigator.serviceWorker.controller
            ) {
              notifyServiceWorkerUpdate(installingWorker);
            }
          });
        });
      })
      .catch(() => {
        // Service worker registration skipped or unsupported in current context
      });

    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });
  });
}

createRoot(document.getElementById('root')!).render(<App />);
