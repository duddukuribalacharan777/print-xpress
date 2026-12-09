import React, { useState } from 'react';
import { CheckCircle2, RotateCcw, Check } from 'lucide-react';
import { usePrint } from '../context/PrintContext';
import { PrintJob } from '../types/print';
import { formatCurrency } from '../utils/pricing';

export const RecentActivityCard: React.FC = () => {
  const {
    jobs,
    pricingConfig,
    markJobPaidAndPrint,
    sendJobToPrinter,
    releaseOrRetryAgentJob,
  } = usePrint();

  const [reprintedMap, setReprintedMap] = useState<Record<string, boolean>>({});

  // Last eight jobs at this counter (newest first, excluding cancelled)
  const lastEightJobs = [...jobs]
    .filter((j) => j.status !== 'cancelled')
    .sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    )
    .slice(0, 8);

  const handleReprintJob = (job: PrintJob) => {
    if (job.payment.status !== 'paid') {
      markJobPaidAndPrint(job.id, 'counter');
    } else {
      sendJobToPrinter(job.id);
    }
    void releaseOrRetryAgentJob(job.id);

    setReprintedMap((prev) => ({ ...prev, [job.id]: true }));
    setTimeout(() => {
      setReprintedMap((prev) => ({ ...prev, [job.id]: false }));
    }, 2200);
  };

  const formatJobCode = (job: PrintJob): string => {
    if (job.id.startsWith('QP-') || job.id.startsWith('PX-')) {
      return job.id;
    }
    if (job.pickupCode) {
      return `PX-${job.pickupCode}`;
    }
    return job.id;
  };

  const formatJobTime = (job: PrintJob): string => {
    const raw = job.createdAt;
    try {
      return new Date(raw).toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      return '';
    }
  };

  return (
    <div
      className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs"
      data-testid="recent-activity-card"
    >
      <div className="px-6 py-4 border-b border-slate-100">
        <h2 className="text-sm sm:text-base font-bold text-slate-900 font-display">
          Recent activity
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Last eight jobs at this counter
        </p>
      </div>

      {lastEightJobs.length === 0 ? (
        <div className="px-6 py-10 text-center text-xs text-slate-500">
          No jobs recorded at this counter yet. New customer and counter jobs will appear here automatically.
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {lastEightJobs.map((job) => {
            const isCompleted =
              job.status === 'completed' || job.agentState === 'COMPLETED';
            const isPaid = job.payment.status === 'paid';
            const isReprinted = Boolean(reprintedMap[job.id]);

            return (
              <div
                key={job.id}
                className="px-6 py-3.5 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
              >
                {/* Left: Job Code + File Name */}
                <div className="flex items-center gap-4 min-w-0 flex-1">
                  <span className="font-mono font-bold text-xs sm:text-sm text-slate-900 shrink-0 tabular-nums">
                    {formatJobCode(job)}
                  </span>
                  <span
                    className="text-xs sm:text-sm text-slate-600 truncate"
                    title={job.fileName}
                  >
                    {job.fileName}
                  </span>
                </div>

                {/* Right: Time + Price + Status Pill + Paid Pill + Re-print Button */}
                <div className="flex flex-wrap items-center gap-3 sm:gap-4 shrink-0">
                  <span className="text-xs text-slate-500 font-mono tabular-nums">
                    {formatJobTime(job)}
                  </span>

                  <span className="text-xs sm:text-sm font-bold text-slate-900 font-mono tabular-nums min-w-[2.25rem] text-right">
                    {formatCurrency(job.pricing.total, pricingConfig.currencySymbol)}
                  </span>

                  {/* Status Pill */}
                  {isCompleted ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-xs font-semibold">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                      <span>Completed</span>
                    </span>
                  ) : job.status === 'printing' ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-200/80 text-xs font-semibold">
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-pulse" />
                      <span>Printing</span>
                    </span>
                  ) : job.status === 'ready' ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-xs font-semibold">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                      <span>Ready</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200/80 text-xs font-semibold">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                      <span>Queued</span>
                    </span>
                  )}

                  {/* Paid Badge or Mark Paid Action */}
                  {isPaid ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100/90 text-slate-600 border border-slate-200/80 text-xs font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Paid</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => markJobPaidAndPrint(job.id, 'counter')}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 hover:bg-emerald-50 text-amber-700 hover:text-emerald-700 border border-amber-200 hover:border-emerald-200 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Mark Paid</span>
                    </button>
                  )}

                  {/* Re-print Button */}
                  <button
                    type="button"
                    onClick={() => handleReprintJob(job)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full border text-xs font-semibold transition-all cursor-pointer ${
                      isReprinted
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white hover:bg-slate-50 text-slate-800 border-slate-200 shadow-2xs'
                    }`}
                  >
                    {isReprinted ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Sent</span>
                      </>
                    ) : (
                      <>
                        <RotateCcw className="w-3.5 h-3.5 text-slate-700" />
                        <span>Re-print</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
