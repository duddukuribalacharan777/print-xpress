import React from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  Monitor,
  CheckCircle2,
  X,
  ExternalLink,
  RefreshCw,
  WifiOff,
  Sparkles,
  Laptop,
  Globe,
} from 'lucide-react';

interface PWAInstallButtonProps {
  variant?: 'header' | 'hero' | 'card';
  hideWhenInstalled?: boolean;
  className?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'header',
  hideWhenInstalled = false,
  className = '',
}) => {
  const { isInstalled, isInstallable, handleInstallClick } = usePWAInstall();

  if (isInstalled) {
    if (hideWhenInstalled) return null;
    return (
      <div
        data-testid="pwa-installed-badge"
        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold ${className}`}
      >
        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
        <span>Installed as Windows App</span>
      </div>
    );
  }

  if (variant === 'header') {
    return (
      <button
        type="button"
        onClick={() => void handleInstallClick()}
        data-testid="install-for-windows-header-btn"
        className={`px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs ${className}`}
        title="Install PrintXpress as a standalone Windows application"
      >
        <Monitor className="w-3.5 h-3.5 text-blue-400" />
        <span>Install for Windows</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void handleInstallClick()}
      data-testid="install-for-windows-btn"
      className={`px-5 py-2.5 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer shadow-xs ${className}`}
    >
      <Monitor className="w-4 h-4" />
      <span>Install for Windows</span>
      {isInstallable && (
        <span className="px-1.5 py-0.5 rounded-full bg-blue-500 text-[10px] font-mono uppercase tracking-wider">
          Ready
        </span>
      )}
    </button>
  );
};

export const WindowsPWAInstallInstructionsContent: React.FC<{
  compact?: boolean;
}> = ({ compact = false }) => {
  const { isInstalled, isInstallable, isEdge, isChrome, handleInstallClick } =
    usePWAInstall();

  const isInIframe =
    typeof window !== 'undefined' && window.self !== window.top;

  return (
    <div className="space-y-5">
      {/* Top Callout Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl bg-blue-50/70 border border-blue-200/80">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-bold text-blue-900">
            <Laptop className="w-4 h-4 text-blue-600" />
            <span>
              {isInstalled
                ? 'PrintXpress is running as a standalone Windows app'
                : 'Install PrintXpress on Windows 10 & Windows 11 (No .exe required)'}
            </span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            {isInstalled
              ? 'You can launch PrintXpress directly from your Windows Start Menu, Taskbar, or Desktop shortcut.'
              : 'Install directly through Microsoft Edge or Google Chrome. Opens in its own standalone window with Windows Start Menu and Desktop shortcuts.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isInIframe && (
            <a
              href={typeof window !== 'undefined' ? window.location.href : '/'}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open in Full Browser Tab</span>
            </a>
          )}
          {!isInstalled && isInstallable && (
            <button
              type="button"
              onClick={() => void handleInstallClick()}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>Prompt Browser Install</span>
            </button>
          )}
        </div>
      </div>

      {/* Browser-Specific Step-by-Step Instructions */}
      <div className={`grid grid-cols-1 ${compact ? 'md:grid-cols-2' : 'lg:grid-cols-2'} gap-4`}>
        {/* Microsoft Edge Instructions */}
        <div
          className={`rounded-2xl border p-5 space-y-3.5 ${
            isEdge
              ? 'border-blue-300 bg-blue-50/25 ring-1 ring-blue-200'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center font-bold text-xs">
                Edge
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  For Microsoft Edge
                </h3>
                <p className="text-[11px] text-slate-500">
                  Windows 10 &amp; Windows 11 built-in browser
                </p>
              </div>
            </div>
            {isEdge && (
              <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 text-[10px] font-bold">
                Current Browser
              </span>
            )}
          </div>

          <ol className="space-y-2.5 text-xs text-slate-700">
            <li className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-800 font-mono text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                1
              </span>
              <span>Open the website.</span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-800 font-mono text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                2
              </span>
              <span>
                Click the <strong>three-dot menu</strong> (<code className="font-mono font-bold">•••</code>) in the top-right corner of Edge.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-800 font-mono text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                3
              </span>
              <span>
                Select <strong>Apps</strong>.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-800 font-mono text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                4
              </span>
              <span>
                Select <strong>Install this site as an app</strong>.
              </span>
            </li>
          </ol>
        </div>

        {/* Google Chrome Instructions */}
        <div
          className={`rounded-2xl border p-5 space-y-3.5 ${
            isChrome
              ? 'border-blue-300 bg-blue-50/25 ring-1 ring-blue-200'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold text-xs">
                <Globe className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  For Google Chrome
                </h3>
                <p className="text-[11px] text-slate-500">
                  Windows 10 &amp; Windows 11 desktop browser
                </p>
              </div>
            </div>
            {isChrome && (
              <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 text-[10px] font-bold">
                Current Browser
              </span>
            )}
          </div>

          <ol className="space-y-2.5 text-xs text-slate-700">
            <li className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-800 font-mono text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                1
              </span>
              <span>Open the website.</span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-800 font-mono text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                2
              </span>
              <span>
                Open the <strong>browser menu</strong> (<code className="font-mono font-bold">⋮</code>) in the top-right corner of Chrome.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-800 font-mono text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                3
              </span>
              <span>
                Select <strong>Cast, save and share</strong>.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-800 font-mono text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                4
              </span>
              <span>
                Select <strong>Install page as app</strong>.
              </span>
            </li>
          </ol>
        </div>
      </div>
    </div>
  );
};

export const PWAInstallModal: React.FC = () => {
  const { showInstructionsModal, setShowInstructionsModal } = usePWAInstall();

  if (!showInstructionsModal) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-install-modal-title"
      data-testid="pwa-install-modal"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center">
              <Monitor className="w-5 h-5" />
            </div>
            <div>
              <h2
                id="pwa-install-modal-title"
                className="text-base font-bold text-slate-900 font-display"
              >
                Install PrintXpress for Windows
              </h2>
              <p className="text-xs text-slate-500">
                Run PrintXpress in a standalone desktop window with Start Menu &amp; Desktop shortcuts
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowInstructionsModal(false)}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label="Close installation instructions"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 max-h-[80vh] overflow-y-auto">
          <WindowsPWAInstallInstructionsContent compact />
        </div>

        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-3">
          <span className="text-[11px] text-slate-500 inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-blue-600" />
            <span>Zero .exe download required — uses standard Windows browser app installation</span>
          </span>
          <button
            type="button"
            onClick={() => setShowInstructionsModal(false)}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

export const PWAStatusBanners: React.FC = () => {
  const { isOnline, swUpdateAvailable, applySwUpdate } = usePWAInstall();

  return (
    <>
      {!isOnline && (
        <div
          role="status"
          className="fixed bottom-4 left-4 z-50 flex items-center gap-2.5 rounded-xl bg-amber-600 px-4 py-2.5 text-xs font-semibold text-white shadow-lg no-print"
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>
            Offline Mode — App interface is loaded from cache. Live print queue and API actions will resume when back online.
          </span>
        </div>
      )}

      {swUpdateAvailable && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-50 flex items-center gap-3 rounded-xl bg-slate-900 border border-slate-700 px-4 py-3 text-xs font-medium text-white shadow-xl no-print"
        >
          <span>A new version of PrintXpress is available.</span>
          <button
            type="button"
            onClick={applySwUpdate}
            className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Update Now</span>
          </button>
        </div>
      )}
    </>
  );
};
