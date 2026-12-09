import React, { useState, useEffect } from 'react';
import { usePrint } from '../context/PrintContext';
import { JobStatus } from '../types/print';
import {
  Clock,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  BellRing,
  Printer,
  QrCode,
  Search,
  CreditCard,
  Banknote,
  FastForward,
  Check,
  X,
} from 'lucide-react';
import { formatCurrency } from '../utils/pricing';
import { QRCodeSVG } from '../utils/qrCode';
import { getStandaloneAppUrl } from '../utils/appUrl';

export const CustomerDashboard: React.FC = () => {
  const {
    jobs,
    customerPhone,
    setCustomerPhone,
    openDirectPreview,
    pricingConfig,
    shopSettings,
    paperTrayStatus,
    setCurrentView,
    advanceJobStatus,
  } = usePrint();

  const [activeTabFilter, setActiveTabFilter] = useState<'all' | 'queued' | 'printing' | 'ready' | 'completed'>('all');
  const [ledgerFilterStatus, setLedgerFilterStatus] = useState<string>('all');
  const [phoneInput, setPhoneInput] = useState(customerPhone);
  const [dismissedAtRemainingCount, setDismissedAtRemainingCount] = useState<number | null>(null);

  // Automatically re-trigger notification whenever backend detects <10% paper or remaining paper drops further
  useEffect(() => {
    if (!paperTrayStatus.isLowPaperAlert) {
      setDismissedAtRemainingCount(null);
    } else if (
      dismissedAtRemainingCount !== null &&
      paperTrayStatus.remainingPapers < dismissedAtRemainingCount
    ) {
      setDismissedAtRemainingCount(null);
    }
  }, [paperTrayStatus.isLowPaperAlert, paperTrayStatus.remainingPapers, dismissedAtRemainingCount]);

  const showAutomaticLowPaperToast =
    paperTrayStatus.isLowPaperAlert &&
    dismissedAtRemainingCount !== paperTrayStatus.remainingPapers;

  const customerJobs = jobs.filter(
    (j) => !customerPhone || j.customer.phone.includes(customerPhone.slice(-4)) || j.customer.phone === customerPhone
  );

  const activeJobs = customerJobs.filter(
    (j) => j.status === 'queued' || j.status === 'printing' || j.status === 'ready' || j.status === 'completed'
  );

  const filteredActiveJobs = activeJobs.filter((j) => {
    if (activeTabFilter === 'all') return true;
    return j.status === activeTabFilter;
  });

  const handleUpdatePhone = (e: React.FormEvent) => {
    e.preventDefault();
    setCustomerPhone(phoneInput.trim());
  };

  const getStatusBadge = (status: JobStatus) => {
    switch (status) {
      case 'ready':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-300 shadow-xs">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>Ready for Pickup</span>
          </span>
        );
      case 'printing':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-700 bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-300 shadow-xs">
            <Printer className="w-3.5 h-3.5 text-blue-600 animate-bounce" />
            <span>Printing</span>
          </span>
        );
      case 'queued':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-800 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-300 shadow-xs">
            <Clock className="w-3.5 h-3.5 text-amber-600" />
            <span>Queued</span>
          </span>
        );
      case 'completed':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-300">
            <Check className="w-3.5 h-3.5 text-slate-500" />
            <span>Finished</span>
          </span>
        );
      case 'cancelled':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-red-700 bg-red-50 px-2.5 py-1 rounded-lg border border-red-300">
            <AlertCircle className="w-3.5 h-3.5" />
            <span>Cancelled</span>
          </span>
        );
    }
  };

  const getStageIndex = (status: JobStatus): number => {
    switch (status) {
      case 'queued':
        return 0;
      case 'printing':
        return 1;
      case 'ready':
        return 2;
      case 'completed':
        return 3;
      default:
        return 0;
    }
  };

  const stages = [
    { label: 'Queued', desc: 'Uploaded & QR generated' },
    { label: 'Printing', desc: 'Actively spooling pages' },
    { label: 'Ready', desc: 'Ready at counter' },
    { label: 'Finished', desc: 'Collected & released' },
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6 no-print">
      {/* AUTOMATIC FLOATING TOAST NOTIFICATION WHEN PAPER DROPS BELOW 10% */}
      {showAutomaticLowPaperToast && (
        <div
          role="alert"
          aria-live="assertive"
          className="fixed bottom-5 right-5 z-50 max-w-md w-full bg-red-950 text-white rounded-2xl border border-red-500/60 p-4 shadow-2xl flex items-start gap-3.5"
        >
          <div className="w-10 h-10 rounded-xl bg-red-600/30 border border-red-400/40 flex items-center justify-center shrink-0">
            <BellRing className="w-5 h-5 text-red-300 animate-bounce" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded bg-red-600 text-[10px] font-mono font-bold uppercase tracking-wider">
                Auto Alert &lt; {paperTrayStatus.alertThresholdPercent}%
              </span>
              <span className="text-xs font-mono text-red-200 tabular-nums">
                {paperTrayStatus.remainingPercent}% Paper Left
              </span>
            </div>
            <h4 className="text-sm font-bold text-white mt-1">
              {paperTrayStatus.remainingPapers === 0
                ? 'Printer Tray Out of Paper (0 Sheets)'
                : `Low Paper Alert: Only ${paperTrayStatus.remainingPapers} Sheets Remaining`}
            </h4>
            <p className="text-xs text-red-100/90 mt-1 leading-relaxed">
              {paperTrayStatus.alertMessage ||
                `Remaining paper at ${shopSettings.shopName} has fallen below 10% (${paperTrayStatus.remainingPapers} of ${paperTrayStatus.totalPapersLoaded} sheets left).`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setDismissedAtRemainingCount(paperTrayStatus.remainingPapers)}
            className="p-1 rounded-lg text-red-300 hover:text-white hover:bg-red-900 transition-colors cursor-pointer"
            title="Acknowledge alert"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header and Phone Lookup */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 font-display">
            Customer Tracking Dashboard
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Real-time document upload statuses, printer paper capacity, print progress timeline, and payment history.
          </p>
        </div>

        {/* Phone Lookup Form */}
        <form onSubmit={handleUpdatePhone} className="flex items-center gap-2">
          <div className="relative">
            <input
              type="tel"
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              placeholder="Filter by customer phone"
              className="pl-3 pr-8 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-hidden focus:border-blue-600 shadow-xs"
            />
            <button
              type="submit"
              className="absolute right-2 top-2 text-slate-400 hover:text-slate-700 cursor-pointer"
              title="Lookup customer records"
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          </div>
          <button
            type="submit"
            className="px-3 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer shadow-xs"
          >
            Sync Account
          </button>
        </form>
      </div>

      {/* BACKEND-SYNCED LOW PAPER ALERT BANNER (TRIGGERS AUTOMATICALLY WHEN < 10%) */}
      {paperTrayStatus.isLowPaperAlert && (
        <div
          role="alert"
          className="rounded-2xl border-2 border-red-300 bg-red-50/95 p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-red-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-mono font-bold uppercase tracking-wider">
                  Automatic Low Paper Alert (&lt; {paperTrayStatus.alertThresholdPercent}%)
                </span>
                <span className="text-xs font-mono font-bold text-red-800 tabular-nums">
                  {paperTrayStatus.remainingPapers} / {paperTrayStatus.totalPapersLoaded} Sheets Remaining ({paperTrayStatus.remainingPercent}%)
                </span>
              </div>
              <h3 className="text-sm sm:text-base font-extrabold text-red-950 mt-1">
                {paperTrayStatus.remainingPapers === 0
                  ? 'Printer Paper Tray Empty — Reload Required at Counter'
                  : 'Printer Paper Supply Below 10% Threshold'}
              </h3>
              <p className="text-xs text-red-800 mt-0.5">
                {paperTrayStatus.alertMessage ||
                  `The printer at ${shopSettings.shopName} has only ${paperTrayStatus.remainingPapers} sheets left (${paperTrayStatus.remainingPercent}%). Please inform the counter attendant if you are printing a multi-page document.`}
              </p>
            </div>
          </div>

          <div className="sm:text-right shrink-0 bg-white/90 px-4 py-2.5 rounded-xl border border-red-200">
            <div className="text-[10px] font-mono uppercase text-red-600 font-bold">
              Remaining Tray Level
            </div>
            <div className="text-xl font-extrabold font-mono text-red-700 tabular-nums">
              {paperTrayStatus.remainingPercent}%
            </div>
            <div className="text-[11px] font-mono text-slate-600 tabular-nums">
              {paperTrayStatus.remainingPapers} sheets left
            </div>
          </div>
        </div>
      )}

      {/* LIVE PRINTER PAPER TRAY STATUS BAR IN CUSTOMER DASHBOARD */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                paperTrayStatus.isLowPaperAlert
                  ? 'bg-red-50 text-red-600 border border-red-200'
                  : 'bg-blue-50 text-blue-600 border border-blue-200'
              }`}
            >
              <Printer className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900">
                  {shopSettings.shopName} — Live Printer Paper Tray Status
                </h2>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase border ${
                    paperTrayStatus.isLowPaperAlert
                      ? 'bg-red-50 text-red-700 border-red-200'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  }`}
                >
                  {paperTrayStatus.isLowPaperAlert
                    ? `Low Paper (< ${paperTrayStatus.alertThresholdPercent}%)`
                    : 'Tray Ready'}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Real-time paper count synced with backend print queue
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
            <div className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-slate-500">Loaded: </span>
              <strong className="text-slate-900">{paperTrayStatus.totalPapersLoaded}</strong>
            </div>
            <div className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-slate-500">Printed: </span>
              <strong className="text-blue-700">{paperTrayStatus.totalPapersPrinted}</strong>
            </div>
            <div
              className={`px-3 py-1.5 rounded-lg border ${
                paperTrayStatus.isLowPaperAlert
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              <span>Remaining: </span>
              <strong>
                {paperTrayStatus.remainingPapers} sheets ({paperTrayStatus.remainingPercent}%)
              </strong>
            </div>
          </div>
        </div>

        {/* Visual Progress Bar */}
        <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
          <div
            className={`h-full transition-all duration-500 ${
              paperTrayStatus.isLowPaperAlert
                ? 'bg-red-600'
                : paperTrayStatus.remainingPercent <= 25
                ? 'bg-amber-500'
                : 'bg-emerald-500'
            }`}
            style={{ width: `${Math.max(2, paperTrayStatus.remainingPercent)}%` }}
          />
        </div>
      </div>

      {/* Active Orders Section */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 font-display flex items-center gap-2">
              <span>Active Print Jobs</span>
              <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded-full bg-blue-100 text-blue-700">
                {activeJobs.length} total
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Live status tracking with step-by-step progress bars and dynamic QR tokens.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-xl">
            <button
              onClick={() => setActiveTabFilter('all')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                activeTabFilter === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All ({activeJobs.length})
            </button>
            <button
              onClick={() => setActiveTabFilter('queued')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                activeTabFilter === 'queued'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Queued ({activeJobs.filter((j) => j.status === 'queued').length})
            </button>
            <button
              onClick={() => setActiveTabFilter('printing')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                activeTabFilter === 'printing'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Printing ({activeJobs.filter((j) => j.status === 'printing').length})
            </button>
            <button
              onClick={() => setActiveTabFilter('ready')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                activeTabFilter === 'ready'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Ready ({activeJobs.filter((j) => j.status === 'ready').length})
            </button>
            <button
              onClick={() => setActiveTabFilter('completed')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                activeTabFilter === 'completed'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Finished ({activeJobs.filter((j) => j.status === 'completed').length})
            </button>
          </div>
        </div>

        {filteredActiveJobs.length === 0 ? (
          <div className="p-10 bg-white border border-slate-200 rounded-2xl text-center space-y-3">
            <Clock className="w-10 h-10 text-slate-300 mx-auto" />
            <div>
              <h3 className="text-sm font-semibold text-slate-800">No print jobs in this status</h3>
              <p className="text-xs text-slate-500 mt-1">
                Upload a document or choose another status tab to view orders.
              </p>
            </div>
            <button
              onClick={() => setCurrentView('kiosk_landing')}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer shadow-xs"
            >
              Upload Document Now
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {filteredActiveJobs.map((job) => {
              const currentStageIdx = getStageIndex(job.status);
              return (
                <div
                  key={job.id}
                  className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs hover:border-slate-300 transition-all flex flex-col justify-between space-y-5"
                >
                  {/* Top Row: Job ID & File info & Status Badge */}
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-xs text-blue-600 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                            {job.id}
                          </span>
                          <h3 className="text-sm font-bold text-slate-900 truncate" title={job.fileName}>
                            {job.fileName}
                          </h3>
                        </div>
                        <p className="text-xs text-slate-500 mt-1">
                          {job.options.effectivePages} pages · {job.options.copies} copy · <span className="capitalize">{job.options.colorMode}</span> · {job.options.sides}
                        </p>
                      </div>

                      <div className="shrink-0">
                        {getStatusBadge(job.status)}
                      </div>
                    </div>

                    {/* LIVE 4-STAGE TIMELINE PROGRESS BAR */}
                    <div className="mt-5 p-4 bg-slate-50 rounded-xl border border-slate-200/90 space-y-3">
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-700 mb-1">
                        <span className="flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-blue-600" />
                          <span>Real-Time Print Progress</span>
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          Stage {currentStageIdx + 1} of 4: {stages[currentStageIdx].label}
                        </span>
                      </div>

                      {/* Visual Steps with Connected Bar */}
                      <div className="relative pt-2 pb-1">
                        {/* Connecting Horizontal Line */}
                        <div className="absolute top-5 left-4 right-4 h-1 bg-slate-200 -translate-y-1/2 z-0" />
                        <div
                          className="absolute top-5 left-4 h-1 bg-blue-600 -translate-y-1/2 z-0 transition-all duration-500 ease-out"
                          style={{
                            width: `${(currentStageIdx / (stages.length - 1)) * 100}%`,
                          }}
                        />

                        {/* Step Nodes */}
                        <div className="relative z-10 flex items-center justify-between">
                          {stages.map((stage, idx) => {
                            const isPast = idx < currentStageIdx;
                            const isCurrent = idx === currentStageIdx;

                            return (
                              <div key={idx} className="flex flex-col items-center">
                                <div
                                  className={`w-7 h-7 rounded-full flex items-center justify-center font-mono text-[11px] font-bold transition-all ${
                                    isPast
                                      ? 'bg-blue-600 text-white shadow-xs'
                                      : isCurrent
                                      ? 'bg-blue-600 text-white ring-4 ring-blue-100 shadow-md'
                                      : 'bg-white border-2 border-slate-300 text-slate-400'
                                  }`}
                                >
                                  {isPast ? (
                                    <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                                  ) : (
                                    <span>{idx + 1}</span>
                                  )}
                                </div>
                                <span
                                  className={`text-[11px] mt-1.5 font-medium whitespace-nowrap ${
                                    isCurrent
                                      ? 'text-blue-700 font-bold'
                                      : isPast
                                      ? 'text-slate-800'
                                      : 'text-slate-400'
                                  }`}
                                >
                                  {stage.label}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Dynamic Stage Advice Strip */}
                      <div className="text-[11px] text-slate-600 bg-white p-2.5 rounded-lg border border-slate-200 flex items-center justify-between">
                        <div>
                          {job.status === 'queued' && (
                            <span>Your QR token is active. Point it at the counter scanner to begin physical output.</span>
                          )}
                          {job.status === 'printing' && (
                            <span className="text-blue-700 font-medium">Printer is actively spooling and printing your {job.options.effectivePages} pages...</span>
                          )}
                          {job.status === 'ready' && (
                            <span className="text-emerald-700 font-medium">Your physical prints are printed and ready for collection at the counter!</span>
                          )}
                          {job.status === 'completed' && (
                            <span className="text-slate-700">Order successfully completed and collected. Thank you for using PrintXpress!</span>
                          )}
                        </div>

                        {/* Simulation / Status Advance Trigger */}
                        <button
                          onClick={() => advanceJobStatus(job.id)}
                          className="ml-2 shrink-0 px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 rounded font-semibold text-[10px] transition-colors flex items-center gap-1 cursor-pointer"
                          title="Advance through Queued -> Printing -> Ready -> Finished stages"
                        >
                          <FastForward className="w-3 h-3 text-blue-600" />
                          <span>Advance</span>
                        </button>
                      </div>
                    </div>

                    {/* QR Token Box */}
                    <div className="mt-4 p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between">
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                          Print QR Token
                        </span>
                        <span className="text-base font-bold font-mono text-slate-900">
                          {job.id}
                        </span>
                        <span className="text-[10px] text-slate-500 block mt-0.5">
                          Scan at counter scanner to release document
                        </span>
                      </div>

                      <div className="p-1.5 bg-white rounded-lg border border-slate-200 shadow-xs">
                        <QRCodeSVG
                          value={getStandaloneAppUrl(`?job=${job.id}`)}
                          size={64}
                          includeMargin={true}
                        />
                      </div>
                    </div>

                    {/* Settlement Info */}
                    <div className="mt-3 flex items-center justify-between text-xs">
                      <span className="text-slate-500">
                        Settlement: <strong>{formatCurrency(job.pricing.total, pricingConfig.currencySymbol)}</strong>
                      </span>
                      <span className={`font-semibold capitalize ${job.payment.status === 'paid' ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {job.payment.status === 'paid' ? 'Paid Online' : 'Pay at Counter'}
                      </span>
                    </div>
                  </div>

                  {/* Actions Bar */}
                  <div className="pt-2 border-t border-slate-100 flex items-center gap-2">
                    <button
                      onClick={() => openDirectPreview(job.id)}
                      className="w-full py-2 px-3 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Open Preview & Print</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Payment History Ledger Section */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-6 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 font-display">
              Payment History & Receipts
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Secure record of all digital transactions, counter settlements, and invoices in ₹.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <button
              onClick={() => setLedgerFilterStatus('all')}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                ledgerFilterStatus === 'all'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              All Records
            </button>
            <button
              onClick={() => setLedgerFilterStatus('paid')}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                ledgerFilterStatus === 'paid'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Paid
            </button>
            <button
              onClick={() => setLedgerFilterStatus('counter')}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                ledgerFilterStatus === 'counter'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Counter Due
            </button>
          </div>
        </div>

        {/* Ledger Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-500 uppercase tracking-wider font-semibold">
              <tr>
                <th className="py-3 px-6">Date & Order</th>
                <th className="py-3 px-6">Document & Specs</th>
                <th className="py-3 px-6">Method</th>
                <th className="py-3 px-6">Amount</th>
                <th className="py-3 px-6">Status</th>
                <th className="py-3 px-6 text-right">Receipt / Preview</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-slate-700">
              {customerJobs
                .filter((j) => {
                  if (ledgerFilterStatus === 'paid') return j.payment.status === 'paid';
                  if (ledgerFilterStatus === 'counter') return j.payment.status === 'pay_at_counter';
                  return true;
                })
                .map((job) => (
                  <tr key={job.id} className="hover:bg-slate-50/50 transition-colors">
                    <td className="py-3.5 px-6 font-mono whitespace-nowrap">
                      <div className="font-bold text-blue-600">{job.id}</div>
                      <div className="text-[11px] text-slate-400">
                        {new Date(job.createdAt).toLocaleDateString()} {new Date(job.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    </td>

                    <td className="py-3.5 px-6">
                      <div className="font-semibold text-slate-900 max-w-[200px] truncate" title={job.fileName}>
                        {job.fileName}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {job.options.effectivePages} pgs · {job.options.copies} copy · {job.options.colorMode.toUpperCase()}
                      </div>
                    </td>

                    <td className="py-3.5 px-6 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 font-mono uppercase text-slate-700">
                        {job.payment.method === 'upi' && <QrCode className="w-3.5 h-3.5 text-blue-500" />}
                        {job.payment.method === 'card' && <CreditCard className="w-3.5 h-3.5 text-purple-500" />}
                        {job.payment.method === 'counter' && <Banknote className="w-3.5 h-3.5 text-amber-500" />}
                        <span>{job.payment.method}</span>
                      </span>
                    </td>

                    <td className="py-3.5 px-6 font-mono font-bold text-slate-900 whitespace-nowrap">
                      {formatCurrency(job.pricing.total, pricingConfig.currencySymbol)}
                    </td>

                    <td className="py-3.5 px-6 whitespace-nowrap">
                      {job.payment.status === 'paid' ? (
                        <span className="text-emerald-700 font-semibold bg-emerald-50 px-2 py-0.5 rounded text-[11px] border border-emerald-200">
                          Settled
                        </span>
                      ) : (
                        <span className="text-amber-800 font-semibold bg-amber-50 px-2 py-0.5 rounded text-[11px] border border-amber-200">
                          Cash Due
                        </span>
                      )}
                    </td>

                    <td className="py-3.5 px-6 text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          onClick={() => openDirectPreview(job.id)}
                          className="px-2.5 py-1 text-xs font-medium text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
                          title="Open Document Preview"
                        >
                          <Printer className="w-3 h-3" />
                          <span>Preview</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
