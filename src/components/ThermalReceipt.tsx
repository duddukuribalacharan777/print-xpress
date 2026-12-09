import React from 'react';
import { PrintJob } from '../types/print';
import { usePrint } from '../context/PrintContext';
import { QRCodeSVG } from '../utils/qrCode';
import { formatCurrency } from '../utils/pricing';
import { getStandaloneAppUrl } from '../utils/appUrl';

interface ThermalReceiptProps {
  job: PrintJob;
  onClose?: () => void;
}

export const ThermalReceipt: React.FC<ThermalReceiptProps> = ({ job, onClose }) => {
  const { shopSettings, pricingConfig } = usePrint();

  const handlePrintSlip = () => {
    window.print();
  };

  return (
    <div className="printable-receipt bg-white text-slate-900 border border-slate-300 rounded-lg p-5 max-w-[320px] mx-auto font-mono text-xs shadow-sm">
      {/* Receipt Header */}
      <div className="text-center pb-3 border-b border-dashed border-slate-400">
        <h2 className="text-sm font-bold tracking-tight uppercase">
          {shopSettings.shopName}
        </h2>
        <p className="text-[10px] text-slate-600 mt-0.5">{shopSettings.counterName}</p>
        <p className="text-[10px] text-slate-500">{shopSettings.address}</p>
        <p className="text-[10px] text-slate-500">Ph: {shopSettings.contactPhone}</p>
      </div>

      {/* Order & Token Details (No PIN) */}
      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1 text-[11px]">
        <div className="flex justify-between">
          <span className="text-slate-500">Order ID:</span>
          <span className="font-bold">{job.id}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-500">Date/Time:</span>
          <span>{new Date(job.createdAt).toLocaleDateString()} {new Date(job.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-500">Customer:</span>
          <span className="truncate max-w-[150px]">{job.customer.name}</span>
        </div>
      </div>

      {/* Itemized Print Specs (No Binding) */}
      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1.5 text-[11px]">
        <div className="font-semibold text-slate-800 truncate" title={job.fileName}>
          {job.fileName}
        </div>
        <div className="flex justify-between text-slate-600">
          <span>{job.options.effectivePages} pgs × {job.options.copies} copy ({job.options.colorMode.toUpperCase()})</span>
          <span>{formatCurrency(job.pricing.pagesCost, pricingConfig.currencySymbol)}</span>
        </div>
        {job.pricing.paperSurcharge > 0 && (
          <div className="flex justify-between text-slate-600">
            <span>Special Paper ({job.options.paperWeight})</span>
            <span>{formatCurrency(job.pricing.paperSurcharge, pricingConfig.currencySymbol)}</span>
          </div>
        )}
      </div>

      {/* Financial Breakdown */}
      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1 text-[11px]">
        <div className="flex justify-between font-bold text-sm text-slate-900">
          <span>TOTAL:</span>
          <span>{formatCurrency(job.pricing.total, pricingConfig.currencySymbol)}</span>
        </div>
      </div>

      {/* Payment Settlement Information */}
      <div className="py-2 text-[10px] space-y-0.5">
        <div className="flex justify-between">
          <span className="text-slate-500">Payment Mode:</span>
          <span className="font-semibold uppercase">{job.payment.method}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-500">Status:</span>
          <span className={`font-semibold uppercase ${job.payment.status === 'paid' ? 'text-emerald-700' : 'text-amber-700'}`}>
            {job.payment.status === 'paid' ? 'SETTLED / PAID' : 'COLLECT CASH AT COUNTER'}
          </span>
        </div>
        {job.payment.transactionId && (
          <div className="flex justify-between">
            <span className="text-slate-500">Txn Ref:</span>
            <span className="truncate max-w-[140px]">{job.payment.transactionId}</span>
          </div>
        )}
      </div>

      {/* Dynamic QR Barcode Token */}
      <div className="pt-3 pb-1 flex flex-col items-center border-t border-dashed border-slate-400">
        <QRCodeSVG
          value={getStandaloneAppUrl(`?job=${job.id}`)}
          size={100}
          includeMargin={true}
        />
        <span className="mt-1 text-[10px] font-mono font-bold tracking-widest">
          *{job.id}*
        </span>
        <p className="mt-2 text-[9px] text-slate-500 text-center">
          Scan QR at kiosk for instant document reprint or pickup verification.
        </p>
      </div>

      {/* Screen action buttons (hidden when printing) */}
      <div className="mt-3 pt-2 flex items-center justify-between gap-2 no-print border-t border-slate-200">
        <button
          onClick={handlePrintSlip}
          className="flex-1 py-1.5 px-3 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
        >
          Print Slip
        </button>
        {onClose && (
          <button
            onClick={onClose}
            className="py-1.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium rounded-md transition-colors cursor-pointer"
          >
            Close
          </button>
        )}
      </div>
    </div>
  );
};
