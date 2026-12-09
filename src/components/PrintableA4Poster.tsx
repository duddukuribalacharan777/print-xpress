import React from 'react';
import { QRCodeSVG } from '../utils/qrCode';
import { Printer, X, Smartphone, Zap } from 'lucide-react';

interface PrintableA4PosterProps {
  shopName: string;
  qrUrl: string;
  onClose: () => void;
}

export const PrintableA4Poster: React.FC<PrintableA4PosterProps> = ({
  shopName,
  qrUrl,
  onClose,
}) => {

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
      {/* Controls Bar (hidden during physical print) */}
      <div className="fixed top-4 right-4 z-50 flex items-center gap-2 no-print bg-white p-2 rounded-2xl shadow-xl border border-slate-200">
        <button
          onClick={handlePrint}
          className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer shadow-sm"
        >
          <Printer className="w-4 h-4" />
          <span>Print A4 Poster</span>
        </button>
        <button
          onClick={onClose}
          className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
          title="Close Poster View"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* A4 Sheet Container */}
      <div className="bg-white text-slate-900 rounded-2xl shadow-2xl border border-slate-300 w-full max-w-[595px] min-h-[842px] p-8 sm:p-12 flex flex-col justify-between text-center relative my-8 print:m-0 print:p-8 print:shadow-none print:border-none print:w-full print:max-w-none">
        {/* Poster Top Banner */}
        <div className="space-y-4">
          <div className="inline-flex items-center gap-2 px-4 py-1.5 bg-blue-50 text-blue-800 rounded-full text-xs font-extrabold uppercase tracking-widest border border-blue-200">
            <Zap className="w-4 h-4 text-blue-600" />
            <span>Contactless Document Printing</span>
          </div>

          <h1 className="text-4xl sm:text-5xl font-black tracking-tight text-slate-950 font-display uppercase leading-tight">
            Scan to Print
          </h1>

          <div className="text-2xl font-extrabold text-blue-600 tracking-tight font-display">
            {shopName}
          </div>

          <p className="text-xs sm:text-sm text-slate-500 max-w-sm mx-auto">
            No pen drive needed. Point your smartphone camera at the QR code below to upload documents directly from your phone.
          </p>
        </div>

        {/* Central High-Resolution PrintXpress QR Code */}
        <div className="my-auto py-8">
          <div className="inline-block p-6 sm:p-8 bg-white border-4 border-blue-900 rounded-3xl shadow-xl">
            <QRCodeSVG
              value={qrUrl}
              size={260}
              fgColor="#1E3A8A"
              bgColor="#FFFFFF"
              includeMargin={true}
              showBrandBadge={true}
            />
            <div className="mt-4 pt-3 border-t-2 border-dashed border-slate-300 space-y-0.5">
              <span className="text-base font-extrabold text-blue-600 font-display block">
                PrintXpress
              </span>
              <span className="text-xs font-medium text-slate-500 block">
                Scan QR with camera to open PrintXpress Upload
              </span>
            </div>
          </div>

          <div className="flex items-center justify-center gap-2 text-xs font-semibold text-slate-800 mt-6">
            <Smartphone className="w-4 h-4 text-blue-600" />
            <span>Decodes instantly on iPhone Camera & Android Google Lens</span>
          </div>
        </div>
      </div>
    </div>
  );
};
