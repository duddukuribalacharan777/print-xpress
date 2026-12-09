import React, { useId, useState } from 'react';
import { usePrint } from '../context/PrintContext';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Monitor,
  ShieldCheck,
  Terminal,
  ExternalLink,
} from 'lucide-react';

interface AgentPairingProps {
  compact?: boolean;
  showSteps?: boolean;
  onPaired?: (deviceId?: string) => void;
  onOpenAgentTab?: () => void;
}

export const AgentPairing: React.FC<AgentPairingProps> = ({
  compact = false,
  showSteps = false,
  onPaired,
  onOpenAgentTab,
}) => {
  const { shopSettings, agentDevices, connectDesktopAppWithCode } = usePrint();
  const inputId = useId();

  const [pairingCodeInput, setPairingCodeInput] = useState<string>('');
  const [replaceExisting, setReplaceExisting] = useState<boolean>(false);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const onlineAgentsCount = agentDevices.filter(
    (d) => d.status === 'online' || d.status === 'degraded'
  ).length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = pairingCodeInput.replace(/[\s-]+/g, '').trim();
    if (!/^\d{6}$/.test(cleaned)) {
      setFeedback({
        type: 'error',
        message:
          'Please enter the valid 6-digit pairing code shown in your Windows Print Agent.',
      });
      return;
    }

    setIsConnecting(true);
    setFeedback(null);

    const res = await connectDesktopAppWithCode(cleaned, {
      replaceExisting,
    });

    setIsConnecting(false);

    if (!res.ok) {
      setFeedback({
        type: 'error',
        message: res.error || 'Invalid or expired 6-digit pairing code.',
      });
      return;
    }

    setPairingCodeInput('');
    setFeedback({
      type: 'success',
      message: `Connected ${res.device?.computerName || 'Windows PC'} (${
        res.device?.agentName || 'PrintXpress Windows Agent'
      }) to ${shopSettings.shopName}. Physical Windows printers are synchronized.`,
    });
    onPaired?.(res.device?.deviceId);
  };

  return (
    <div
      className={`bg-white rounded-2xl border border-slate-200 ${
        compact ? 'p-5 space-y-4' : 'p-6 sm:p-7 space-y-6'
      }`}
      data-testid="agent-pairing-card"
    >
      <div
        className={`grid grid-cols-1 ${
          showSteps ? 'lg:grid-cols-12 gap-6 items-start' : 'gap-4'
        }`}
      >
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className={`${showSteps ? 'lg:col-span-7' : ''} space-y-4`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider font-bold text-blue-700">
                  <Monitor className="w-3.5 h-3.5" />
                  <span>Windows Agent Pairing</span>
                </span>
                {agentDevices.length > 0 && (
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase border ${
                      onlineAgentsCount > 0
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                    }`}
                  >
                    {onlineAgentsCount > 0
                      ? `${onlineAgentsCount} Online`
                      : `${agentDevices.length} Registered (Offline)`}
                  </span>
                )}
              </div>
              <h2
                className={`${
                  compact ? 'text-sm sm:text-base' : 'text-base'
                } font-bold text-slate-900 font-display mt-1`}
              >
                {compact
                  ? 'Link a Windows Print Agent'
                  : 'Connect Windows Print Agent via 6-Digit Pairing Code'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">
                Open <strong>PrintXpress Agent</strong> on your Windows counter PC and enter its 6-digit code below to link it to{' '}
                <strong>{shopSettings.shopName}</strong>.
              </p>
            </div>

            {onOpenAgentTab && (
              <button
                type="button"
                onClick={onOpenAgentTab}
                className="text-xs font-bold text-blue-600 hover:underline inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <span>Agent Console</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            )}
          </div>

          {feedback && (
            <div
              role="alert"
              className={`p-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2.5 ${
                feedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              <div className="flex items-center gap-2">
                {feedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                )}
                <span>{feedback.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="text-xs font-bold opacity-70 hover:opacity-100 cursor-pointer"
                aria-label="Dismiss pairing notice"
              >
                ✕
              </button>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
            <label
              htmlFor={inputId}
              className="block text-xs font-bold text-slate-800"
            >
              Enter 6-Digit Pairing Code
            </label>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <input
                id={inputId}
                type="text"
                inputMode="numeric"
                maxLength={11}
                autoComplete="one-time-code"
                value={pairingCodeInput}
                onChange={(e) => {
                  const cleaned = e.target.value
                    .replace(/[^\d\s-]/g, '')
                    .slice(0, 11);
                  setPairingCodeInput(cleaned);
                }}
                placeholder="e.g. 123456"
                data-testid="pairing-code-input"
                className={`flex-1 ${
                  compact ? 'py-2.5 px-3.5 text-lg' : 'py-3 px-4 text-xl sm:text-2xl'
                } rounded-xl bg-white border border-slate-300 focus:border-blue-600 focus:outline-hidden text-center font-mono font-bold tracking-[0.28em] text-slate-900 tabular-nums`}
              />

              <button
                type="submit"
                disabled={
                  isConnecting ||
                  pairingCodeInput.replace(/[\s-]+/g, '').length !== 6
                }
                data-testid="connect-agent-btn"
                className={`${
                  compact ? 'px-4 py-3' : 'px-5 py-3.5'
                } rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-400 text-white text-xs sm:text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 cursor-pointer shrink-0`}
              >
                {isConnecting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Connecting...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Connect Agent</span>
                  </>
                )}
              </button>
            </div>

            <div className="flex items-start justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-slate-500 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={replaceExisting}
                  onChange={(e) => setReplaceExisting(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900 focus:ring-0"
                />
                <span>
                  {replaceExisting
                    ? 'Disconnect previous counter PCs when connecting this computer.'
                    : 'Keep existing counter PCs connected (multi-computer mode).'}
                </span>
              </label>
            </div>
          </div>
        </form>

        {showSteps && (
          <div className="lg:col-span-5 grid grid-cols-1 gap-3">
            <div className="rounded-xl border border-slate-200 p-3.5 flex items-start gap-3 bg-slate-50/60">
              <div className="w-6 h-6 rounded-full bg-slate-900 text-white text-xs font-bold font-mono flex items-center justify-center shrink-0 tabular-nums">
                1
              </div>
              <div>
                <h3 className="text-xs font-bold text-slate-900">
                  Launch PrintXpress Windows Agent
                </h3>
                <p className="text-[11px] text-slate-500 leading-relaxed mt-0.5">
                  The Windows Agent generates a single-use 6-digit code tied to
                  your computer name and detected physical printers (valid for 5
                  minutes).
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 p-3.5 flex items-start gap-3 bg-slate-50/60">
              <div className="w-6 h-6 rounded-full bg-slate-900 text-white text-xs font-bold font-mono flex items-center justify-center shrink-0 tabular-nums">
                2
              </div>
              <div>
                <h3 className="text-xs font-bold text-slate-900">
                  Enter Code &amp; Click Connect Agent
                </h3>
                <p className="text-[11px] text-slate-500 leading-relaxed mt-0.5">
                  Enter the 6-digit code on the left to bind the Agent to{' '}
                  <strong>{shopSettings.shopName}</strong> and automatically
                  sync all installed USB/Wi-Fi/LAN printers.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 p-3.5 flex items-start gap-3 bg-slate-50/60">
              <div className="w-6 h-6 rounded-full bg-slate-900 text-white text-xs font-bold font-mono flex items-center justify-center shrink-0 tabular-nums">
                3
              </div>
              <div>
                <h3 className="text-xs font-bold text-slate-900">
                  Automatic Silent Background Printing
                </h3>
                <p className="text-[11px] text-slate-500 leading-relaxed mt-0.5">
                  Paid customer and counter jobs claim automatically and spool
                  silently via Windows Print Spooler across one or multiple
                  counter PCs.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {!compact && (
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-500">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>
                Single-use 6-digit pairing code · DPAPI encrypted tokens on
                Windows
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5 font-mono">
              <Terminal className="w-3.5 h-3.5 text-slate-400" />
              <span>
                PrintXpress Windows Agent · Multi-computer &amp; multi-printer
                ready
              </span>
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
