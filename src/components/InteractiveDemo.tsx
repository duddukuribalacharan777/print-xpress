import React, { useState, useRef } from 'react';
import { usePrint } from '../context/PrintContext';
import {
  PrintJob,
  PrintOptions,
  ColorMode,
  PaperSize,
  Orientation,
  Sides,
  PaperWeight,
} from '../types/print';
import {
  UploadCloud,
  FileText,
  Check,
  AlertCircle,
  Printer,
  ChevronRight,
  Info,
  Sparkles,
} from 'lucide-react';
import {
  calculateJobPricing,
  parsePageRange,
  formatCurrency,
} from '../utils/pricing';
import { PaymentModal } from './PaymentModal';

export const InteractiveDemo: React.FC = () => {
  const { pricingConfig, createJob, customerPhone, setCustomerPhone } = usePrint();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // File state
  const [selectedFile, setSelectedFile] = useState<{
    name: string;
    size: number;
    type: 'pdf' | 'docx' | 'image' | 'text';
    pageCount: number;
  }>({
    name: 'College_Course_Syllabus_2026.pdf',
    size: 1024 * 380,
    type: 'pdf',
    pageCount: 6,
  });

  const [customerName, setCustomerName] = useState('Rahul Deshmukh');
  const [phone, setPhone] = useState(customerPhone);

  // Print options state
  const [colorMode, setColorMode] = useState<ColorMode>('bw');
  const [paperSize, setPaperSize] = useState<PaperSize>('a4');
  const [orientation, setOrientation] = useState<Orientation>('portrait');
  const [sides, setSides] = useState<Sides>('duplex');
  const [copies, setCopies] = useState<number>(1);
  const [pageRangeStr, setPageRangeStr] = useState<string>('All');
  const [paperWeight, setPaperWeight] = useState<PaperWeight>('75gsm');

  // Modal & Payment state
  const [activeCreatedJob, setActiveCreatedJob] = useState<PrintJob | null>(null);
  const [isPaymentOpen, setIsPaymentOpen] = useState(false);

  // Calculate parsed page range
  const parsedRange = parsePageRange(pageRangeStr, selectedFile.pageCount);
  const effectivePages = parsedRange.valid ? parsedRange.count : selectedFile.pageCount;

  const currentOptions: PrintOptions = {
    colorMode,
    paperSize,
    orientation,
    sides,
    copies,
    pageRange: pageRangeStr,
    effectivePages,
    paperWeight,
  };

  const pricing = calculateJobPricing(currentOptions, pricingConfig);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    let detectedType: 'pdf' | 'docx' | 'image' | 'text' = 'pdf';
    if (file.type.includes('image')) detectedType = 'image';
    else if (file.name.endsWith('.docx') || file.name.endsWith('.doc')) detectedType = 'docx';
    else if (file.name.endsWith('.txt')) detectedType = 'text';

    let estimatedPages = 1;
    if (detectedType === 'image') estimatedPages = 1;
    else if (file.size < 100000) estimatedPages = Math.max(1, Math.ceil(file.size / 25000));
    else estimatedPages = Math.min(60, Math.max(2, Math.round(file.size / 80000)));

    setSelectedFile({
      name: file.name,
      size: file.size,
      type: detectedType,
      pageCount: estimatedPages,
    });
    setPageRangeStr('All');
  };

  const handlePresetSelect = (presetName: string, pages: number, type: 'pdf' | 'image' | 'docx') => {
    setSelectedFile({
      name: presetName,
      size: pages * 95000,
      type,
      pageCount: pages,
    });
    setPageRangeStr('All');
  };

  const handleProceedToPayment = () => {
    if (!parsedRange.valid) return;

    setCustomerPhone(phone);

    const job = createJob({
      fileName: selectedFile.name,
      fileSize: selectedFile.size,
      fileType: selectedFile.type,
      pageCount: selectedFile.pageCount,
      options: currentOptions,
      pricing,
      customer: {
        name: customerName,
        phone,
      },
      status: 'queued',
      payment: {
        method: 'upi',
        status: 'pay_at_counter',
      },
    });

    setActiveCreatedJob(job);
    setIsPaymentOpen(true);
  };

  return (
    <section id="working-demo" className="scroll-mt-20 py-16 bg-slate-50 border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        <div className="text-center max-w-2xl mx-auto">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-blue-50 border border-blue-200 rounded-full text-xs font-semibold text-blue-700 mb-3">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Interactive Demo</span>
          </div>
          <h2 className="text-3xl font-extrabold tracking-tight text-slate-950 font-display">
            Print Calculator & Live Preview
          </h2>
          <p className="text-sm text-slate-500 mt-2 text-balance">
            Configure printing options, see instant cost calculations in ₹, and generate a camera-scannable QR code token.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left Column: Dropzone & Options (7 cols) */}
          <div className="lg:col-span-7 space-y-6">
            {/* Document Selection Card */}
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Step 1: Choose or Upload File
                </span>
                <span className="text-xs text-slate-500">PDF, DOCX, TXT, Images</span>
              </div>

              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-slate-300 hover:border-blue-500 hover:bg-blue-50/20 rounded-xl p-5 text-center cursor-pointer transition-colors"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.docx,.doc,.txt,image/*"
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto mb-2">
                  <UploadCloud className="w-5 h-5" />
                </div>
                <p className="text-xs font-semibold text-slate-900">
                  Drop your document here or <span className="text-blue-600 underline">browse files</span>
                </p>
              </div>

              {/* Active File Bar */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 truncate" title={selectedFile.name}>
                      {selectedFile.name}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      <strong>{selectedFile.pageCount} pages</strong> · {(selectedFile.size / 1024).toFixed(0)} KB
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handlePresetSelect('Campus_Robotics_Poster.png', 1, 'image')}
                    className="text-[10px] px-2 py-1 bg-white hover:bg-slate-100 rounded border border-slate-200 text-slate-700 cursor-pointer"
                  >
                    1-pg Poster
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePresetSelect('AI_Lab_Manual_Final.pdf', 14, 'pdf')}
                    className="text-[10px] px-2 py-1 bg-white hover:bg-slate-100 rounded border border-slate-200 text-slate-700 cursor-pointer"
                  >
                    14-pg Manual
                  </button>
                </div>
              </div>
            </div>

            {/* Print Options Card (No Binding) */}
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-5">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400 block">
                Step 2: Print Specifications
              </span>

              {/* Color Mode */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-2">
                  Color Mode
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setColorMode('bw')}
                    className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                      colorMode === 'bw'
                        ? 'border-blue-600 bg-blue-50/50 text-blue-900 ring-2 ring-blue-600/20'
                        : 'border-slate-200 hover:border-slate-300 text-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-xs">Black & White</span>
                      <span className="text-xs font-mono font-bold">
                        {formatCurrency(pricingConfig.baseBwRate, pricingConfig.currencySymbol)}/pg
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Monochrome for assignments & notes
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setColorMode('color')}
                    className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                      colorMode === 'color'
                        ? 'border-blue-600 bg-blue-50/50 text-blue-900 ring-2 ring-blue-600/20'
                        : 'border-slate-200 hover:border-slate-300 text-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-xs">Full Color</span>
                      <span className="text-xs font-mono font-bold">
                        {formatCurrency(pricingConfig.baseColorRate, pricingConfig.currencySymbol)}/pg
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Vivid laser color for reports & flyers
                    </p>
                  </button>
                </div>
              </div>

              {/* Sides & Copies */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Sides
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setSides('simplex')}
                      className={`py-2 px-3 text-xs font-semibold rounded-lg border text-center transition-colors cursor-pointer ${
                        sides === 'simplex'
                          ? 'border-blue-600 bg-blue-50 text-blue-700'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Single-Sided
                    </button>
                    <button
                      type="button"
                      onClick={() => setSides('duplex')}
                      className={`py-2 px-3 text-xs font-semibold rounded-lg border text-center transition-colors cursor-pointer ${
                        sides === 'duplex'
                          ? 'border-blue-600 bg-blue-50 text-blue-700'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Double-Sided ({pricingConfig.duplexDiscountPercent}% off)
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Copies
                  </label>
                  <div className="flex items-center">
                    <button
                      type="button"
                      onClick={() => setCopies((c) => Math.max(1, c - 1))}
                      className="w-9 h-8 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-l-lg font-bold text-slate-700 cursor-pointer"
                    >
                      -
                    </button>
                    <input
                      type="number"
                      min="1"
                      max="50"
                      value={copies}
                      onChange={(e) => setCopies(Math.max(1, parseInt(e.target.value, 10) || 1))}
                      className="w-full h-8 text-center font-mono font-bold text-xs text-slate-900 border-y border-slate-300 bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setCopies((c) => Math.min(50, c + 1))}
                      className="w-9 h-8 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-r-lg font-bold text-slate-700 cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              {/* Page Range */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-700">
                    Page Selection
                  </label>
                  <span className="text-[11px] text-slate-500 font-mono">
                    {effectivePages} of {selectedFile.pageCount} pages selected
                  </span>
                </div>
                <input
                  type="text"
                  placeholder="e.g. All or 1-3, 5"
                  value={pageRangeStr}
                  onChange={(e) => setPageRangeStr(e.target.value)}
                  className={`w-full px-3 py-2 text-xs font-mono rounded-lg border bg-slate-50 focus:bg-white focus:outline-hidden ${
                    parsedRange.valid
                      ? 'border-slate-300 focus:border-blue-600'
                      : 'border-red-400 bg-red-50 text-red-900'
                  }`}
                />
              </div>

              {/* Paper Stock Weight */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Paper Stock
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setPaperWeight('75gsm')}
                    className={`p-2 rounded-lg border text-xs text-center transition-colors cursor-pointer ${
                      paperWeight === '75gsm'
                        ? 'border-blue-600 bg-blue-50 text-blue-700 font-semibold'
                        : 'border-slate-200 text-slate-600'
                    }`}
                  >
                    75 GSM Standard
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaperWeight('100gsm')}
                    className={`p-2 rounded-lg border text-xs text-center transition-colors cursor-pointer ${
                      paperWeight === '100gsm'
                        ? 'border-blue-600 bg-blue-50 text-blue-700 font-semibold'
                        : 'border-slate-200 text-slate-600'
                    }`}
                  >
                    100 GSM Bond (+{formatCurrency(pricingConfig.paperSurcharges['100gsm'], pricingConfig.currencySymbol)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaperWeight('180gsm_glossy')}
                    className={`p-2 rounded-lg border text-xs text-center transition-colors cursor-pointer ${
                      paperWeight === '180gsm_glossy'
                        ? 'border-blue-600 bg-blue-50 text-blue-700 font-semibold'
                        : 'border-slate-200 text-slate-600'
                    }`}
                  >
                    180 GSM Glossy (+{formatCurrency(pricingConfig.paperSurcharges['180gsm_glossy'], pricingConfig.currencySymbol)})
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Live Price Card & Instant QR Trigger (5 cols) */}
          <div className="lg:col-span-5 space-y-4 lg:sticky lg:top-24">
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
              <div className="border-b border-slate-100 pb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Step 3: Instant Calculation
                </span>
                <h3 className="text-base font-bold text-slate-900 mt-0.5 font-display">
                  Order Breakdown
                </h3>
              </div>

              {/* Itemized Calculation */}
              <div className="space-y-2 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>
                    {effectivePages} pages × {copies} copy ({colorMode.toUpperCase()})
                  </span>
                  <span className="font-mono text-slate-900 font-semibold">
                    {formatCurrency(pricing.pagesCost, pricingConfig.currencySymbol)}
                  </span>
                </div>

                {sides === 'duplex' && effectivePages > 1 && (
                  <div className="flex justify-between text-emerald-600">
                    <span>Duplex Eco Discount ({pricingConfig.duplexDiscountPercent}%)</span>
                    <span className="font-mono font-medium">Applied</span>
                  </div>
                )}

                {pricing.paperSurcharge > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>Special Paper Stock</span>
                    <span className="font-mono text-slate-900 font-semibold">
                      {formatCurrency(pricing.paperSurcharge, pricingConfig.currencySymbol)}
                    </span>
                  </div>
                )}

                <div className="flex justify-between items-center text-sm font-bold text-slate-950 pt-2.5 border-t border-slate-200">
                  <span>Total Amount:</span>
                  <span className="text-2xl font-mono text-blue-600 font-extrabold">
                    {formatCurrency(pricing.total, pricingConfig.currencySymbol)}
                  </span>
                </div>
              </div>

              {/* Action Button */}
              <button
                type="button"
                disabled={!parsedRange.valid}
                onClick={handleProceedToPayment}
                className="w-full py-3.5 px-4 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 disabled:opacity-50 text-white font-bold text-xs rounded-xl transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>Proceed to UPI Payment & Get QR Token</span>
                <ChevronRight className="w-4 h-4" />
              </button>

              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-start gap-2 text-[11px] text-slate-600">
                <Info className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
                <span>
                  Generates an ISO standard QR code recognizable by any smartphone camera. Settle via UPI or choose <strong>Pay at Counter</strong>.
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Payment & Job Token Modal */}
      {isPaymentOpen && activeCreatedJob && (
        <PaymentModal
          job={activeCreatedJob}
          onClose={() => setIsPaymentOpen(false)}
          onSuccess={(updated) => setActiveCreatedJob(updated)}
        />
      )}
    </section>
  );
};
