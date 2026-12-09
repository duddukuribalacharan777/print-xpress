import React, { useState } from 'react';
import { usePrint } from '../context/PrintContext';
import { JobStatus, PaperWeight } from '../types/print';
import { formatCurrency } from '../utils/pricing';
import { QRCodeSVG, buildReceiverPaymentQrPayload } from '../utils/qrCode';
import {
  Printer,
  QrCode,
  Search,
  CheckCircle2,
  Clock,
  Sliders,
  Trash2,
  Eye,
  RotateCcw,
  IndianRupee,
  Play,
  FileText,
  Sparkles,
  Building2,
  Check,
  Filter,
} from 'lucide-react';

export const AdminStation: React.FC = () => {
  const {
    jobs,
    updateJobStatus,
    markPayment,
    cancelJob,
    pricingConfig,
    updatePricing,
    resetToSampleData,
    shopSettings,
    updateShopSettings,
    openDirectPreview,
    setCurrentView,
    setScannerModalOpen,
  } = usePrint();

  const [activeTab, setActiveTab] = useState<'requests' | 'bank_settings' | 'rates'>('requests');
  const [statusFilter, setStatusFilter] = useState<JobStatus | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [savedBanner, setSavedBanner] = useState(false);

  const filteredJobs = jobs.filter((job) => {
    if (job.status === 'cancelled') return false;
    const matchesStatus = statusFilter === 'all' || job.status === statusFilter;
    const q = searchQuery.toLowerCase().trim();
    const matchesSearch =
      !q ||
      job.id.toLowerCase().includes(q) ||
      job.fileName.toLowerCase().includes(q) ||
      job.customer.name.toLowerCase().includes(q) ||
      job.customer.phone.toLowerCase().includes(q);
    return matchesStatus && matchesSearch;
  });

  // Metrics
  const totalRevenue = jobs
    .filter((j) => j.payment.status === 'paid')
    .reduce((acc, j) => acc + j.pricing.total, 0);
  const pendingCollectionRevenue = jobs
    .filter((j) => j.payment.status === 'pay_at_counter')
    .reduce((acc, j) => acc + j.pricing.total, 0);
  const activeQueueCount = jobs.filter(
    (j) => j.status === 'queued' || j.status === 'printing'
  ).length;
  const readyForPickupCount = jobs.filter((j) => j.status === 'ready').length;

  const handleOpenPreview = (jobId: string) => {
    openDirectPreview(jobId);
  };

  const handlePaperSurchargeChange = (weight: PaperWeight, value: number) => {
    updatePricing({
      ...pricingConfig,
      paperSurcharges: {
        ...pricingConfig.paperSurcharges,
        [weight]: Math.max(0, value),
      },
    });
  };

  const handleBankSettingChange = (field: keyof typeof shopSettings, value: string) => {
    updateShopSettings({
      ...shopSettings,
      [field]: value,
    });
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 2000);
  };

  const sampleBankQrPayload = buildReceiverPaymentQrPayload({
    mode: 'bank_ifsc',
    accountHolderName: shopSettings.bankAccountName || 'PrintXpress Digital Services',
    bankName: shopSettings.bankName || 'HDFC Bank',
    accountNumber: shopSettings.bankAccountNumber || '50200084918274',
    ifscCode: shopSettings.bankIfsc || 'HDFC0001245',
    upiId: shopSettings.upiId || 'printxpress@hdfcbank',
    amount: 50,
    orderNote: 'PrintXpress Verification',
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 no-print">
      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-8 pb-6 border-b border-slate-200">
        <div>
          <span className="text-xs font-mono uppercase tracking-wider text-blue-600 font-semibold block mb-1">
            PrintXpress Admin Console
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 font-display tracking-tight">
            Admin Dashboard & Request Manager
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Manage customer print requests, confirm payments, and configure receiver bank details.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => setScannerModalOpen(true)}
            className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-xs transition-all flex items-center gap-2 cursor-pointer"
          >
            <QrCode className="w-4 h-4" />
            <span>Lookup Pickup Code</span>
          </button>

          <button
            onClick={() => setCurrentView('upload_config')}
            className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs rounded-xl transition-colors flex items-center gap-2 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>New Print Order</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <div className="bg-white p-5 rounded-xl border border-slate-200">
          <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider block">
            Total Requests
          </span>
          <div className="text-2xl font-bold text-slate-900 font-mono mt-2 tabular-nums">
            {jobs.length}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {activeQueueCount} active in queue • {readyForPickupCount} ready at desk
          </p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200">
          <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider block">
            Verified Revenue (₹)
          </span>
          <div className="text-2xl font-bold text-emerald-700 font-mono mt-2 tabular-nums">
            {formatCurrency(totalRevenue, pricingConfig.currencySymbol)}
          </div>
          <p className="text-xs text-slate-500 mt-1">Paid via Bank QR and UPI</p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200">
          <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider block">
            Pay at Desk Pending
          </span>
          <div className="text-2xl font-bold text-amber-600 font-mono mt-2 tabular-nums">
            {formatCurrency(pendingCollectionRevenue, pricingConfig.currencySymbol)}
          </div>
          <p className="text-xs text-slate-500 mt-1">Collect cash/QR on pickup</p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200">
          <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider block">
            Receiver Bank Status
          </span>
          <div className="text-sm font-bold text-slate-900 font-mono mt-2 truncate">
            {shopSettings.bankName || 'HDFC Bank'} ({shopSettings.bankIfsc || 'HDFC0001245'})
          </div>
          <p className="text-xs text-emerald-700 font-medium mt-1">
            Bank QR and UPI configured
          </p>
        </div>
      </div>

      {/* Main Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 mb-6 border-b border-slate-200 pb-3">
        <button
          onClick={() => setActiveTab('requests')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
            activeTab === 'requests'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          <FileText className="w-4 h-4" />
          <span>All Print Requests ({jobs.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('bank_settings')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
            activeTab === 'bank_settings'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          <Building2 className="w-4 h-4" />
          <span>Receiver Bank Settings</span>
        </button>

        <button
          onClick={() => setActiveTab('rates')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
            activeTab === 'rates'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          <Sliders className="w-4 h-4" />
          <span>Print Rate Card</span>
        </button>
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: ALL PRINT & PAYMENT REQUESTS                                   */}
      {/* ===================================================================== */}
      {activeTab === 'requests' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          {/* Filter & Search Bar */}
          <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50/60">
            <div className="flex flex-wrap items-center gap-1.5">
              <Filter className="w-4 h-4 text-slate-400 mr-1" />
              {(['all', 'queued', 'printing', 'ready', 'completed'] as const).map((st) => (
                <button
                  key={st}
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors cursor-pointer ${
                    statusFilter === st
                      ? 'bg-blue-600 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search code, customer, file..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-hidden focus:border-blue-600"
              />
            </div>
          </div>

          {/* Requests Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500 bg-slate-50">
                  <th className="py-3.5 px-4">Code & Time</th>
                  <th className="py-3.5 px-4">Customer & Document</th>
                  <th className="py-3.5 px-4">Print Specs</th>
                  <th className="py-3.5 px-4">Payment & Bank</th>
                  <th className="py-3.5 px-4">Order Status</th>
                  <th className="py-3.5 px-4 text-right">Manage Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {filteredJobs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-500">
                      No print requests match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredJobs.map((job) => (
                    <tr key={job.id} className="hover:bg-slate-50/80 transition-colors">
                      {/* Pickup Code */}
                      <td className="py-4 px-4 align-top whitespace-nowrap">
                        <span className="font-mono font-bold text-sm text-blue-700 bg-blue-50 px-2.5 py-1 rounded-md border border-blue-200 tabular-nums">
                          {job.id}
                        </span>
                        <div className="text-[11px] text-slate-400 font-mono mt-1.5 tabular-nums">
                          {new Date(job.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </td>

                      {/* Customer & File */}
                      <td className="py-4 px-4 align-top max-w-xs">
                        <div className="font-bold text-slate-900 truncate" title={job.fileName}>
                          {job.fileName}
                        </div>
                        <div className="text-slate-600 mt-0.5 font-medium">
                          {job.customer.name} •{' '}
                          <span className="font-mono">{job.customer.phone}</span>
                        </div>
                        {job.notes && (
                          <div className="mt-1 text-[11px] text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 inline-block">
                            Note: {job.notes}
                          </div>
                        )}
                      </td>

                      {/* Print Specs */}
                      <td className="py-4 px-4 align-top whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              job.options.colorMode === 'color'
                                ? 'bg-blue-100 text-blue-800'
                                : 'bg-slate-200 text-slate-800'
                            }`}
                          >
                            {job.options.colorMode === 'color' ? 'Color' : 'B&W'}
                          </span>
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-100 text-slate-700">
                            {job.options.paperSize.toUpperCase()}
                          </span>
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-100 text-slate-700">
                            {job.options.sides === 'duplex' ? 'Duplex' : 'Single'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                          {job.options.effectivePages} pgs × {job.options.copies} copies •{' '}
                          {job.options.paperWeight}
                        </div>
                      </td>

                      {/* Payment Status & Amount */}
                      <td className="py-4 px-4 align-top whitespace-nowrap">
                        <div className="font-mono font-bold text-sm text-slate-900 tabular-nums">
                          {formatCurrency(job.pricing.total, pricingConfig.currencySymbol)}
                        </div>

                        <div className="mt-1 flex items-center gap-1.5">
                          {job.payment.status === 'paid' ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                              <CheckCircle2 className="w-3 h-3" />
                              PAID ({job.payment.method.toUpperCase()})
                            </span>
                          ) : (
                            <button
                              onClick={() => markPayment(job.id, 'paid')}
                              className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 px-2 py-0.5 rounded border border-amber-300 cursor-pointer"
                              title="Click to verify & mark payment received"
                            >
                              <Clock className="w-3 h-3" />
                              Verify / Collect Cash
                            </button>
                          )}
                        </div>

                        {job.payment.transactionId && (
                          <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                            Ref: {job.payment.transactionId}
                          </div>
                        )}
                      </td>

                      {/* Job Status Selector */}
                      <td className="py-4 px-4 align-top whitespace-nowrap">
                        <select
                          value={job.status}
                          onChange={(e) => updateJobStatus(job.id, e.target.value as JobStatus)}
                          className={`text-xs font-bold rounded-lg px-2.5 py-1.5 border focus:outline-hidden cursor-pointer ${
                            job.status === 'ready'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                              : job.status === 'printing'
                              ? 'bg-blue-50 text-blue-800 border-blue-300'
                              : job.status === 'queued'
                              ? 'bg-amber-50 text-amber-800 border-amber-300'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          <option value="queued">Queued</option>
                          <option value="printing">Printing</option>
                          <option value="ready">Ready for Pickup</option>
                          <option value="completed">Completed</option>
                        </select>
                      </td>

                      {/* Quick Actions */}
                      <td className="py-4 px-4 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {job.status === 'queued' && (
                            <button
                              onClick={() => updateJobStatus(job.id, 'printing')}
                              className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                              title="Start Printing"
                            >
                              <Play className="w-3 h-3" />
                              <span>Print</span>
                            </button>
                          )}

                          {job.status === 'printing' && (
                            <button
                              onClick={() => updateJobStatus(job.id, 'ready')}
                              className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                              title="Mark Ready for Pickup"
                            >
                              <Check className="w-3 h-3" />
                              <span>Mark Ready</span>
                            </button>
                          )}

                          <button
                            onClick={() => handleOpenPreview(job.id)}
                            className="p-1.5 text-slate-600 hover:text-blue-600 hover:bg-blue-50 rounded-lg border border-slate-200 transition-colors cursor-pointer"
                            title="Open Document Preview & Print"
                          >
                            <Eye className="w-4 h-4" />
                          </button>

                          <button
                            onClick={() => cancelJob(job.id)}
                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg border border-transparent hover:border-red-200 transition-colors cursor-pointer"
                            title="Delete Request"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: RECEIVER BANK DETAILS                                          */}
      {/* ===================================================================== */}
      {activeTab === 'bank_settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 font-display">
                  Receiver Bank Details
                </h2>
                <p className="text-xs text-slate-500">
                  These credentials power the real-time payment QR code in Step 4 of customer checkout
                </p>
              </div>
              {savedBanner && (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
                  <Check className="w-3.5 h-3.5" />
                  Synced Live
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold uppercase text-slate-600 mb-1.5">
                  Account Holder / Beneficiary Name
                </label>
                <input
                  type="text"
                  value={shopSettings.bankAccountName || ''}
                  onChange={(e) => handleBankSettingChange('bankAccountName', e.target.value)}
                  placeholder="PrintXpress Digital Services"
                  className="w-full px-3.5 py-2.5 text-xs border border-slate-300 rounded-xl focus:outline-hidden focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-slate-600 mb-1.5">
                  Bank Name
                </label>
                <input
                  type="text"
                  value={shopSettings.bankName || ''}
                  onChange={(e) => handleBankSettingChange('bankName', e.target.value)}
                  placeholder="HDFC Bank"
                  className="w-full px-3.5 py-2.5 text-xs border border-slate-300 rounded-xl focus:outline-hidden focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-slate-600 mb-1.5">
                  Bank Account Number
                </label>
                <input
                  type="text"
                  value={shopSettings.bankAccountNumber || ''}
                  onChange={(e) => handleBankSettingChange('bankAccountNumber', e.target.value)}
                  placeholder="50200084918274"
                  className="w-full px-3.5 py-2.5 text-xs font-mono border border-slate-300 rounded-xl focus:outline-hidden focus:border-blue-600 tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-slate-600 mb-1.5">
                  Bank IFSC Code
                </label>
                <input
                  type="text"
                  value={shopSettings.bankIfsc || ''}
                  onChange={(e) =>
                    handleBankSettingChange('bankIfsc', e.target.value.toUpperCase())
                  }
                  placeholder="HDFC0001245"
                  className="w-full px-3.5 py-2.5 text-xs font-mono uppercase border border-slate-300 rounded-xl focus:outline-hidden focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-slate-600 mb-1.5">
                  Merchant UPI ID (VPA)
                </label>
                <input
                  type="text"
                  value={shopSettings.upiId || ''}
                  onChange={(e) => handleBankSettingChange('upiId', e.target.value)}
                  placeholder="printxpress@hdfcbank"
                  className="w-full px-3.5 py-2.5 text-xs font-mono border border-slate-300 rounded-xl focus:outline-hidden focus:border-blue-600"
                />
              </div>

            </div>
          </div>

          {/* Live Preview of Receiver Bank QR */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-6 flex flex-col items-center justify-center text-center space-y-4">
            <span className="text-[11px] font-bold uppercase tracking-wider text-blue-700 bg-blue-50 px-3 py-1 rounded-lg border border-blue-200">
              Live Receiver Bank QR Preview (₹50 Sample)
            </span>

            <QRCodeSVG value={sampleBankQrPayload} size={184} showBrandBadge={true} />

            <div className="space-y-1">
              <div className="text-sm font-bold text-slate-900">
                {shopSettings.bankAccountName || 'PrintXpress Digital Services'}
              </div>
              <div className="text-xs font-mono text-slate-500">
                {shopSettings.bankName} • A/c: {shopSettings.bankAccountNumber} • IFSC:{' '}
                {shopSettings.bankIfsc}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: RATE CARD SETTINGS                                             */}
      {/* ===================================================================== */}
      {activeTab === 'rates' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 max-w-2xl space-y-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 font-display flex items-center gap-2">
                <IndianRupee className="w-4 h-4 text-blue-600" />
                <span>PrintXpress Rate Card Configuration</span>
              </h2>
              <p className="text-xs text-slate-500">
                Updates apply immediately to Step 2 and Step 3 of the upload wizard
              </p>
            </div>
            <button
              onClick={resetToSampleData}
              className="text-xs text-slate-500 hover:text-slate-900 flex items-center gap-1 font-medium cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Defaults</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                B&W Base Rate ({pricingConfig.currencySymbol} / page)
              </label>
              <input
                type="number"
                step="0.5"
                min="0.5"
                value={pricingConfig.baseBwRate}
                onChange={(e) =>
                  updatePricing({
                    ...pricingConfig,
                    baseBwRate: Math.max(0.5, parseFloat(e.target.value) || 0),
                  })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl focus:outline-hidden focus:border-blue-600 tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Color Base Rate ({pricingConfig.currencySymbol} / page)
              </label>
              <input
                type="number"
                step="1"
                min="1"
                value={pricingConfig.baseColorRate}
                onChange={(e) =>
                  updatePricing({
                    ...pricingConfig,
                    baseColorRate: Math.max(1, parseFloat(e.target.value) || 0),
                  })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl focus:outline-hidden focus:border-blue-600 tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Duplex (Double-Sided) Discount (%)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                max="50"
                value={pricingConfig.duplexDiscountPercent}
                onChange={(e) =>
                  updatePricing({
                    ...pricingConfig,
                    duplexDiscountPercent: Math.min(
                      50,
                      Math.max(0, parseInt(e.target.value, 10) || 0)
                    ),
                  })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl focus:outline-hidden focus:border-blue-600 tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                100 GSM Bond Surcharge ({pricingConfig.currencySymbol} / sheet)
              </label>
              <input
                type="number"
                step="0.5"
                min="0"
                value={pricingConfig.paperSurcharges['100gsm']}
                onChange={(e) =>
                  handlePaperSurchargeChange('100gsm', parseFloat(e.target.value) || 0)
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl focus:outline-hidden focus:border-blue-600 tabular-nums"
              />
            </div>
          </div>

          <div className="pt-2">
            <button
              onClick={() => setCurrentView('set_prices')}
              className="px-4 py-2.5 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-xs rounded-xl border border-blue-200 transition-colors flex items-center gap-2 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              <span>Open Detailed A4 / A3 Sheet Rate Editor</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
