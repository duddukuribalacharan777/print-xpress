import React, { useState } from 'react';
import { usePrint } from '../context/PrintContext';
import { QrCode, Search, X, Camera, Zap, CheckCircle2, AlertCircle } from 'lucide-react';

export const QRScannerModal: React.FC = () => {
  const { scannerModalOpen, setScannerModalOpen, openDirectPreview, jobs } = usePrint();
  const [qrInput, setQrInput] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [activeTab, setActiveTab] = useState<'camera' | 'lookup' | 'recent'>('camera');
  const [scanningSimulated, setScanningSimulated] = useState(false);

  if (!scannerModalOpen) return null;

  const handleSubmitLookup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!qrInput.trim()) return;

    // Extract Job ID if pasted as full URL e.g. "?job=SP-9201"
    let target = qrInput.trim();
    if (target.includes('job=')) {
      const match = target.match(/job=([A-Za-z0-9_-]+)/);
      if (match) target = match[1];
    }

    const success = openDirectPreview(target);
    if (success) {
      setScannerModalOpen(false);
      setQrInput('');
      setErrorMsg('');
    } else {
      setErrorMsg(`No print job found matching "${qrInput}". Try selecting one from the active queue.`);
    }
  };

  const handleSelectJob = (jobId: string) => {
    const success = openDirectPreview(jobId);
    if (success) {
      setScannerModalOpen(false);
      setErrorMsg('');
    }
  };

  const handleSimulateCameraScan = (jobId: string) => {
    setScanningSimulated(true);
    setTimeout(() => {
      setScanningSimulated(false);
      const success = openDirectPreview(jobId);
      if (success) {
        setScannerModalOpen(false);
      }
    }, 850);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs no-print animate-in fade-in duration-200">
      <div className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center">
              <QrCode className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900 font-display">
                QR Code Scanner & Preview
              </h3>
              <p className="text-xs text-slate-500">
                Point counter camera or select an active print token
              </p>
            </div>
          </div>
          <button
            onClick={() => {
              setScannerModalOpen(false);
              setErrorMsg('');
            }}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Switcher (No PIN tab) */}
        <div className="flex items-center border-b border-slate-200 px-6 pt-3 bg-white">
          <button
            onClick={() => setActiveTab('camera')}
            className={`pb-3 text-xs font-semibold uppercase tracking-wider border-b-2 transition-colors mr-6 cursor-pointer ${
              activeTab === 'camera'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Laser Camera Scanner
          </button>
          <button
            onClick={() => setActiveTab('recent')}
            className={`pb-3 text-xs font-semibold uppercase tracking-wider border-b-2 transition-colors mr-6 cursor-pointer ${
              activeTab === 'recent'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Quick Select Job ({jobs.length})
          </button>
          <button
            onClick={() => setActiveTab('lookup')}
            className={`pb-3 text-xs font-semibold uppercase tracking-wider border-b-2 transition-colors cursor-pointer ${
              activeTab === 'lookup'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Paste QR URL
          </button>
        </div>

        {/* Tab Contents */}
        <div className="p-6">
          {activeTab === 'camera' && (
            <div className="text-center py-2 space-y-4">
              <div className="relative mx-auto w-64 h-64 bg-slate-900 rounded-2xl overflow-hidden flex flex-col items-center justify-center p-4 border-2 border-dashed border-blue-500/50">
                {scanningSimulated ? (
                  <div className="flex flex-col items-center gap-3 text-emerald-400 animate-pulse">
                    <CheckCircle2 className="w-12 h-12" />
                    <span className="text-sm font-semibold">QR Code Recognized!</span>
                    <span className="text-xs text-slate-300">Routing to Document Preview...</span>
                  </div>
                ) : (
                  <>
                    <div className="absolute inset-x-8 top-1/2 h-0.5 bg-red-500 animate-bounce opacity-80" />
                    <Camera className="w-10 h-10 text-slate-500 mb-2" />
                    <p className="text-xs text-slate-300 max-w-[180px]">
                      Align customer QR token within camera target
                    </p>
                    <span className="mt-3 text-[10px] font-mono uppercase bg-blue-900/60 text-blue-300 px-2 py-0.5 rounded">
                      Laser Scanner Active
                    </span>
                  </>
                )}
              </div>

              <div className="space-y-2 pt-1">
                <p className="text-xs text-slate-600">
                  Simulate scanning an active customer QR token:
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {jobs.slice(0, 3).map((j) => (
                    <button
                      key={j.id}
                      onClick={() => handleSimulateCameraScan(j.id)}
                      disabled={scanningSimulated}
                      className="px-3 py-1.5 text-xs bg-slate-100 hover:bg-blue-600 hover:text-white rounded-lg transition-colors font-mono cursor-pointer"
                    >
                      Scan {j.id} ({j.options.colorMode.toUpperCase()})
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'recent' && (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              <p className="text-xs text-slate-500 mb-2">
                Click any customer job in queue to inspect document preview:
              </p>
              {jobs.map((job) => (
                <div
                  key={job.id}
                  onClick={() => handleSelectJob(job.id)}
                  className="p-3 border border-slate-200 hover:border-blue-500 hover:bg-blue-50/50 rounded-xl cursor-pointer transition-all flex items-center justify-between"
                >
                  <div className="min-w-0 pr-3">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-xs text-blue-600">
                        {job.id}
                      </span>
                      <span className="text-xs font-semibold text-slate-900 truncate">
                        {job.fileName}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-2">
                      <span>{job.options.effectivePages} pages</span>
                      <span>·</span>
                      <span className="capitalize">{job.options.colorMode}</span>
                      <span>·</span>
                      <span className={`font-medium ${job.payment.status === 'paid' ? 'text-emerald-600' : 'text-amber-600'}`}>
                        {job.payment.status === 'paid' ? 'Paid' : 'Cash Pending'}
                      </span>
                    </div>
                  </div>
                  <div className="shrink-0">
                    <span className="px-2.5 py-1 text-xs font-medium bg-blue-600 text-white rounded-lg">
                      Open Preview
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'lookup' && (
            <div>
              <form onSubmit={handleSubmitLookup} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    QR Decoded URL or Job ID
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      placeholder="e.g. SP-9201 or https://...?job=SP-9201"
                      value={qrInput}
                      onChange={(e) => {
                        setQrInput(e.target.value);
                        setErrorMsg('');
                      }}
                      className="w-full pl-4 pr-11 py-3 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-blue-600 focus:border-transparent transition-all"
                      autoFocus
                    />
                    <button
                      type="submit"
                      className="absolute right-2 top-2 p-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors cursor-pointer"
                      title="Load Document"
                    >
                      <Search className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {errorMsg && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2 text-xs text-red-700">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <button
                  type="submit"
                  className="w-full py-3 px-4 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-medium text-sm rounded-xl transition-colors shadow-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Zap className="w-4 h-4" />
                  <span>Load Document & Release Print</span>
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
