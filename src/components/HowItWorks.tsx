import React from 'react';
import { Smartphone, Sliders, QrCode, Printer, CheckCircle2, ShieldCheck, Zap } from 'lucide-react';

export const HowItWorks: React.FC = () => {
  return (
    <section id="how-it-works" className="scroll-mt-20 py-16 bg-white border-y border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-2xl mx-auto mb-14">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-blue-50 border border-blue-200 rounded-full text-xs font-semibold text-blue-700 mb-3">
            <Zap className="w-3.5 h-3.5" />
            <span>Fast & Contactless</span>
          </div>
          <h2 className="text-3xl font-extrabold tracking-tight text-slate-950 font-display">
            How PrintXpress Works
          </h2>
          <p className="text-sm text-slate-500 mt-2 text-balance">
            Zero pen-drives. Zero WhatsApp forward queues. Get your documents printed in three simple steps.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 relative">
          {/* Step 1 */}
          <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 space-y-4 hover:border-blue-300 transition-colors">
            <div className="w-12 h-12 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold font-mono text-lg shadow-xs">
              01
            </div>
            <h3 className="text-lg font-bold text-slate-900 font-display">
              Scan Counter QR Code
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Walk up to any PrintXpress kiosk or counter, open your phone camera, and scan the display QR code. No app download or account registration needed.
            </p>
            <div className="pt-2 flex items-center gap-2 text-xs font-medium text-blue-700">
              <Smartphone className="w-4 h-4" />
              <span>Works with iOS Camera & Android Google Lens</span>
            </div>
          </div>

          {/* Step 2 */}
          <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 space-y-4 hover:border-blue-300 transition-colors">
            <div className="w-12 h-12 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold font-mono text-lg shadow-xs">
              02
            </div>
            <h3 className="text-lg font-bold text-slate-900 font-display">
              Upload & Choose Specs
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Upload your PDF, DOCX, or image. Pick Black & White (₹2/pg) or Color (₹10/pg), select duplex, copies, and custom page ranges.
            </p>
            <div className="pt-2 flex items-center gap-2 text-xs font-medium text-blue-700">
              <Sliders className="w-4 h-4" />
              <span>Instant transparent pricing in ₹</span>
            </div>
          </div>

          {/* Step 3 */}
          <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 space-y-4 hover:border-blue-300 transition-colors">
            <div className="w-12 h-12 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold font-mono text-lg shadow-xs">
              03
            </div>
            <h3 className="text-lg font-bold text-slate-900 font-display">
              Pay and collect prints from the desk
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Pay via UPI (GPay, PhonePe, Paytm) or cash at the counter, and collect your finished prints directly from the desk.
            </p>
            <div className="pt-2 flex items-center gap-2 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="w-4 h-4" />
              <span>Instant direct preview & pickup</span>
            </div>
          </div>
        </div>

        {/* Security Trust callout */}
        <div className="mt-12 p-4 bg-slate-50 rounded-2xl border border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                100% Privacy & Zero Malware Guarantee
              </h4>
              <p className="text-xs text-slate-500">
                Uploaded files are held in temporary memory and permanently wiped once physical printing is confirmed.
              </p>
            </div>
          </div>

          <div className="text-xs font-mono text-slate-500">
            Encrypted In-Flight Spool
          </div>
        </div>
      </div>
    </section>
  );
};
