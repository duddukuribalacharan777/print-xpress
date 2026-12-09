import React, { useState } from 'react';
import { usePrint } from '../context/PrintContext';
import {
  Printer,
  CheckCircle2,
  AlertTriangle,
  ArrowLeft,
  Share2,
  FileText,
  ZoomIn,
  ZoomOut,
  Copy,
  Check,
  Banknote,
  Sparkles,
} from 'lucide-react';
import { QRCodeSVG } from '../utils/qrCode';
import { formatCurrency } from '../utils/pricing';

export const DirectPreviewPage: React.FC = () => {
  const {
    currentJob,
    jobs,
    updateJobStatus,
    markPayment,
    setCurrentView,
    pricingConfig,
    shopSettings,
  } = usePrint();

  const [activePageIndex, setActivePageIndex] = useState(0);
  const [zoomLevel, setZoomLevel] = useState(100);
  const [copiedLink, setCopiedLink] = useState(false);
  const [releaseFeedback, setReleaseFeedback] = useState<string | null>(null);

  // Fallback to first available job if none active
  const job = currentJob || jobs[0];

  if (!job) {
    return (
      <div className="max-w-xl mx-auto my-12 p-8 bg-white border border-slate-200 rounded-2xl text-center">
        <FileText className="w-12 h-12 text-slate-400 mx-auto mb-3" />
        <h3 className="text-lg font-bold text-slate-900 font-display">No Document Selected</h3>
        <p className="text-sm text-slate-500 mt-1 mb-6">
          Scan a QR code or upload a new file.
        </p>
        <button
          onClick={() => setCurrentView('kiosk_landing')}
          className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 cursor-pointer"
        >
          Back to Home
        </button>
      </div>
    );
  }

  const samplePages = job.samplePages || [
    {
      pageNumber: 1,
      title: job.fileName,
      contentSnippet: 'Standard document spool content ready for printing.',
      hasChartsOrImages: true,
      accentColor: '#2563EB',
    },
  ];

  const currentPage = samplePages[activePageIndex] || samplePages[0];

  const handleReleasePrint = () => {
    updateJobStatus(job.id, 'printing');
    setReleaseFeedback(`Document spooled to printer station. Outputting ${job.options.copies} copy...`);

    setTimeout(() => {
      window.print();
    }, 300);

    setTimeout(() => {
      updateJobStatus(job.id, 'completed');
      setReleaseFeedback('Print release complete! Document outputted.');
      setTimeout(() => setReleaseFeedback(null), 4000);
    }, 3500);
  };

  const handleCollectCash = () => {
    markPayment(job.id, 'paid', 'counter', `CASH-REG-${Date.now().toString().slice(-6)}`);
    setReleaseFeedback('Payment collected & confirmed by cashier.');
    setTimeout(() => setReleaseFeedback(null), 3000);
  };

  const handleCopyDirectLink = () => {
    const url = `${window.location.origin}${window.location.pathname}?job=${job.id}`;
    navigator.clipboard.writeText(url).then(() => {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    });
  };

  const isBw = job.options.colorMode === 'bw';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Top Breadcrumb & Status Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4 no-print border-b border-slate-200 pb-4">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setCurrentView('kiosk_landing')}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors flex items-center gap-1.5 text-xs font-medium cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Home</span>
          </button>
          <span className="text-slate-300">/</span>
          <div className="flex items-center gap-2">
            <span className="font-mono font-bold text-sm text-blue-600 bg-blue-50 px-2.5 py-0.5 rounded-md">
              {job.id}
            </span>
            <span className="text-sm font-semibold text-slate-900 truncate max-w-xs md:max-w-md">
              {job.fileName}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={handleCopyDirectLink}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
            title="Copy direct preview link"
          >
            {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedLink ? 'Link Copied' : 'Share QR Link'}</span>
          </button>
        </div>
      </div>

      {/* Payment Status Bar */}
      <div className="no-print">
        {job.payment.status === 'paid' ? (
          <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                    Payment Confirmed
                  </span>
                  <span className="text-xs text-emerald-600">·</span>
                  <span className="text-xs font-semibold text-emerald-900 font-mono">
                    {formatCurrency(job.pricing.total, pricingConfig.currencySymbol)}
                  </span>
                  <span className="text-xs text-emerald-700">via {job.payment.method.toUpperCase()}</span>
                </div>
                <p className="text-xs text-emerald-700 mt-0.5">
                  Ref: <span className="font-mono">{job.payment.transactionId || 'TXN-VERIFIED'}</span> · Authorized for immediate printer release.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-mono bg-white px-2.5 py-1 rounded-md border border-emerald-300 text-emerald-800 font-bold">
                Order {job.id}
              </span>
            </div>
          </div>
        ) : (
          <div className="bg-amber-50/90 border border-amber-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-500 text-white flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-amber-900">
                    Payment Pending (Pay at Counter)
                  </span>
                  <span className="text-xs text-amber-700">·</span>
                  <span className="text-xs font-bold text-amber-950 font-mono">
                    Due: {formatCurrency(job.pricing.total, pricingConfig.currencySymbol)}
                  </span>
                </div>
                <p className="text-xs text-amber-700 mt-0.5">
                  Customer opted to settle cash at the counter. Cashier can collect payment below.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={handleCollectCash}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg transition-colors flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                <Banknote className="w-4 h-4" />
                <span>Collect Cash & Confirm</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Release Notification Banner */}
      {releaseFeedback && (
        <div className="p-3 bg-blue-600 text-white text-xs font-medium rounded-xl flex items-center gap-2 shadow-sm animate-in fade-in duration-200 no-print">
          <Sparkles className="w-4 h-4 shrink-0" />
          <span>{releaseFeedback}</span>
        </div>
      )}

      {/* Main Grid: Document Previewer + Print Specifications Control */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Interactive Document Canvas Viewer (8 cols) */}
        <div className="lg:col-span-8 bg-slate-900 rounded-2xl p-4 md:p-6 shadow-sm border border-slate-800 flex flex-col items-center">
          {/* Viewer Toolbar */}
          <div className="w-full flex flex-wrap items-center justify-between gap-3 pb-4 mb-4 border-b border-slate-800 text-slate-300 text-xs no-print">
            <div className="flex items-center gap-2">
              <span className="font-medium text-slate-400">Page</span>
              <div className="flex items-center bg-slate-800 rounded-lg p-0.5 border border-slate-700">
                <button
                  disabled={activePageIndex === 0}
                  onClick={() => setActivePageIndex((prev) => Math.max(0, prev - 1))}
                  className="px-2 py-1 text-slate-300 disabled:opacity-30 hover:text-white cursor-pointer"
                >
                  ◀
                </button>
                <span className="px-2 font-mono font-semibold text-white">
                  {activePageIndex + 1} / {samplePages.length}
                </span>
                <button
                  disabled={activePageIndex === samplePages.length - 1}
                  onClick={() => setActivePageIndex((prev) => Math.min(samplePages.length - 1, prev + 1))}
                  className="px-2 py-1 text-slate-300 disabled:opacity-30 hover:text-white cursor-pointer"
                >
                  ▶
                </button>
              </div>
              <span className="text-slate-500 text-[11px]">
                ({job.options.effectivePages} total pages in print run)
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                {isBw ? 'Grayscale Filter' : 'Full Color'}
              </span>

              <div className="flex items-center bg-slate-800 rounded-lg p-0.5 border border-slate-700">
                <button
                  onClick={() => setZoomLevel((z) => Math.max(60, z - 15))}
                  className="p-1 hover:text-white text-slate-400 cursor-pointer"
                  title="Zoom Out"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="px-1.5 font-mono text-[11px] text-white">
                  {zoomLevel}%
                </span>
                <button
                  onClick={() => setZoomLevel((z) => Math.min(140, z + 15))}
                  className="p-1 hover:text-white text-slate-400 cursor-pointer"
                  title="Zoom In"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Realistic Physical Sheet Canvas */}
          <div className="w-full flex justify-center overflow-auto py-2">
            <div
              style={{
                transform: `scale(${zoomLevel / 100})`,
                transformOrigin: 'top center',
                transition: 'transform 0.15s ease-out',
              }}
              className={`printable-document print-page-sheet w-full max-w-[580px] min-h-[750px] bg-white rounded-lg shadow-2xl p-8 md:p-12 text-slate-900 transition-all ${
                isBw ? 'grayscale contrast-125' : ''
              }`}
            >
              {/* Physical Sheet Header */}
              <div className="border-b border-slate-200 pb-4 mb-6 flex items-start justify-between">
                <div>
                  <span className="text-[10px] font-mono uppercase tracking-widest text-slate-400 block mb-1">
                    PrintXpress Spool ID: {job.id} · Page {activePageIndex + 1}
                  </span>
                  <h1 className="text-xl font-bold tracking-tight text-slate-950 font-display">
                    {currentPage.title}
                  </h1>
                </div>
                <div className="text-right text-[10px] font-mono text-slate-400">
                  <span>{job.options.paperSize.toUpperCase()}</span>
                  <span className="block">{job.options.orientation}</span>
                </div>
              </div>

              {/* Realistic Document Body Text & Layout */}
              <div className="space-y-4 text-xs leading-relaxed text-slate-700">
                <p className="text-justify font-serif">
                  {currentPage.contentSnippet}
                </p>

                {currentPage.hasChartsOrImages && (
                  <div className="my-6 p-4 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-mono font-semibold text-slate-700">
                        FIG 1.0: ARCHITECTURAL QUEUE TELEMETRY
                      </span>
                      <span
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: currentPage.accentColor || '#2563EB' }}
                      />
                    </div>
                    <div className="space-y-2 pt-2">
                      <div className="flex items-center gap-2 text-[10px] font-mono text-slate-600">
                        <span className="w-20">Rasterization:</span>
                        <div className="flex-1 bg-slate-200 h-2 rounded-full overflow-hidden">
                          <div className="bg-blue-600 h-full w-[82%]" />
                        </div>
                        <span className="w-8 text-right">82%</span>
                      </div>
                      <div className="flex items-center gap-2 text-[10px] font-mono text-slate-600">
                        <span className="w-20">Spool Bandwidth:</span>
                        <div className="flex-1 bg-slate-200 h-2 rounded-full overflow-hidden">
                          <div className="bg-emerald-600 h-full w-[94%]" />
                        </div>
                        <span className="w-8 text-right">94%</span>
                      </div>
                      <div className="flex items-center gap-2 text-[10px] font-mono text-slate-600">
                        <span className="w-20">Cache Hit Rate:</span>
                        <div className="flex-1 bg-slate-200 h-2 rounded-full overflow-hidden">
                          <div className="bg-purple-600 h-full w-[76%]" />
                        </div>
                        <span className="w-8 text-right">76%</span>
                      </div>
                    </div>
                  </div>
                )}

                <p className="text-justify font-serif">
                  Document spooling protocols dictate that physical duplex leaves retain true margins.
                  This preview guarantees 100% alignment between screen coordinates and paper mechanical feed limits.
                </p>

                <p className="text-justify font-serif text-slate-500">
                  Authentication verified via encrypted print token {job.id}.
                  Printed on {job.options.paperWeight} stock at {shopSettings.shopName}.
                </p>
              </div>

              {/* Physical Sheet Footer */}
              <div className="mt-16 pt-4 border-t border-slate-200 flex justify-between items-center text-[10px] font-mono text-slate-400">
                <span>PrintXpress Spool Engine</span>
                <span>Page {activePageIndex + 1} of {samplePages.length}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Print Controls, Job Parameters & Instant Action (4 cols) */}
        <div className="lg:col-span-4 space-y-4 no-print">
          {/* Primary Action Card */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
            <div>
              <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-1">
                Printer Station Dispatch
              </span>
              <h2 className="text-lg font-bold text-slate-900 font-display">
                Immediate Print Release
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Directly triggers connected hardware or system printing dialog.
              </p>
            </div>

            <button
              onClick={handleReleasePrint}
              className="w-full py-4 px-6 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-bold text-base rounded-xl transition-all shadow-md hover:shadow-lg flex items-center justify-center gap-3 cursor-pointer"
            >
              <Printer className="w-5 h-5" />
              <span>Release Print Now</span>
            </button>

            <div className="pt-1">
              <button
                onClick={handleCopyDirectLink}
                className="w-full py-2.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Share2 className="w-4 h-4 text-slate-600" />
                <span>Copy URL</span>
              </button>
            </div>
          </div>

          {/* Job Specifications Summary (No Binding) */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Print Job Parameters
            </h3>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500">Color Mode:</span>
                <span className="font-semibold text-slate-900 capitalize">
                  {job.options.colorMode === 'bw' ? 'Black & White (Grayscale)' : 'Full Color'}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500">Paper Size & Sides:</span>
                <span className="font-semibold text-slate-900 capitalize">
                  {job.options.paperSize.toUpperCase()} · {job.options.sides}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500">Copies:</span>
                <span className="font-semibold text-slate-900 font-mono">
                  {job.options.copies} {job.options.copies > 1 ? 'copies' : 'copy'}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500">Page Range:</span>
                <span className="font-semibold text-slate-900 font-mono">
                  {job.options.pageRange} ({job.options.effectivePages} pages)
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500">Paper Weight:</span>
                <span className="font-semibold text-slate-900 uppercase">
                  {job.options.paperWeight}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-500">Current Status:</span>
                <span className="font-bold text-blue-600 uppercase font-mono">
                  {job.status}
                </span>
              </div>
            </div>
          </div>

          {/* Customer & Pure QR Token Card (No PIN) */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex items-center justify-between gap-4">
            <div>
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Pickup Token
              </span>
              <div className="text-xl font-mono font-bold tracking-wider text-slate-900 mt-0.5">
                {job.id}
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Customer: <span className="text-slate-800 font-medium">{job.customer.name}</span>
              </p>
              <p className="text-[11px] text-slate-400 font-mono">
                {job.customer.phone}
              </p>
            </div>

            <div className="shrink-0 p-1 bg-white rounded-xl border border-slate-200">
              <QRCodeSVG
                value={`${window.location.origin}${window.location.pathname}?job=${job.id}`}
                size={80}
                includeMargin={true}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
