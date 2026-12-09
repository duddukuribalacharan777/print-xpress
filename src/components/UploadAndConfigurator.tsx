import React, { useState, useRef, useMemo } from 'react';
import { usePrint } from '../context/PrintContext';
import {
  ColorMode,
  PaperSize,
  Orientation,
  Sides,
  PaperWeight,
  DocumentPagePreview,
  PrintJob,
} from '../types/print';
import { calculateJobPricing, parsePageRange, formatCurrency } from '../utils/pricing';
import { buildReceiverPaymentQrPayload, QRCodeSVG } from '../utils/qrCode';
import {
  Upload,
  FileText,
  Image as ImageIcon,
  CheckCircle2,
  Trash2,
  Sliders,
  ArrowLeft,
  ArrowRight,
  Printer,
  ShieldCheck,
  AlertTriangle,
  Banknote,
  Check,
  Loader2,
  Smartphone,
  Sparkles,
  Plus,
} from 'lucide-react';

interface UploadedFileItem {
  id: string;
  fileName: string;
  fileSize: number;
  fileType: 'pdf' | 'docx' | 'image' | 'text';
  pageCount: number;
  samplePages: DocumentPagePreview[];
  fileDataUrl?: string;
}

interface PresetDocument {
  label: string;
  fileName: string;
  fileSize: number;
  fileType: 'pdf' | 'docx' | 'image';
  pageCount: number;
  pages: DocumentPagePreview[];
}

const PRESET_DOCUMENTS: PresetDocument[] = [
  {
    label: 'B.Tech Lab Record (8 Pages PDF)',
    fileName: 'CS304_Compiler_Design_Lab_Manual.pdf',
    fileSize: 1840000,
    fileType: 'pdf',
    pageCount: 8,
    pages: [
      {
        pageNumber: 1,
        title: 'CS304: COMPILER DESIGN LABORATORY RECORD',
        contentSnippet:
          'Experiment 1: Lexical Analyzer implementation in C for recognizing identifiers, constants, and relational operators.',
        hasChartsOrImages: false,
      },
      {
        pageNumber: 2,
        title: 'Experiment 2: Shift-Reduce Parser & FIRST/FOLLOW Sets',
        contentSnippet:
          'Parse tree construction and syntax validation for context-free arithmetic grammar expressions.',
        hasChartsOrImages: true,
        accentColor: '#2563EB',
      },
    ],
  },
  {
    label: 'Event Poster A3 (1 Page Color Photo)',
    fileName: 'Campus_Hackathon_2026_Keynote_Poster.png',
    fileSize: 3420000,
    fileType: 'image',
    pageCount: 1,
    pages: [
      {
        pageNumber: 1,
        title: 'HACK-XPRESS 2026 — 36 HOUR NATIONAL HACKATHON',
        contentSnippet:
          'Venue: Main Auditorium. Registration open now. Cash prizes worth ₹2,00,000 and cloud credits.',
        hasChartsOrImages: true,
        accentColor: '#7C3AED',
      },
    ],
  },
  {
    label: 'Semester Exam Notes (16 Pages PDF)',
    fileName: 'Database_Management_Systems_Revision_Notes.pdf',
    fileSize: 2910000,
    fileType: 'pdf',
    pageCount: 16,
    pages: [
      {
        pageNumber: 1,
        title: 'UNIT 1–4 COMPLETE REVISION: B+ TREES & NORMALIZATION',
        contentSnippet:
          '1NF, 2NF, 3NF, BCNF decomposition algorithms, lossless join verification, and dependency preservation.',
        hasChartsOrImages: true,
        accentColor: '#059669',
      },
    ],
  },
];

type CustomerStep = 1 | 2 | 3 | 4;
type UpiAppId = 'gpay' | 'phonepe' | 'paytm' | 'bhim';

const UPI_APPS: {
  id: UpiAppId;
  name: string;
  tagline: string;
  badgeBg: string;
  badgeText: string;
  schemePrefix: string;
}[] = [
  {
    id: 'gpay',
    name: 'Google Pay (GPay)',
    tagline: 'Instant UPI via Google Pay',
    badgeBg: 'bg-blue-600',
    badgeText: 'GPay',
    schemePrefix: 'tez://upi/pay',
  },
  {
    id: 'phonepe',
    name: 'PhonePe',
    tagline: 'Fast UPI payment via PhonePe',
    badgeBg: 'bg-purple-600',
    badgeText: 'Pe',
    schemePrefix: 'phonepe://pay',
  },
  {
    id: 'paytm',
    name: 'Paytm UPI',
    tagline: 'Pay directly with Paytm app',
    badgeBg: 'bg-sky-500',
    badgeText: 'Paytm',
    schemePrefix: 'paytmmp://pay',
  },
  {
    id: 'bhim',
    name: 'BHIM / Any UPI App',
    tagline: 'Open default system UPI app',
    badgeBg: 'bg-emerald-600',
    badgeText: 'UPI',
    schemePrefix: 'upi://pay',
  },
];

export const UploadAndConfigurator: React.FC = () => {
  const {
    pricingConfig,
    createJob,
    updateJobDetails,
    markJobPaidAndPrint,
    shopSettings,
    paperTrayStatus,
    printers,
    isAdminAuthenticated,
    uploadFlowMode,
    setCurrentView,
    setActivePortalTab,
  } = usePrint();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Strictly 4 sequential customer steps:
  // 1: Upload Document -> 2: Print Options -> 3: Select UPI App & Pay -> 4: Code Appears & Collect Prints at Desk
  const [currentStep, setCurrentStep] = useState<CustomerStep>(1);

  // Step 1: Uploaded Documents State (Supports Multiple Files at a Time)
  const [selectedFiles, setSelectedFiles] = useState<UploadedFileItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [stepError, setStepError] = useState<string>('');

  // Step 2: Print Options State
  const [colorMode, setColorMode] = useState<ColorMode>('bw');
  const [paperSize, setPaperSize] = useState<PaperSize>('a4');
  const [orientation, setOrientation] = useState<Orientation>('auto');
  const [sides, setSides] = useState<Sides>('simplex');
  const [copies, setCopies] = useState<number>(1);
  const [pageRange, setPageRange] = useState<string>('All');
  const [paperWeight, setPaperWeight] = useState<PaperWeight>('75gsm');

  // Step 3: Payment State (Customer Mobile QR Flow vs Shopkeeper Laptop Flow)
  const [customerPaymentMode, setCustomerPaymentMode] = useState<'upi' | 'cash'>('upi');
  const [selectedUpiApp, setSelectedUpiApp] = useState<UpiAppId | null>(null);
  const [upiAppOpened, setUpiAppOpened] = useState<boolean>(false);

  // Step 4: Completed Order & Order Number / Collection Code
  const [createdJob, setCreatedJob] = useState<PrintJob | null>(null);
  const [showPaymentVerifiedModal, setShowPaymentVerifiedModal] = useState<boolean>(false);

  const isShopLaptopFlow = isAdminAuthenticated && uploadFlowMode === 'shop_laptop';

  const processSingleFileToItem = (file: File): Promise<UploadedFileItem> => {
    return new Promise((resolve) => {
      const ext = file.name.split('.').pop()?.toLowerCase() || 'pdf';
      let fileType: 'pdf' | 'docx' | 'image' | 'text' = 'pdf';
      if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) fileType = 'image';
      else if (['doc', 'docx'].includes(ext)) fileType = 'docx';
      else if (['txt', 'md'].includes(ext)) fileType = 'text';

      const estimatedPages =
        fileType === 'image'
          ? 1
          : Math.max(1, Math.min(40, Math.round(file.size / 140000) || 4));

      const samplePages: DocumentPagePreview[] = Array.from(
        { length: Math.min(estimatedPages, 4) },
        (_, idx) => ({
          pageNumber: idx + 1,
          title:
            idx === 0
              ? file.name.replace(/\.[^/.]+$/, '').toUpperCase()
              : `Section ${idx + 1}: Document Content`,
          contentSnippet:
            idx === 0
              ? `Uploaded file "${file.name}" (${(file.size / 1024).toFixed(
                  1
                )} KB) queued for automatic printing.`
              : `Formatted content for page ${idx + 1} with crisp vector text and margins.`,
          hasChartsOrImages: fileType === 'image' || idx % 2 === 1,
          accentColor: '#2563EB',
        })
      );

      const uniqueId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${file.name}`;
      const reader = new FileReader();
      reader.onload = () => {
        resolve({
          id: uniqueId,
          fileName: file.name,
          fileSize: file.size,
          fileType,
          pageCount: estimatedPages,
          samplePages,
          fileDataUrl: typeof reader.result === 'string' ? reader.result : undefined,
        });
      };
      reader.onerror = () => {
        resolve({
          id: uniqueId,
          fileName: file.name,
          fileSize: file.size,
          fileType,
          pageCount: estimatedPages,
          samplePages,
        });
      };
      reader.readAsDataURL(file);
    });
  };

  const handleFilesProcess = async (filesList: FileList | File[]) => {
    const filesArray = Array.from(filesList);
    if (filesArray.length === 0) return;
    const processedItems = await Promise.all(filesArray.map((f) => processSingleFileToItem(f)));
    setSelectedFiles((prev) => [...prev, ...processedItems]);
    setCreatedJob(null);
    setStepError('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleRemoveFileItem = (id: string) => {
    setSelectedFiles((prev) => prev.filter((item) => item.id !== id));
    setCreatedJob(null);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleFilesProcess(e.dataTransfer.files);
    }
  };

  // Aggregated selectedFile representation for downstream steps & job creation
  const selectedFile = useMemo(() => {
    if (selectedFiles.length === 0) return null;
    if (selectedFiles.length === 1) return selectedFiles[0];
    const combinedName =
      selectedFiles.length <= 3
        ? selectedFiles.map((f) => f.fileName).join(', ')
        : `${selectedFiles[0].fileName}, ${selectedFiles[1].fileName} + ${
            selectedFiles.length - 2
          } more files`;
    const totalSize = selectedFiles.reduce((sum, f) => sum + f.fileSize, 0);
    const totalPageCount = selectedFiles.reduce((sum, f) => sum + f.pageCount, 0);
    const combinedSamples = selectedFiles.flatMap((f) => f.samplePages).slice(0, 6);
    return {
      fileName: combinedName,
      fileSize: totalSize,
      fileType: selectedFiles[0].fileType,
      pageCount: totalPageCount,
      samplePages: combinedSamples,
      fileDataUrl: selectedFiles[0].fileDataUrl,
    };
  }, [selectedFiles]);

  const totalPages = selectedFile?.pageCount || 1;
  const effectivePages = useMemo(
    () => parsePageRange(pageRange, totalPages).count || totalPages,
    [pageRange, totalPages]
  );

  const options = useMemo(
    () => ({
      colorMode,
      paperSize,
      orientation,
      sides,
      copies,
      pageRange,
      effectivePages,
      paperWeight,
    }),
    [colorMode, paperSize, orientation, sides, copies, pageRange, effectivePages, paperWeight]
  );

  const pricing = useMemo(
    () => calculateJobPricing(options, pricingConfig),
    [options, pricingConfig]
  );

  // Standard UPI URI payload
  const standardUpiUri = useMemo(() => {
    return buildReceiverPaymentQrPayload({
      mode: 'upi_id',
      accountHolderName: shopSettings.shopName || 'PrintXpress',
      upiId: shopSettings.upiId || 'printxpress@hdfcbank',
      amount: pricing.total,
      orderNote: selectedFile ? `PrintXpress ${selectedFile.fileName}` : 'PrintXpress Order',
    });
  }, [shopSettings.shopName, shopSettings.upiId, pricing.total, selectedFile]);

  const handleGoToStep2 = () => {
    if (!selectedFile) {
      setStepError('Please upload a document or select a sample document before clicking Next.');
      return;
    }
    setStepError('');
    setCurrentStep(2);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const ensureJobInLiveQueue = (): PrintJob | null => {
    if (!selectedFile) return null;
    if (createdJob) {
      updateJobDetails(createdJob.id, {
        options,
        pricing,
      });
      return {
        ...createdJob,
        options,
        pricing,
      };
    }

    const queuedJob = createJob({
      fileName: selectedFile.fileName,
      fileSize: selectedFile.fileSize,
      fileType: selectedFile.fileType,
      fileDataUrl: selectedFile.fileDataUrl,
      pageCount: selectedFile.pageCount,
      samplePages: selectedFile.samplePages,
      options,
      pricing,
      status: 'queued',
      payment: {
        method: 'counter',
        status: 'pending',
      },
      customer: {
        name: 'Walk-in Customer',
        phone: 'Awaiting Payment',
      },
    });
    setCreatedJob(queuedJob);
    return queuedJob;
  };

  // As soon as customer/shop completes Step 2 (all steps except final payment),
  // the document is added to the Live Queue as Pending Payment (not printed yet).
  const handleGoToStep3Payments = () => {
    if (!selectedFile) return;
    setStepError('');
    setSelectedUpiApp(null);
    setUpiAppOpened(false);
    ensureJobInLiveQueue();
    setCurrentStep(3);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectUpiApp = (appId: UpiAppId) => {
    setSelectedUpiApp(appId);
    setUpiAppOpened(true);

    if (typeof window !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
      const link = document.createElement('a');
      link.href = standardUpiUri;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  };

  // UPI transfers remain pending until shop staff confirm receipt.
  const handleSubmitUpiForConfirmation = () => {
    const job = ensureJobInLiveQueue();
    if (!job) return;
    const pendingPayment = {
      method: 'upi' as const,
      upiApp: selectedUpiApp || 'gpay',
      status: 'pending' as const,
    };
    updateJobDetails(job.id, { payment: pendingPayment });
    setCreatedJob({
      ...job,
      status: 'queued',
      payment: pendingPayment,
    });
    setCurrentStep(4);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Customer QR Flow: Pay Cash at the Counter -> Order Number -> Stays in Live Queue until Shopkeeper clicks "Mark as Paid"
  const handleCustomerPayCashAtCounter = () => {
    const job = ensureJobInLiveQueue();
    if (!job) return;
    updateJobDetails(job.id, {
      status: 'queued',
      payment: {
        method: 'counter',
        status: 'pay_at_counter',
      },
      customer: {
        name: 'Walk-in Customer',
        phone: 'Pay Cash at Counter',
      },
    });
    setCreatedJob({
      ...job,
      status: 'queued',
      payment: {
        method: 'counter',
        status: 'pay_at_counter',
      },
    });
    setCurrentStep(4);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Shopkeeper Laptop Flow ("Upload Document for Printing" — e.g. from WhatsApp):
  // Shop staff must manually confirm cash or UPI receipt before releasing a job.
  const handleShopkeeperCompleteAndPrint = (mode: 'cash' | 'upi') => {
    const job = ensureJobInLiveQueue();
    if (!job) return;
    const method = mode === 'cash' ? 'counter' : 'upi';
    markJobPaidAndPrint(job.id, method, mode === 'upi' ? 'gpay' : undefined);
    setCreatedJob({
      ...job,
      status: 'printing',
      payment: {
        method,
        upiApp: mode === 'upi' ? 'gpay' : undefined,
        status: 'paid',
        transactionId: job.payment.transactionId,
        paidAt: new Date().toISOString(),
      },
    });
    setShowPaymentVerifiedModal(true);
  };

  const activeUpiAppMeta = UPI_APPS.find((a) => a.id === selectedUpiApp);

  const activeShopPrinter =
    printers.find((p) => (p.isDefaultBw || p.isDefaultColor) && p.status !== 'offline') ||
    printers.find((p) => p.status !== 'offline') ||
    printers[0];

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-slate-50 py-8 px-4 sm:px-6 no-print flex flex-col justify-center">
      <div className="max-w-xl mx-auto w-full space-y-6">
        {/* Minimalist Shop Banner */}
        <div className="flex items-center justify-between bg-white px-4 py-3 rounded-2xl border border-slate-200 shadow-2xs">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center">
              <Printer className="w-4 h-4" />
            </div>
            <div>
              <span className="text-sm font-bold text-slate-900 font-display block leading-none">
                {shopSettings.shopName}
              </span>
              <span className="text-[11px] font-mono text-slate-400">
                {shopSettings.counterName || 'Instant QR Print Desk'}
              </span>
            </div>
          </div>

          {currentStep < 4 && (
            <span className="text-xs font-mono font-bold text-blue-700 bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200 tabular-nums">
              Step {currentStep} of 3
            </span>
          )}
        </div>

        {/* Automatic < 10% Low Paper Alert Notification */}
        {paperTrayStatus.isLowPaperAlert && (
          <div
            role="alert"
            className="p-4 rounded-2xl bg-red-50 border-2 border-red-300 text-red-900 flex items-start gap-3 shadow-2xs"
          >
            <div className="w-9 h-9 rounded-xl bg-red-600 text-white flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-mono font-bold uppercase">
                  Low Paper Alert (&lt; {paperTrayStatus.alertThresholdPercent}%)
                </span>
                <span className="text-xs font-mono font-bold text-red-800 tabular-nums">
                  {paperTrayStatus.remainingPapers} / {paperTrayStatus.totalPapersLoaded} sheets left ({paperTrayStatus.remainingPercent}%)
                </span>
              </div>
              <p className="text-xs text-red-800 mt-1">
                {paperTrayStatus.alertMessage}
              </p>
            </div>
          </div>
        )}

        {/* Validation Error */}
        {stepError && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700 flex items-center justify-between gap-2"
          >
            <span>{stepError}</span>
            <button
              onClick={() => setStepError('')}
              className="text-red-500 hover:text-red-800 underline ml-3 cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* =================================================================== */}
        {/* STEP 1: DOCUMENT UPLOADING (SUPPORTS MULTIPLE FILES AT A TIME)      */}
        {/* =================================================================== */}
        {currentStep === 1 && (
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h1 className="text-lg font-bold text-slate-900 font-display">
                  Upload Documents to Print
                </h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Select one or multiple PDF, Word, or Image files at a time
                </p>
              </div>
              {selectedFiles.length > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-200 text-xs font-mono font-bold text-blue-700 tabular-nums shrink-0">
                  {selectedFiles.length} {selectedFiles.length === 1 ? 'File' : 'Files'} •{' '}
                  {totalPages} {totalPages === 1 ? 'Page' : 'Pages'}
                </span>
              )}
            </div>

            {/* Hidden Multi-File Input */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.webp"
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  void handleFilesProcess(e.target.files);
                }
              }}
            />

            {/* Dropzone / Add Files Box */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-2xl text-center cursor-pointer transition-all ${
                selectedFiles.length > 0 ? 'p-5' : 'p-8 sm:p-10'
              } ${
                isDragging
                  ? 'border-blue-500 bg-blue-50/60'
                  : 'border-slate-300 hover:border-blue-400 hover:bg-slate-50/70'
              }`}
            >
              <div
                className={`${
                  selectedFiles.length > 0 ? 'w-10 h-10 mb-2' : 'w-12 h-12 mb-3'
                } rounded-2xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center mx-auto`}
              >
                {selectedFiles.length > 0 ? (
                  <Plus className="w-5 h-5" />
                ) : (
                  <Upload className="w-6 h-6" />
                )}
              </div>
              <p className="text-sm font-bold text-slate-900">
                {selectedFiles.length > 0
                  ? 'Tap or Drop to Add More Files'
                  : 'Tap to Select Documents or Photos (Multiple Allowed)'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Supports selecting multiple PDF, DOCX, PNG, JPG files at once
              </p>
            </div>

            {/* Uploaded Files List */}
            {selectedFiles.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">
                    Uploaded Files ({selectedFiles.length})
                  </span>
                  {selectedFiles.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFiles([]);
                        setCreatedJob(null);
                      }}
                      className="text-red-600 hover:underline font-semibold cursor-pointer"
                    >
                      Clear All
                    </button>
                  )}
                </div>

                <div className="space-y-2 max-h-64 overflow-y-auto pr-0.5">
                  {selectedFiles.map((fileItem, idx) => (
                    <div
                      key={fileItem.id}
                      className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 font-mono text-xs font-bold">
                          {fileItem.fileType === 'image' ? (
                            <ImageIcon className="w-4 h-4" />
                          ) : (
                            <FileText className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-mono font-bold text-slate-400">
                              #{idx + 1}
                            </span>
                            <h3 className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                              {fileItem.fileName}
                            </h3>
                          </div>
                          <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                            {fileItem.pageCount}{' '}
                            {fileItem.pageCount === 1 ? 'Page' : 'Pages'} •{' '}
                            {(fileItem.fileSize / 1024 / 1024).toFixed(2)} MB
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRemoveFileItem(fileItem.id)}
                        className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer shrink-0"
                        title="Remove file"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={handleGoToStep2}
                className="w-full py-3.5 px-6 bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>
                  {selectedFiles.length > 1
                    ? `Next (${selectedFiles.length} Files • ${totalPages} Pages)`
                    : 'Next'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* =================================================================== */}
        {/* STEP 2: SELECT PRINT OPTIONS                                        */}
        {/* =================================================================== */}
        {currentStep === 2 && (
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="min-w-0 pr-3">
                <h2 className="text-lg font-bold text-slate-900 font-display">
                  Select Print Options
                </h2>
                <p className="text-xs text-slate-500 truncate">
                  {selectedFiles.length > 1
                    ? `${selectedFiles.length} files (${selectedFile?.fileName}) • ${totalPages} total pages`
                    : `${selectedFile?.fileName} (${selectedFile?.pageCount} pages)`}
                </p>
              </div>
              <Sliders className="w-4 h-4 text-slate-400 shrink-0" />
            </div>

            <div className="space-y-4">
              {(() => {
                const enabledRates = pricingConfig.sheetRates.enabledRates || {};
                const isRateEnabled = (key: string) => enabledRates[key] !== false;
                const sizePrefix = paperSize === 'a3' ? 'a3' : 'a4';
                const sideSuffix = sides === 'duplex' ? 'double' : 'single';
                const bwEnabled = isRateEnabled(`${sizePrefix}_bw_${sideSuffix}`);
                const colorEnabled = isRateEnabled(`${sizePrefix}_color_${sideSuffix}`);
                const simplexEnabled =
                  isRateEnabled(`${sizePrefix}_${colorMode === 'color' ? 'color' : 'bw'}_single`);
                const duplexEnabled =
                  isRateEnabled(`${sizePrefix}_${colorMode === 'color' ? 'color' : 'bw'}_double`);
                const a4AnyEnabled =
                  isRateEnabled('a4_bw_single') ||
                  isRateEnabled('a4_bw_double') ||
                  isRateEnabled('a4_color_single') ||
                  isRateEnabled('a4_color_double');
                const a3AnyEnabled =
                  isRateEnabled('a3_bw_single') ||
                  isRateEnabled('a3_bw_double') ||
                  isRateEnabled('a3_color_single') ||
                  isRateEnabled('a3_color_double');

                return (
                  <>
                    {/* Color Mode */}
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
                        Color Mode ({paperSize.toUpperCase()} • {sides === 'duplex' ? 'Double-Sided' : 'Single-Sided'})
                      </label>
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          disabled={!bwEnabled}
                          onClick={() => bwEnabled && setColorMode('bw')}
                          className={`p-3.5 rounded-xl border text-left transition-all ${
                            !bwEnabled
                              ? 'border-slate-200 bg-slate-50 opacity-50 cursor-not-allowed'
                              : colorMode === 'bw'
                              ? 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-600/15 cursor-pointer'
                              : 'border-slate-200 hover:border-slate-300 cursor-pointer'
                          }`}
                        >
                          <span className="block text-xs font-bold text-slate-900">Black &amp; White</span>
                          <span className="text-xs font-mono font-semibold text-slate-600 tabular-nums">
                            {!bwEnabled
                              ? 'Unavailable'
                              : `${formatCurrency(
                                  paperSize === 'a3'
                                    ? sides === 'duplex'
                                      ? pricingConfig.sheetRates.a3_bw_double
                                      : pricingConfig.sheetRates.a3_bw_single
                                    : sides === 'duplex'
                                    ? pricingConfig.sheetRates.a4_bw_double
                                    : pricingConfig.sheetRates.a4_bw_single,
                                  pricingConfig.currencySymbol
                                )} / page`}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={!colorEnabled}
                          onClick={() => colorEnabled && setColorMode('color')}
                          className={`p-3.5 rounded-xl border text-left transition-all ${
                            !colorEnabled
                              ? 'border-slate-200 bg-slate-50 opacity-50 cursor-not-allowed'
                              : colorMode === 'color'
                              ? 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-600/15 cursor-pointer'
                              : 'border-slate-200 hover:border-slate-300 cursor-pointer'
                          }`}
                        >
                          <span className="block text-xs font-bold text-slate-900">Full Color</span>
                          <span className="text-xs font-mono font-semibold text-blue-700 tabular-nums">
                            {!colorEnabled
                              ? 'Unavailable'
                              : `${formatCurrency(
                                  paperSize === 'a3'
                                    ? sides === 'duplex'
                                      ? pricingConfig.sheetRates.a3_color_double
                                      : pricingConfig.sheetRates.a3_color_single
                                    : sides === 'duplex'
                                    ? pricingConfig.sheetRates.a4_color_double
                                    : pricingConfig.sheetRates.a4_color_single,
                                  pricingConfig.currencySymbol
                                )} / page`}
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Sides */}
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
                        Sides
                      </label>
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          disabled={!simplexEnabled}
                          onClick={() => simplexEnabled && setSides('simplex')}
                          className={`p-3 rounded-xl border text-left transition-all ${
                            !simplexEnabled
                              ? 'border-slate-200 bg-slate-50 opacity-50 cursor-not-allowed'
                              : sides === 'simplex'
                              ? 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-600/15 cursor-pointer'
                              : 'border-slate-200 hover:border-slate-300 cursor-pointer'
                          }`}
                        >
                          <span className="block text-xs font-bold text-slate-900">Single-Sided</span>
                          <span className="text-[11px] text-slate-500">
                            {simplexEnabled ? '1 page per sheet' : 'Disabled by shop'}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={!duplexEnabled}
                          onClick={() => duplexEnabled && setSides('duplex')}
                          className={`p-3 rounded-xl border text-left transition-all ${
                            !duplexEnabled
                              ? 'border-slate-200 bg-slate-50 opacity-50 cursor-not-allowed'
                              : sides === 'duplex'
                              ? 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-600/15 cursor-pointer'
                              : 'border-slate-200 hover:border-slate-300 cursor-pointer'
                          }`}
                        >
                          <span className="block text-xs font-bold text-slate-900">Double-Sided</span>
                          <span className="text-[11px] text-slate-500">
                            {duplexEnabled ? 'Front & back' : 'Disabled by shop'}
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Copies & Paper Size */}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
                          Copies
                        </label>
                        <div className="flex items-center border border-slate-300 rounded-xl overflow-hidden bg-white">
                          <button
                            type="button"
                            onClick={() => setCopies(Math.max(1, copies - 1))}
                            className="px-3.5 py-2 text-slate-600 hover:bg-slate-100 font-bold text-sm cursor-pointer"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={copies}
                            onChange={(e) => setCopies(Math.max(1, parseInt(e.target.value, 10) || 1))}
                            className="w-full text-center font-mono font-bold text-sm text-slate-900 focus:outline-hidden tabular-nums"
                          />
                          <button
                            type="button"
                            onClick={() => setCopies(copies + 1)}
                            className="px-3.5 py-2 text-slate-600 hover:bg-slate-100 font-bold text-sm cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
                          Paper Size
                        </label>
                        <select
                          value={paperSize}
                          onChange={(e) => setPaperSize(e.target.value as PaperSize)}
                          className="w-full px-3 py-2.5 text-xs font-semibold border border-slate-300 rounded-xl bg-white focus:outline-hidden focus:border-blue-600"
                        >
                          <option value="a4" disabled={!a4AnyEnabled}>
                            A4 Paper {!a4AnyEnabled ? '(Off)' : ''}
                          </option>
                          <option value="a3" disabled={!a3AnyEnabled}>
                            A3 Paper {!a3AnyEnabled ? '(Off)' : ''}
                          </option>
                          <option value="letter">Letter</option>
                          <option value="legal">Legal</option>
                        </select>
                      </div>
                    </div>

                    {/* Page Range, Orientation & Paper Quality */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
                          Page Range
                        </label>
                        <input
                          type="text"
                          value={pageRange}
                          onChange={(e) => setPageRange(e.target.value)}
                          placeholder="All or 1-5"
                          className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-xl focus:outline-hidden focus:border-blue-600"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
                          Orientation
                        </label>
                        <select
                          value={orientation}
                          onChange={(e) => setOrientation(e.target.value as Orientation)}
                          className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-xl bg-white focus:outline-hidden focus:border-blue-600"
                        >
                          <option value="auto">Auto</option>
                          <option value="portrait">Portrait</option>
                          <option value="landscape">Landscape</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
                          Paper Quality
                        </label>
                        <select
                          value={paperWeight}
                          onChange={(e) => setPaperWeight(e.target.value as PaperWeight)}
                          className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-xl bg-white focus:outline-hidden focus:border-blue-600"
                        >
                          <option value="75gsm" disabled={!isRateEnabled('75gsm')}>
                            75 GSM (+₹{pricingConfig.paperSurcharges['75gsm']}) {!isRateEnabled('75gsm') ? '(Off)' : ''}
                          </option>
                          <option value="100gsm" disabled={!isRateEnabled('100gsm')}>
                            100 GSM Bond (+₹{pricingConfig.paperSurcharges['100gsm']}) {!isRateEnabled('100gsm') ? '(Off)' : ''}
                          </option>
                          <option value="180gsm_glossy" disabled={!isRateEnabled('180gsm_glossy')}>
                            180 GSM Glossy (+₹{pricingConfig.paperSurcharges['180gsm_glossy']}) {!isRateEnabled('180gsm_glossy') ? '(Off)' : ''}
                          </option>
                        </select>
                      </div>
                    </div>
                  </>
                );
              })()}

              {/* Live Price Bar */}
              <div className="p-4 rounded-xl bg-slate-900 text-white flex items-center justify-between">
                <div>
                  <span className="text-xs text-slate-400 block">Total Amount</span>
                  <span className="text-xs font-mono text-slate-300 tabular-nums">
                    {effectivePages} pages × {copies} {copies === 1 ? 'copy' : 'copies'} •{' '}
                    {paperSize.toUpperCase()} {colorMode === 'color' ? 'Color' : 'B/W'} (
                    {formatCurrency(pricing.perPageRate, pricingConfig.currencySymbol)}/p)
                  </span>
                </div>
                <span className="text-2xl font-extrabold font-mono text-white tabular-nums">
                  {formatCurrency(pricing.total, pricingConfig.currencySymbol)}
                </span>
              </div>
            </div>

            <div className="pt-2 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setCurrentStep(1)}
                className="px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back</span>
              </button>

              <button
                type="button"
                onClick={handleGoToStep3Payments}
                className="flex-1 py-3.5 px-6 bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>Next</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* =================================================================== */}
        {/* STEP 3A: SHOPKEEPER LAPTOP FLOW ("Upload Document for Printing")    */}
        {/* Shows Shop Payment UPI QR Code directly to customer + Cash / Next   */}
        {/* =================================================================== */}
        {currentStep === 3 && isShopLaptopFlow && (
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 font-display">
                  Show Payment UPI QR Code to Customer
                </h2>
                <p className="text-xs text-slate-500">
                  Customer scans this QR code to pay, or pay cash — then document is sent to Live Queue &amp; Printer and saved to History
                </p>
              </div>
              <ShieldCheck className="w-5 h-5 text-emerald-600" />
            </div>

            {/* Direct Shop Payment UPI QR Code Card */}
            <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col items-center text-center space-y-4">
              <div className="space-y-0.5">
                <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-blue-600 block">
                  {shopSettings.shopName || 'PRINTXPRESS SHOP'}
                </span>
                <div className="text-3xl font-extrabold font-mono text-slate-900 tabular-nums">
                  {formatCurrency(pricing.total, pricingConfig.currencySymbol)}
                </div>
                <span className="text-xs font-mono text-slate-500 block">
                  UPI ID: {shopSettings.upiId}
                </span>
              </div>

              <div className="p-4 bg-white rounded-2xl border-2 border-slate-900 shadow-xs">
                {shopSettings.paymentQrDataUrl ? (
                  <img
                    src={shopSettings.paymentQrDataUrl}
                    alt="Shop Payment UPI QR Code"
                    className="w-56 h-56 object-contain mx-auto"
                  />
                ) : (
                  <QRCodeSVG value={standardUpiUri} size={200} showBrandBadge={true} />
                )}
              </div>

              <div className="text-xs text-slate-600 max-w-xs">
                <span className="font-semibold text-slate-900">{selectedFile?.fileName}</span> •{' '}
                {effectivePages * copies} {effectivePages * copies === 1 ? 'page' : 'pages'} (
                {colorMode === 'color' ? 'Color' : 'B&W'})
              </div>

              {activeShopPrinter && (
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800">
                  <Printer className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Target Printer: {activeShopPrinter.name}</span>
                </div>
              )}
            </div>

            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3">
              Confirm the UPI receipt in your bank or UPI app before using the UPI confirmation
              action. Payments are not verified automatically.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                onClick={() => handleShopkeeperCompleteAndPrint('cash')}
                className="py-3.5 px-5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm rounded-xl transition-all flex items-center justify-center gap-2 shadow-xs cursor-pointer"
              >
                <Banknote className="w-4 h-4" />
                <span>Mark Paid as Cash</span>
              </button>

              <button
                type="button"
                onClick={() => handleShopkeeperCompleteAndPrint('upi')}
                className="py-3.5 px-5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm rounded-xl transition-all flex items-center justify-center gap-2 shadow-xs cursor-pointer"
              >
                <span>Confirm UPI Received &amp; Print</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            <div className="pt-1 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setCurrentStep(2)}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to Print Options</span>
              </button>
            </div>
          </div>
        )}

        {/* =================================================================== */}
        {/* STEP 3B: CUSTOMER MOBILE QR FLOW                                    */}
        {/* UPI requires manual shop confirmation; cash remains available.     */}
        {/* =================================================================== */}
        {currentStep === 3 && !isShopLaptopFlow && (
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 font-display">
                  Select Payment Method
                </h2>
                <p className="text-xs text-slate-500">
                  Total Payable:{' '}
                  <strong className="font-mono text-slate-900 tabular-nums">
                    {formatCurrency(pricing.total, pricingConfig.currencySymbol)}
                  </strong>{' '}
                  to {shopSettings.shopName}
                </p>
              </div>
              <ShieldCheck className="w-5 h-5 text-emerald-600" />
            </div>

            {/* Two Payment Mode Tabs: Pay Using UPI vs Pay Cash at the Counter */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setCustomerPaymentMode('upi');
                  setUpiAppOpened(false);
                }}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  customerPaymentMode === 'upi'
                    ? 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-600/15'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-blue-600" />
                  <span className="text-xs font-bold text-slate-900">Pay Using UPI</span>
                </div>
                <span className="text-[11px] text-slate-500 block mt-0.5">
                  Shop confirmation required before printing
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setCustomerPaymentMode('cash');
                  setUpiAppOpened(false);
                }}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  customerPaymentMode === 'cash'
                    ? 'border-emerald-600 bg-emerald-50/70 ring-2 ring-emerald-600/15'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Banknote className="w-4 h-4 text-emerald-600" />
                  <span className="text-xs font-bold text-slate-900">Pay Cash at Counter</span>
                </div>
                <span className="text-[11px] text-slate-500 block mt-0.5">
                  Pay cash at desk to release print
                </span>
              </button>
            </div>

            {customerPaymentMode === 'upi' ? (
              !upiAppOpened ? (
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-slate-600">
                    Select your UPI app to pay{' '}
                    <span className="font-mono font-bold text-slate-900">
                      {formatCurrency(pricing.total, pricingConfig.currencySymbol)}
                    </span>
                    :
                  </div>
                  <div className="grid grid-cols-1 gap-2.5">
                    {UPI_APPS.map((app) => (
                      <button
                        key={app.id}
                        type="button"
                        onClick={() => handleSelectUpiApp(app.id)}
                        className="p-3.5 rounded-xl border border-slate-200 hover:border-blue-500 hover:bg-blue-50/40 transition-all flex items-center justify-between group cursor-pointer"
                      >
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-9 h-9 rounded-xl ${app.badgeBg} text-white font-bold text-xs flex items-center justify-center shrink-0`}
                          >
                            {app.badgeText}
                          </div>
                          <div className="text-left">
                            <span className="text-sm font-bold text-slate-900 group-hover:text-blue-700 block">
                              {app.name}
                            </span>
                            <span className="text-xs text-slate-500">{app.tagline}</span>
                          </div>
                        </div>
                        <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600" />
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="p-6 rounded-2xl bg-slate-900 text-white space-y-4 text-center">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-slate-800 border border-slate-700 text-xs font-semibold text-blue-300">
                    <span>Opened {activeUpiAppMeta?.name}</span>
                  </div>

                  <div className="space-y-1">
                    <div className="text-xs text-slate-400">Paying to {shopSettings.shopName}</div>
                    <div className="text-3xl font-extrabold font-mono text-white tabular-nums">
                      {formatCurrency(pricing.total, pricingConfig.currencySymbol)}
                    </div>
                    <div className="text-xs font-mono text-slate-400">{shopSettings.upiId}</div>
                  </div>

                  <p className="text-xs text-amber-200">
                    Online payment verification is temporarily unavailable. Printing will remain
                    pending until shop staff confirm the UPI transfer.
                  </p>

                  <button
                    type="button"
                    onClick={handleSubmitUpiForConfirmation}
                    className="w-full py-3.5 px-6 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-bold text-sm rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>Submit Order for Shop Confirmation</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setUpiAppOpened(false)}
                    className="text-xs text-slate-400 hover:text-white underline cursor-pointer"
                  >
                    Choose a different UPI app
                  </button>
                </div>
              )
            ) : (
              /* Pay Cash at the Counter Option */
              <div className="p-5 rounded-2xl bg-emerald-50/70 border border-emerald-200 space-y-4 text-center">
                <div className="space-y-1">
                  <div className="text-sm font-bold text-slate-900">
                    Pay Cash at the Counter
                  </div>
                  <div className="text-2xl font-extrabold font-mono text-emerald-700 tabular-nums">
                    {formatCurrency(pricing.total, pricingConfig.currencySymbol)}
                  </div>
                  <p className="text-xs text-slate-600 max-w-sm mx-auto">
                    Your document will be sent to the shop&apos;s Live Queue. Pay cash at the counter and the shopkeeper will click <strong>Mark as Paid</strong> to release your print.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleCustomerPayCashAtCounter}
                  className="w-full py-3.5 px-6 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Banknote className="w-4 h-4" />
                  <span>Confirm Cash at Counter &amp; Get Order Number</span>
                </button>
              </div>
            )}

            <div className="pt-1 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setCurrentStep(2)}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to Print Options</span>
              </button>
            </div>
          </div>
        )}

        {/* =================================================================== */}
        {/* STEP 4: ORDER NUMBER APPEARS & COLLECT AT THE DESK                  */}
        {/* =================================================================== */}
        {currentStep === 4 && createdJob && (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-xs text-center space-y-6">
            <div className="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-8 h-8" />
            </div>

            <div className="space-y-1">
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                {createdJob.payment.status === 'paid'
                  ? 'Payment Confirmed • Sent to Printer'
                  : createdJob.payment.method === 'upi'
                  ? 'UPI Payment Pending Shop Confirmation'
                  : 'Queued in Shop Live Queue • Pay Cash at Counter'}
              </span>
              <h2 className="text-2xl font-extrabold text-slate-900 font-display">
                {createdJob.payment.status === 'paid'
                  ? 'Your document is printing now!'
                  : createdJob.payment.method === 'upi'
                  ? 'Waiting for payment confirmation'
                  : 'Pay cash at the counter to print'}
              </h2>
              <p className="text-xs text-slate-500">
                {createdJob.payment.status === 'paid'
                  ? 'Show this Order Number at the desk to collect your printed pages'
                  : createdJob.payment.method === 'upi'
                  ? 'Show this Order Number and UPI receipt to shop staff. Printing starts after they confirm receipt.'
                  : 'Show this Order Number and pay cash at the counter so the shopkeeper marks it as paid'}
              </p>
            </div>

            {/* Order Number Card */}
            <div className="p-6 rounded-2xl bg-slate-900 text-white space-y-2">
              <span className="text-[11px] font-mono uppercase tracking-widest text-blue-400 block">
                ORDER NUMBER
              </span>
              <div className="text-4xl sm:text-5xl font-extrabold font-mono tracking-tight text-white tabular-nums">
                {createdJob.pickupCode || createdJob.id}
              </div>
              <div className="text-xs text-slate-400 pt-1">
                {createdJob.fileName} •{' '}
                {createdJob.options.effectivePages * createdJob.options.copies} pages •{' '}
                {formatCurrency(createdJob.pricing.total, pricingConfig.currencySymbol)}{' '}
                {createdJob.payment.status === 'paid'
                  ? 'Paid'
                  : createdJob.payment.method === 'upi'
                  ? 'UPI confirmation pending'
                  : 'Cash Payable at Counter'}
              </div>
              {createdJob.assignedPrinterName && (
                <div className="text-[11px] font-mono text-emerald-400 pt-1">
                  {createdJob.payment.status === 'paid'
                    ? `Sent to Shop Printer: ${createdJob.assignedPrinterName} (Moved to History)`
                    : createdJob.payment.method === 'upi'
                    ? `Assigned Printer: ${createdJob.assignedPrinterName} (Waiting for UPI confirmation)`
                    : `Assigned Printer: ${createdJob.assignedPrinterName} (Waiting for Cash Payment)`}
                </div>
              )}
            </div>

            {isAdminAuthenticated && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setActivePortalTab(
                      createdJob.payment.status === 'paid' ? 'history' : 'live_queue'
                    );
                    setCurrentView('kiosk_landing');
                  }}
                  className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer"
                >
                  {createdJob.payment.status === 'paid'
                    ? 'View in Shop History →'
                    : 'View in Shop Live Queue →'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* =================================================================== */}
        {/* CONFIRMED MANUAL PAYMENT MODAL                                       */}
        {/* =================================================================== */}
        {showPaymentVerifiedModal && createdJob && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs"
          >
            <div className="bg-white rounded-3xl border-2 border-emerald-300 shadow-2xl max-w-md w-full p-6 sm:p-8 text-center space-y-5 relative overflow-hidden">
              {/* Top Animated Verification Bar */}
              <div className="absolute inset-x-0 top-0 h-2 bg-gradient-to-r from-emerald-500 via-teal-400 to-emerald-600 animate-pulse" />

              {/* Persistent Success Animation Icon */}
              <div className="relative w-24 h-24 mx-auto flex items-center justify-center">
                <span className="absolute inset-0 rounded-full bg-emerald-400/30 animate-ping" />
                <span className="absolute inset-2 rounded-full bg-emerald-100 animate-pulse" />
                <div className="relative w-16 h-16 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow-lg shadow-emerald-600/30">
                  <CheckCircle2 className="w-10 h-10 stroke-[2.5]" />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-mono font-bold uppercase tracking-wider text-emerald-700">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Confirmed by Shop Staff</span>
                </div>
                <h2 className="text-2xl font-extrabold text-slate-950 font-display">
                  Payment Confirmed
                </h2>
                <p className="text-xs text-slate-600">
                  Shop staff confirmed receipt of {formatCurrency(createdJob.pricing.total, pricingConfig.currencySymbol)}. Your document is now printing.
                </p>
              </div>

              {/* Order Number & Verification Summary */}
              <div className="p-5 rounded-2xl bg-slate-950 text-white space-y-2.5">
                <span className="text-[10px] font-mono uppercase tracking-widest text-emerald-400 block">
                  CONFIRMED ORDER NUMBER
                </span>
                <div className="text-3xl sm:text-4xl font-extrabold font-mono tracking-tight text-white tabular-nums">
                  {createdJob.pickupCode || createdJob.id}
                </div>
                <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-xs font-mono text-slate-300">
                  <span>Amount Paid:</span>
                  <span className="font-bold text-emerald-400">
                    {formatCurrency(createdJob.pricing.total, pricingConfig.currencySymbol)}
                  </span>
                </div>
                {createdJob.payment.transactionId && (
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                    <span>Transaction ID:</span>
                    <span className="text-slate-200">{createdJob.payment.transactionId}</span>
                  </div>
                )}
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                  <span>Printer Status:</span>
                  <span className="text-emerald-400 font-bold">
                    Sent to {createdJob.assignedPrinterName || activeShopPrinter?.name || 'Shop Printer'}
                  </span>
                </div>
              </div>

              {/* Persistent Action Buttons */}
              <div className="flex flex-col sm:flex-row items-center gap-2.5 pt-1">
                {isShopLaptopFlow ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setShowPaymentVerifiedModal(false);
                        setActivePortalTab('live_queue');
                        setCurrentView('kiosk_landing');
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="w-full py-3.5 px-5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                      <span>Done • Open Live Queue &amp; History</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowPaymentVerifiedModal(false)}
                    className="w-full py-3.5 px-5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>View Order Number &amp; Print Status</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
