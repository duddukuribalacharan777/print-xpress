import React from 'react';
import { usePrint } from '../context/PrintContext';
import {
  Printer,
  Smartphone,
  X,
} from 'lucide-react';
import { QRCodeSVG } from '../utils/qrCode';
import { getStandaloneAppUrl } from '../utils/appUrl';

export const CounterKioskDisplay: React.FC = () => {
  const {
    shopSettings,
    setCurrentView,
    jobs,
  } = usePrint();

  const currentResolvedUrl = getStandaloneAppUrl('?view=upload');

  const activeQueueCount = jobs.filter(
    (j) => j.status === 'queued' || j.status === 'printing'
  ).length;

  return (
    <div className="min-h-screen bg-slate-950 text-white flex flex-col justify-between p-6 sm:p-10 no-print">
      {/* Top Bar of Kiosk */}
      <div className="flex items-center justify-between border-b border-slate-800 pb-6">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-lg shadow-blue-500/20">
            <Printer className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight font-display">
              {shopSettings.shopName}
            </h1>
            <p className="text-xs text-slate-400">
              {shopSettings.counterName} · Station Code: <span className="font-mono text-blue-400">{shopSettings.stationCode}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 bg-slate-800/80 rounded-full border border-slate-700 text-xs">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-slate-300">Station Active · {activeQueueCount} in Queue</span>
          </div>

          <button
            onClick={() => setCurrentView('kiosk_landing')}
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
            title="Exit to Home"
          >
            <X className="w-6 h-6" />
          </button>
        </div>
      </div>

      {/* Main Kiosk Center Station */}
      <div className="max-w-4xl mx-auto my-auto w-full py-6 text-center space-y-6">
        <div>
          <span className="text-xs font-mono font-bold tracking-widest text-blue-400 uppercase bg-blue-950/80 px-3 py-1 rounded-full border border-blue-800/60 inline-block mb-3">
            Contactless Self-Service Printing
          </span>
          <h2 className="text-3xl sm:text-5xl font-extrabold tracking-tight font-display leading-tight text-white">
            Scan with your Phone to Print
          </h2>
          <p className="text-sm sm:text-base text-slate-400 max-w-xl mx-auto mt-2">
            Open your phone camera to upload documents directly, or click upload below to print from this computer.
          </p>
        </div>

        {/* Counter Station QR Card */}
        <div className="inline-block p-6 sm:p-8 bg-white rounded-3xl shadow-2xl shadow-blue-600/10 border-4 border-blue-500/30 text-slate-900 max-w-md w-full text-left">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center">
                <Printer className="w-4 h-4" />
              </div>
              <span className="text-sm font-bold text-slate-900 font-display">
                PrintXpress Station
              </span>
            </div>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">
              ONLINE
            </span>
          </div>

          <div className="flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-800 mb-3 text-center">
            <Smartphone className="w-4 h-4 text-blue-600" />
            <span>Point phone camera to open upload page:</span>
          </div>

          {/* QR Code Matrix */}
          <div className="text-center">
            <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 inline-block">
              <QRCodeSVG
                value={currentResolvedUrl}
                size={210}
                fgColor="#1E3A8A"
                bgColor="#FFFFFF"
                includeMargin={true}
                showBrandBadge={true}
              />
            </div>
          </div>

          <p className="text-[11px] font-mono text-slate-500 mt-3 text-center">
            Decodes automatically on iOS Camera & Android Google Lens
          </p>
        </div>

      </div>
    </div>
  );
};
