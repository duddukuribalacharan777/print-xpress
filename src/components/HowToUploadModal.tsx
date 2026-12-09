import React from 'react';
import {
  X,
  Smartphone,
  QrCode,
  FileUp,
  Printer,
  CheckCircle2,
  ArrowRight,
  ExternalLink,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { usePrint } from '../context/PrintContext';
import { getStandaloneAppUrl } from '../utils/appUrl';

interface HowToUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const HowToUploadModal: React.FC<HowToUploadModalProps> = ({ isOpen, onClose }) => {
  const { setCurrentView } = usePrint();

  if (!isOpen) return null;

  const standaloneUrl = getStandaloneAppUrl();

  const handleStartUpload = () => {
    onClose();
    setCurrentView('upload_config');
  };

  const handleOpenKiosk = () => {
    onClose();
    setCurrentView('kiosk_display');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm no-print animate-in fade-in duration-200">
      <div className="bg-white rounded-3xl max-w-2xl w-full p-6 sm:p-8 shadow-2xl border border-slate-200 relative overflow-hidden space-y-6">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-100 pb-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-blue-50 text-blue-700 rounded-full text-[11px] font-bold uppercase tracking-wider">
              <Zap className="w-3.5 h-3.5" />
              <span>Step-by-Step Guide</span>
            </div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 font-display">
              How to Upload & Print Documents
            </h2>
            <p className="text-xs text-slate-500">
              Print in under 60 seconds directly from your phone camera or laptop browser.
            </p>
          </div>

          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
            title="Close guide"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 3 Step Visual Guide with Animated Icons */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Step 1 */}
          <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 flex flex-col justify-between space-y-3 relative group hover:border-blue-400 transition-colors">
            <div>
              <div className="w-12 h-12 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center mb-3 relative overflow-hidden">
                <Smartphone className="w-6 h-6 z-10 transition-transform group-hover:scale-110" />
                <span className="absolute -bottom-1 -right-1 text-slate-900/10 font-bold text-2xl font-mono">1</span>
                {/* Animated scan beam */}
                <div className="absolute inset-x-0 h-0.5 bg-blue-500 top-0 animate-[bounce_2s_infinite]" />
              </div>

              <span className="text-[10px] font-bold uppercase tracking-wider text-blue-600 block">
                Step 1
              </span>
              <h3 className="text-sm font-bold text-slate-900 mt-0.5 font-display">
                Scan Station QR
              </h3>
              <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                Open your smartphone camera (iOS Camera or Android Google Lens) and scan the QR on the counter screen to open PrintXpress on your phone.
              </p>
            </div>

            <div className="pt-2 border-t border-slate-200/60 text-[11px] text-slate-400 font-mono">
              No app download required
            </div>
          </div>

          {/* Step 2 */}
          <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 flex flex-col justify-between space-y-3 relative group hover:border-blue-400 transition-colors">
            <div>
              <div className="w-12 h-12 rounded-xl bg-indigo-100 text-indigo-600 flex items-center justify-center mb-3 relative overflow-hidden">
                <FileUp className="w-6 h-6 z-10 transition-transform group-hover:-translate-y-1" />
                <span className="absolute -bottom-1 -right-1 text-slate-900/10 font-bold text-2xl font-mono">2</span>
                {/* Animated pulse dot */}
                <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-indigo-500 animate-ping" />
              </div>

              <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 block">
                Step 2
              </span>
              <h3 className="text-sm font-bold text-slate-900 mt-0.5 font-display">
                Select & Configure
              </h3>
              <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                Upload your PDF, Word file, or images. Choose Black & White or Color, paper size, and duplex options.
              </p>
            </div>

            <div className="pt-2 border-t border-slate-200/60 text-[11px] text-slate-400 font-mono">
              Auto-calculates pricing in ₹
            </div>
          </div>

          {/* Step 3 */}
          <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 flex flex-col justify-between space-y-3 relative group hover:border-emerald-400 transition-colors">
            <div>
              <div className="w-12 h-12 rounded-xl bg-emerald-100 text-emerald-600 flex items-center justify-center mb-3 relative overflow-hidden">
                <Printer className="w-6 h-6 z-10 transition-transform group-hover:rotate-6" />
                <span className="absolute -bottom-1 -right-1 text-slate-900/10 font-bold text-2xl font-mono">3</span>
                {/* Animated checkmark */}
                <span className="absolute bottom-1 right-1 text-emerald-600">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                </span>
              </div>

              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 block">
                Step 3
              </span>
              <h3 className="text-sm font-bold text-slate-900 mt-0.5 font-display">
                Instant Counter Release
              </h3>
              <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                Pay instantly via UPI or at the counter, and collect your finished document prints directly from the counter desk!
              </p>
            </div>

            <div className="pt-2 border-t border-slate-200/60 text-[11px] text-slate-400 font-mono">
              Fast contactless pickup
            </div>
          </div>
        </div>

        {/* Clean Web URL Callout */}
        <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="space-y-0.5">
            <span className="font-semibold text-blue-900 block">
              PrintXpress Live Website:
            </span>
            <a
              href={standaloneUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-display font-extrabold text-blue-700 hover:underline text-sm inline-flex items-center gap-1"
            >
              <span>PrintXpress</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          <a
            href={standaloneUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold text-xs flex items-center gap-1 transition-colors"
          >
            <span>Open PrintXpress</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        {/* Footer Actions */}
        <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
          <button
            onClick={handleOpenKiosk}
            className="px-4 py-2.5 text-xs font-semibold text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer flex items-center gap-1.5"
          >
            <QrCode className="w-4 h-4 text-blue-600" />
            <span>Open Counter Kiosk Screen</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
            >
              Close
            </button>
            <button
              onClick={handleStartUpload}
              className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition-colors shadow-xs flex items-center gap-1.5 cursor-pointer"
            >
              <span>Upload Document Now</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
