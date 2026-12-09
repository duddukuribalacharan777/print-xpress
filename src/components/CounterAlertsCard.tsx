import React, { useState, useEffect, useCallback } from 'react';
import { Volume2, Bell, AlertTriangle, CheckCircle2, X, Monitor } from 'lucide-react';
import { usePrint } from '../context/PrintContext';

const DING_STORAGE_KEY = 'px_counter_alert_ding_v1';
const OFFLINE_POPUP_STORAGE_KEY = 'px_counter_alert_offline_popup_v1';

// Module-level tracking so switching tabs never re-triggers alerts for already-seen jobs
const seenJobIdsGlobal = new Set<string>();
let jobTrackingInitialized = false;
let previousCounterOnlineGlobal: boolean | null = null;
let sharedAudioCtx: AudioContext | null = null;

function getUnlockedAudioContext(): AudioContext | null {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function playCounterDingSound(): void {
  try {
    const ctx = getUnlockedAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // First chime note (B5 - 987.77 Hz)
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(987.77, now);
    gain1.gain.setValueAtTime(0.0001, now);
    gain1.gain.exponentialRampToValueAtTime(0.3, now + 0.015);
    gain1.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.36);

    // Second chime note (E6 - 1318.51 Hz)
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(1318.51, now + 0.11);
    gain2.gain.setValueAtTime(0.0001, now + 0.11);
    gain2.gain.exponentialRampToValueAtTime(0.35, now + 0.13);
    gain2.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.11);
    osc2.stop(now + 0.68);
  } catch {
    // Ignore audio context restrictions if browser blocks autoplay
  }
}

export const CounterAlertsCard: React.FC = () => {
  const {
    jobs,
    agentDevices,
    printers,
    setActivePortalTab,
  } = usePrint();

  const [dingEnabled, setDingEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(DING_STORAGE_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  const [offlinePopupEnabled, setOfflinePopupEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(OFFLINE_POPUP_STORAGE_KEY);
      return saved === 'true';
    } catch {
      return false;
    }
  });

  const [statusFeedback, setStatusFeedback] = useState<{
    type: 'info' | 'success' | 'warning';
    text: string;
  } | null>(null);

  const [offlinePopupModal, setOfflinePopupModal] = useState<{
    computerName: string;
    reason: string;
  } | null>(null);

  // Unlock shared Web Audio context on first user click or key press
  useEffect(() => {
    const unlock = () => {
      getUnlockedAudioContext();
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  // Sync state across tabs/components
  useEffect(() => {
    const handleSync = () => {
      try {
        const d = localStorage.getItem(DING_STORAGE_KEY);
        if (d !== null) setDingEnabled(d === 'true');
        const p = localStorage.getItem(OFFLINE_POPUP_STORAGE_KEY);
        if (p !== null) setOfflinePopupEnabled(p === 'true');
      } catch {
        // ignore
      }
    };
    window.addEventListener('px-counter-alerts-sync', handleSync);
    return () => window.removeEventListener('px-counter-alerts-sync', handleSync);
  }, []);

  const showTemporaryFeedback = useCallback(
    (type: 'info' | 'success' | 'warning', text: string) => {
      setStatusFeedback({ type, text });
    },
    []
  );

  useEffect(() => {
    if (!statusFeedback) return;
    const timer = setTimeout(() => setStatusFeedback(null), 4000);
    return () => clearTimeout(timer);
  }, [statusFeedback]);

  // Toggle "Ding when a new job arrives"
  const handleToggleDing = () => {
    const next = !dingEnabled;
    setDingEnabled(next);
    try {
      localStorage.setItem(DING_STORAGE_KEY, String(next));
      window.dispatchEvent(new Event('px-counter-alerts-sync'));
    } catch {
      // ignore
    }
    if (next) {
      playCounterDingSound();
      showTemporaryFeedback('success', 'Sound alert ON — played test ding chime.');
    } else {
      showTemporaryFeedback('info', 'New job sound alert turned OFF.');
    }
  };

  // Toggle "Pop-up when the counter PC goes offline"
  const handleToggleOfflinePopup = async () => {
    const next = !offlinePopupEnabled;
    setOfflinePopupEnabled(next);
    try {
      localStorage.setItem(OFFLINE_POPUP_STORAGE_KEY, String(next));
      window.dispatchEvent(new Event('px-counter-alerts-sync'));
    } catch {
      // ignore
    }

    if (next) {
      try {
        if ('Notification' in window && Notification.permission === 'default') {
          await Notification.requestPermission();
        }
      } catch {
        // Ignore Notification permission error in restricted iframes
      }

      showTemporaryFeedback(
        'success',
        'Counter PC offline pop-up alert is now active.'
      );
    } else {
      setOfflinePopupModal(null);
      showTemporaryFeedback('info', 'Counter PC offline pop-up alert turned OFF.');
    }
  };

  // 1. Watch for new incoming print jobs and play Ding sound
  useEffect(() => {
    const validJobs = jobs.filter((j) => j.status !== 'cancelled');
    if (!jobTrackingInitialized) {
      validJobs.forEach((j) => seenJobIdsGlobal.add(j.id));
      jobTrackingInitialized = true;
      return;
    }

    const newlyArrived = validJobs.filter((j) => !seenJobIdsGlobal.has(j.id));
    if (newlyArrived.length > 0) {
      newlyArrived.forEach((j) => seenJobIdsGlobal.add(j.id));
      if (dingEnabled) {
        playCounterDingSound();
        const latest = newlyArrived[0];
        showTemporaryFeedback(
          'success',
          `New job arrived: ${latest.pickupCode || latest.id} (${latest.fileName})`
        );
      }
    }
  }, [jobs, dingEnabled, showTemporaryFeedback]);

  // 2. Watch live Counter PC & Printer online/offline transitions and show pop-up only when an online PC goes offline
  useEffect(() => {
    const onlineAgents = agentDevices.filter(
      (d) => d.status === 'online' || d.status === 'degraded'
    );
    const anyAgentOnline = onlineAgents.length > 0;
    const onlineAgentIds = new Set(onlineAgents.map((d) => d.deviceId));
    const anyPrinterOffline = printers.some(
      (p) =>
        p.status === 'offline' &&
        (!p.agentDeviceId || onlineAgentIds.has(p.agentDeviceId))
    );
    const isCounterHealthy =
      (agentDevices.length === 0 || anyAgentOnline) && !anyPrinterOffline;

    if (previousCounterOnlineGlobal === true && !isCounterHealthy && offlinePopupEnabled) {
      playCounterDingSound();
      const targetDevice = agentDevices[0] || null;
      const compName =
        targetDevice?.computerName || targetDevice?.agentName || 'Counter PC';
      const reason =
        !anyAgentOnline && targetDevice
          ? `${compName} went offline.`
          : 'A connected counter printer went offline.';

      setOfflinePopupModal({
        computerName: compName,
        reason,
      });

      try {
        if ('Notification' in window && Notification.permission === 'granted') {
          new Notification('Counter PC Offline — PrintXpress', {
            body: reason,
          });
        }
      } catch {
        // ignore
      }
    }
    previousCounterOnlineGlobal = isCounterHealthy;
  }, [agentDevices, printers, offlinePopupEnabled]);

  return (
    <div>
      {/* Counter alerts Card */}
      <div
        className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs"
        data-testid="counter-alerts-card"
      >
        <div className="px-6 py-4 border-b border-slate-100">
          <h2 className="text-sm sm:text-base font-bold text-slate-900 font-display">
            Counter alerts
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">Settings for this device</p>
        </div>

        <div className="px-6 py-5 space-y-4">
          {/* Row 1: Ding when a new job arrives */}
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 text-xs sm:text-sm font-medium text-slate-800">
              <Volume2 className="w-4 h-4 text-slate-600 shrink-0" />
              <span>Ding when a new job arrives</span>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={dingEnabled}
              aria-label="Ding when a new job arrives"
              onClick={handleToggleDing}
              data-testid="ding-new-job-switch"
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
                dingEnabled ? 'bg-slate-900' : 'bg-slate-200'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs ring-0 transition duration-200 ease-in-out ${
                  dingEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Row 2: Pop-up when the counter PC goes offline */}
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 text-xs sm:text-sm font-medium text-slate-800">
              <Bell className="w-4 h-4 text-slate-600 shrink-0" />
              <span>Pop-up when the counter PC goes offline</span>
            </div>

            <button
              type="button"
              onClick={() => void handleToggleOfflinePopup()}
              data-testid="offline-popup-toggle-btn"
              className={`px-4 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer shrink-0 ${
                offlinePopupEnabled
                  ? 'bg-slate-900 hover:bg-slate-800 text-white border-slate-900'
                  : 'bg-white hover:bg-slate-50 text-slate-900 border-slate-200 shadow-2xs'
              }`}
            >
              {offlinePopupEnabled ? 'Turned on' : 'Turn on'}
            </button>
          </div>

          {/* Live Feedback Banner when an alert setting is toggled */}
          {statusFeedback && (
            <div
              className={`p-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
                statusFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : statusFeedback.type === 'warning'
                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{statusFeedback.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setStatusFeedback(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Pop-up Modal when Counter PC goes offline */}
      {offlinePopupModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 backdrop-blur-xs p-4"
        >
          <div className="bg-white rounded-2xl border border-red-200 max-w-md w-full p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 font-display">
                    Counter PC is Offline
                  </h3>
                  <p className="text-xs text-red-600 font-medium">
                    {offlinePopupModal.reason}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOfflinePopupModal(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Computer:</span>
                <span className="font-mono font-bold text-slate-900">
                  {offlinePopupModal.computerName}
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Make sure <strong>PrintXpress Windows App</strong> is running on your shop computer so incoming paid print jobs continue spooling automatically.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setOfflinePopupModal(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                Dismiss
              </button>
              <button
                type="button"
                onClick={() => {
                  setOfflinePopupModal(null);
                  setActivePortalTab('desktop_app');
                }}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>Check Desktop App</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
