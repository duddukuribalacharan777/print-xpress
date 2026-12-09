import React, { useState } from 'react';
import { usePrint } from '../context/PrintContext';
import { PrintJob, PaymentMethod, PaymentStatus } from '../types/print';
import {
  QrCode,
  Banknote,
  CheckCircle2,
  X,
  ArrowRight,
  Printer,
  Copy,
  Check,
} from 'lucide-react';
import { QRCodeSVG } from '../utils/qrCode';
import { formatCurrency } from '../utils/pricing';
import { getStandaloneAppUrl } from '../utils/appUrl';

interface PaymentModalProps {
  job: PrintJob;
  onClose: () => void;
  onSuccess: (updatedJob: PrintJob) => void;
}

export const PaymentModal: React.FC<PaymentModalProps> = ({
  job,
  onClose,
  onSuccess,
}) => {
  const { markPayment, pricingConfig, shopSettings, openDirectPreview } = usePrint();
  const [method, setMethod] = useState<PaymentMethod>('upi');
  const [isProcessing, setIsProcessing] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const handlePay = (selectedMethod: PaymentMethod) => {
    setIsProcessing(true);

    setTimeout(() => {
      setIsProcessing(false);
      setCompleted(true);

      const status: PaymentStatus =
        selectedMethod === 'counter' ? 'pay_at_counter' : 'pending';

      markPayment(job.id, status, selectedMethod);
      const updated = {
        ...job,
        payment: {
          method: selectedMethod,
          status,
        },
      };
      onSuccess(updated);
    }, 850);
  };

  const handleCopyLink = () => {
    const url = getStandaloneAppUrl(`?job=${job.id}`);
    navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs no-print">
      <div className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/70">
          <div>
            <h3 className="text-base font-bold text-slate-900 font-display">
              {completed
                ? method === 'counter'
                  ? 'Print Job Confirmed!'
                  : 'Order Submitted'
                : 'Choose Payment & Confirm'}
            </h3>
            <p className="text-xs text-slate-500">
              Order ID: <span className="font-mono font-bold text-blue-600">{job.id}</span>
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6">
          {!completed ? (
            <div className="space-y-5">
              {/* Order Total Highlight */}
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between">
                <div>
                  <span className="text-xs text-slate-500 block">Total Amount Due</span>
                  <span className="text-2xl font-bold font-mono text-slate-900">
                    {formatCurrency(job.pricing.total, pricingConfig.currencySymbol)}
                  </span>
                </div>
                <div className="text-right text-xs text-slate-500">
                  <span>{job.options.effectivePages} pages</span>
                  <span className="block">{job.options.copies} copy ({job.options.colorMode.toUpperCase()})</span>
                </div>
              </div>

              {/* Payment Mode Selector */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-2 uppercase tracking-wider">
                  Payment Method
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setMethod('upi')}
                    className={`p-3 rounded-xl border text-center transition-all cursor-pointer flex flex-col items-center gap-1.5 ${
                      method === 'upi'
                        ? 'border-blue-600 bg-blue-50/50 text-blue-700 ring-2 ring-blue-600/20'
                        : 'border-slate-200 hover:border-slate-300 text-slate-600'
                    }`}
                  >
                    <QrCode className="w-5 h-5" />
                    <span className="text-xs font-semibold">UPI QR Scan</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setMethod('counter')}
                    className={`p-3 rounded-xl border text-center transition-all cursor-pointer flex flex-col items-center gap-1.5 ${
                      method === 'counter'
                        ? 'border-blue-600 bg-blue-50/50 text-blue-700 ring-2 ring-blue-600/20'
                        : 'border-slate-200 hover:border-slate-300 text-slate-600'
                    }`}
                  >
                    <Banknote className="w-5 h-5" />
                    <span className="text-xs font-semibold">Pay at Counter</span>
                  </button>
                </div>
              </div>

              {/* Method Details */}
              {method === 'upi' && (
                <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 text-center space-y-3">
                  <span className="text-xs text-slate-600 font-medium block">
                    Scan with any UPI app (GPay, PhonePe, Paytm, BHIM):
                  </span>
                  <div className="flex justify-center">
                    <div className="p-2 bg-white rounded-lg border border-slate-200 shadow-xs inline-block">
                      <QRCodeSVG
                        value={`upi://pay?pa=${shopSettings.upiId}&pn=${encodeURIComponent(shopSettings.shopName)}&am=${job.pricing.total}&cu=INR`}
                        size={130}
                        includeMargin={false}
                      />
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500">
                    UPI ID: <strong>{shopSettings.upiId}</strong>
                  </div>
                </div>
              )}
              {method === 'upi' && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  Online payment verification is temporarily unavailable. UPI transfers remain
                  pending until shop staff confirm receipt; this screen will not mark them paid.
                </div>
              )}

              {method === 'counter' && (
                <div className="p-4 bg-amber-50 rounded-xl border border-amber-200 text-xs text-amber-900 space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold">
                    <Banknote className="w-4 h-4 text-amber-700" />
                    <span>Cash on Collection Mode Selected</span>
                  </div>
                  <p className="text-amber-800">
                    Your job will be queued immediately. You can scan your QR code token with the cashier to pay cash when collecting your physical prints.
                  </p>
                </div>
              )}

              {/* Submit CTA */}
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => handlePay(method)}
                className="w-full py-3.5 px-4 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 disabled:opacity-50 text-white font-bold text-sm rounded-xl transition-all shadow-xs flex items-center justify-center gap-2 cursor-pointer"
              >
                {isProcessing ? (
                  <span>Processing Authorization...</span>
                ) : (
                  <>
                    <span>
                      {method === 'counter'
                        ? 'Confirm Job & Generate QR Token'
                        : 'Continue with UPI (verification pending)'}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          ) : (
            /* Post-Payment Success Card with Pure QR Code (No PIN) */
            <div className="text-center space-y-5 py-2">
              <div className="w-12 h-12 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-7 h-7" />
              </div>

              <div>
                <h4 className="text-lg font-bold text-slate-900 font-display">
                  Print Token Generated
                </h4>
                <p className="text-xs text-slate-500 mt-1">
                  {method === 'counter'
                    ? `Your document is queued at ${shopSettings.shopName}. Pay at the counter.`
                    : `Your UPI transfer is pending confirmation by ${shopSettings.shopName}.`}
                </p>
              </div>

              {/* Dynamic Camera-Scannable QR Code Token (No PIN) */}
              <div className="p-5 bg-slate-50 border border-slate-200 rounded-2xl inline-block max-w-[280px] mx-auto shadow-xs">
                <QRCodeSVG
                  value={getStandaloneAppUrl(`?job=${job.id}`)}
                  size={160}
                  includeMargin={true}
                />
                <div className="mt-3 pt-3 border-t border-slate-200">
                  <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                    Order ID
                  </span>
                  <div className="text-lg font-bold font-mono tracking-wider text-slate-900 mt-0.5">
                    {job.id}
                  </div>
                  <button
                    onClick={handleCopyLink}
                    className="mt-2 text-xs text-slate-600 hover:text-slate-900 flex items-center justify-center gap-1 mx-auto cursor-pointer"
                  >
                    {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedLink ? 'Link Copied' : 'Copy Direct QR Link'}</span>
                  </button>
                </div>
              </div>

              {/* Direct Actions */}
              <div className="space-y-2 pt-2">
                <button
                  onClick={() => {
                    onClose();
                    openDirectPreview(job.id);
                  }}
                  className="w-full py-3 px-4 bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>Open Direct Document Preview & Print</span>
                </button>

                <button
                  onClick={onClose}
                  className="w-full py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium text-xs rounded-xl transition-colors cursor-pointer"
                >
                  Close Window
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
