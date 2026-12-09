import React, { useState, useEffect } from 'react';
import { usePrint } from '../context/PrintContext';
import { PrinterConnectionType } from '../types/print';
import { formatCurrency } from '../utils/pricing';
import { QRCodeSVG, QrEngineType } from '../utils/qrCode';
import { buildCounterQrUrl, getCleanDisplayUrl } from '../utils/appUrl';
import { DesktopAppDashboard } from './DesktopAppDashboard';
import { AgentPairing } from './AgentPairing';
import { CounterAlertsCard } from './CounterAlertsCard';
import { RecentActivityCard } from './RecentActivityCard';
import {
  Printer,
  Lock,
  Mail,
  ArrowRight,
  RefreshCw,
  Trash2,
  CheckCircle2,
  Check,
  Search,
  Sliders,
  ExternalLink,
  IndianRupee,
  Cpu,
  QrCode,
  ListOrdered,
  History,
  Wifi,
  Usb,
  Smartphone,
  Store,
  Sparkles,
  ShieldCheck,
  Loader2,
  Copy,
  Plus,
  X,
  Upload,
  Banknote,
  Zap,
  Image as ImageIcon,
  FileUp,
  AlertCircle,
} from 'lucide-react';

type ShopPlanId = '7-Day Free Trial' | 'Monthly Plan' | 'Yearly Plan';

const SHARED_PLAN_FEATURES: string[] = [
  'Permanent Outside Shop QR Code for Customer Uploads',
  'Auto-Connect All Shop System Printers (USB, Wi-Fi & LAN)',
  'Direct Customer UPI App Payments (0% Commission)',
  'Live Print Queue, History & Desk Collection Code System',
];

const SHARED_PLAN_DESCRIPTION =
  'Full access to all PrintXpress shop features — unlimited customer QR uploads, automatic printer spooling, and direct UPI settlement.';

const WEBSITE_PRICING_PLANS: {
  id: ShopPlanId;
  planType: 'free_trial' | 'monthly' | 'yearly';
  badge: string;
  price: string;
  amount: number;
  period: string;
  validityLabel: string;
  effectiveNote: string;
  description: string;
  features: string[];
  highlighted?: boolean;
}[] = [
  {
    id: '7-Day Free Trial',
    planType: 'free_trial',
    badge: '7-DAY FREE TRIAL',
    price: '₹0',
    amount: 0,
    period: 'for 7 days',
    validityLabel: '7 Days (168 Hours)',
    effectiveNote: 'One-time 7-day free trial validity',
    description: SHARED_PLAN_DESCRIPTION,
    features: SHARED_PLAN_FEATURES,
  },
  {
    id: 'Monthly Plan',
    planType: 'monthly',
    badge: 'MONTHLY PLAN',
    price: '₹149',
    amount: 149,
    period: '/ month',
    validityLabel: '1 Calendar Month',
    effectiveNote: 'Full platform access for 1 calendar month',
    description: SHARED_PLAN_DESCRIPTION,
    features: SHARED_PLAN_FEATURES,
    highlighted: true,
  },
  {
    id: 'Yearly Plan',
    planType: 'yearly',
    badge: 'YEARLY PLAN',
    price: '₹1,999',
    amount: 1999,
    period: '/ year',
    validityLabel: '1 Calendar Year',
    effectiveNote: 'Full platform access for 1 calendar year',
    description: SHARED_PLAN_DESCRIPTION,
    features: SHARED_PLAN_FEATURES,
  },
];
export const KioskLanding: React.FC = () => {
  const {
    isAdminAuthenticated,
    adminEmail,
    loginAdmin,
    logoutAdmin,
    registerNewShop,
    activePortalTab,
    setActivePortalTab,
    setCurrentView,
    setUploadFlowMode,
    jobs,
    markJobPaidAndPrint,
    cancelJob,
    pricingConfig,
    updatePricing,
    shopSettings,
    updateShopSettings,
    printers,
    addCustomPrinter,
    removePrinter,
    togglePrinterStatus,
    setDefaultPrinter,
    sendJobToPrinter,
    shopSubscription,
    subscriptionHistory,
    checkTrialEligibility,
    triggerBackendTestClock,
    paperTrayStatus,
    agentDevices,
    releaseOrRetryAgentJob,
    refreshAgentPrinters,
    triggerAgentTestPrint,
    updateAgentDevicePrinters,
  } = usePrint();

  // Public Main Page Auth Mode: 'login' | 'register'
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');

  // 6-Step New Shop Onboarding Wizard State (1: Shop, 2: Prices, 3: Plan, 4: QR, 5: Printer, 6: Done)
  const [onboardingStep, setOnboardingStep] = useState<1 | 2 | 3 | 4 | 5 | 6>(1);

  // Login Form State (Empty by default — zero pre-existing shop logins)
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Register New Shop State (6-Step Onboarding)
  const [regShopName, setRegShopName] = useState('');
  const [regLocation, setRegLocation] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regError, setRegError] = useState('');
  const [isRegistering, setIsRegistering] = useState(false);
  const [regUpiId, setRegUpiId] = useState('');
  const [regBwSingle, setRegBwSingle] = useState<number>(2);
  const [regBwDouble, setRegBwDouble] = useState<number>(1.5);
  const [regColorSingle, setRegColorSingle] = useState<number>(10);
  const [regColorDouble, setRegColorDouble] = useState<number>(8);
  const [regPlan, setRegPlan] = useState<ShopPlanId>('Monthly Plan');
  const [regEmailTrialEligible, setRegEmailTrialEligible] = useState<boolean>(true);
  const [showPlanPayment, setShowPlanPayment] = useState<boolean>(false);

  // Expired Subscription Renewal State (for Logged-in Expired Users)
  const [renewalPlan, setRenewalPlan] = useState<'monthly' | 'yearly'>('monthly');

  // Check backend trial eligibility whenever onboarding email changes
  useEffect(() => {
    if (!regEmail.trim() || !regEmail.includes('@')) {
      setRegEmailTrialEligible(true);
      return;
    }
    let active = true;
    void checkTrialEligibility(regEmail).then((res) => {
      if (!active) return;
      setRegEmailTrialEligible(res.trialEligible);
      if (!res.trialEligible && regPlan === '7-Day Free Trial') {
        setRegPlan('Monthly Plan');
      }
    });
    return () => {
      active = false;
    };
  }, [regEmail, checkTrialEligibility, regPlan]);

  // Shop Portal Filter/UI State
  const [searchQuery, setSearchQuery] = useState('');
  const [qrEngine, setQrEngine] = useState<QrEngineType>('qrcode.react');
  const [savedNotice, setSavedNotice] = useState(false);
  const [saveBtnState, setSaveBtnState] = useState<'idle' | 'saving' | 'saved'>('idle');

  // Add Printer Form & Agent Printer Management State
  const [showAddPrinterForm, setShowAddPrinterForm] = useState(false);
  const [newPrinterName, setNewPrinterName] = useState('');
  const [newPrinterConnection, setNewPrinterConnection] =
    useState<PrinterConnectionType>('USB (System Spooler)');
  const [newPrinterColor, setNewPrinterColor] = useState(false);
  const [newPrinterDuplex, setNewPrinterDuplex] = useState(true);
  const [newPrinterSupportsA3, setNewPrinterSupportsA3] = useState(false);
  const [isRefreshingPrinters, setIsRefreshingPrinters] = useState(false);
  const [testingPrinterId, setTestingPrinterId] = useState<string | null>(null);
  const [printerActionFeedback, setPrinterActionFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const isPhysicalPrinterEntry = (p: {
    name: string;
    driverName?: string;
    portName?: string;
    model?: string;
  }): boolean => {
    const n = (p.name || '').toLowerCase();
    const d = (p.driverName || p.model || '').toLowerCase();
    const port = (p.portName || '').toLowerCase();
    const virtualTokens = [
      'microsoft print to pdf',
      'print to pdf',
      'microsoft xps',
      'xps document writer',
      'onenote',
      'send to onenote',
      'fax',
      'adobe pdf',
      'foxit',
      'cutepdf',
      'pdfcreator',
      'primopdf',
      'dopdf',
      'bullzip',
      'anydesk printer',
      'teamviewer',
      'snagit',
      'fineprint',
    ];
    if (virtualTokens.some((tok) => n.includes(tok) || d.includes(tok))) {
      return false;
    }
    const virtualPorts = ['portprompt:', 'file:', 'xpsport:', 'shrfax:', 'nul:'];
    if (virtualPorts.some((vp) => port.startsWith(vp))) {
      return false;
    }
    return true;
  };

  const physicalPrinters = printers.filter(isPhysicalPrinterEntry);

  const handleRefreshPrinters = async () => {
    setIsRefreshingPrinters(true);
    setPrinterActionFeedback(null);
    const res = await refreshAgentPrinters();
    setIsRefreshingPrinters(false);
    setPrinterActionFeedback({
      type: res.ok ? 'success' : 'error',
      message: res.message,
    });
  };

  const handleSelectPrinterRoleFromTab = async (
    printerId: string,
    printerName: string,
    role: 'bw' | 'color'
  ) => {
    setDefaultPrinter(printerId, role);
    const matchedPrinter = printers.find((p) => p.id === printerId);
    if (agentDevices.length > 0) {
      const targetDevice =
        (matchedPrinter?.agentDeviceId
          ? agentDevices.find((d) => d.deviceId === matchedPrinter.agentDeviceId)
          : undefined) || agentDevices[0];
      await updateAgentDevicePrinters({
        deviceId: targetDevice.deviceId,
        ...(role === 'bw'
          ? { mainPrinter: printerName, defaultPrinter: printerName }
          : { colorPrinter: printerName }),
      });
    }
    setPrinterActionFeedback({
      type: 'success',
      message: `${
        role === 'bw' ? 'Main Printer (B&W)' : 'Colour Printer'
      } set to "${printerName}".`,
    });
  };

  const handlePrinterCardTestPrint = async (printer: {
    id: string;
    name: string;
    isDefaultColor?: boolean;
    supportsColor?: boolean;
    agentDeviceId?: string;
  }) => {
    setTestingPrinterId(printer.id);
    setPrinterActionFeedback(null);
    const mode: 'bw' | 'color' =
      printer.isDefaultColor || printer.supportsColor ? 'color' : 'bw';
    const res = await triggerAgentTestPrint(printer.name, mode, printer.agentDeviceId);
    setTestingPrinterId(null);
    setPrinterActionFeedback({
      type: res.ok ? 'success' : 'error',
      message: res.ok
        ? res.message
        : res.error || res.message || `Failed to submit Test Print to "${printer.name}".`,
    });
  };

  const handleAddPrinterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPrinterName.trim();
    if (!trimmed) return;
    if (!isPhysicalPrinterEntry({ name: trimmed })) {
      setPrinterActionFeedback({
        type: 'error',
        message: `"${trimmed}" is a virtual/software printer. Please add only physical USB, Wi-Fi, Ethernet/LAN, or Shared Network printers.`,
      });
      return;
    }
    addCustomPrinter({
      name: trimmed,
      model: trimmed,
      driverName: trimmed,
      connectionType: newPrinterConnection,
      supportsColor: newPrinterColor,
      supportsDuplex: newPrinterDuplex,
      paperSizes: newPrinterSupportsA3 ? ['a4', 'a3', 'letter'] : ['a4', 'letter'],
    });
    setNewPrinterName('');
    setShowAddPrinterForm(false);
    setPrinterActionFeedback({
      type: 'success',
      message: `Added physical printer "${trimmed}" (${newPrinterConnection}).`,
    });
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setIsLoggingIn(true);
    const result = await loginAdmin(loginEmail, loginPassword);
    setIsLoggingIn(false);
    if (!result.ok) {
      setLoginError(
        result.error || 'No shop account found with this email. Please register your shop first.'
      );
    }
  };

  const handleCompleteOnboarding = async () => {
    setRegError('');
    setIsRegistering(true);
    const result = await registerNewShop({
      shopName: regShopName.trim() || 'PrintXpress Campus Shop',
      location: regLocation.trim() || 'Main Campus',
      email: regEmail.trim(),
      password: regPassword,
      upiId: regUpiId.trim() || 'printxpress@upi',
      planName: regPlan,
      bwRate: regBwSingle,
      bwDoubleRate: regBwDouble,
      colorRate: regColorSingle,
      colorDoubleRate: regColorDouble,
    });
    setIsRegistering(false);
    if (!result.ok) {
      setRegError(result.error || 'Failed to register shop. Please verify your details.');
    }
  };

  const handleSelectPlanForRegistration = (plan: ShopPlanId) => {
    setRegPlan(plan);
    setAuthMode('register');
    setOnboardingStep(1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Permanent Shop Outside QR URL
  const liveShopUploadUrl = buildCounterQrUrl({
    preferredDomain: shopSettings.websiteDomain,
    shopSlug: shopSettings.shopSlug,
    includeUploadRoute: true,
  });

  const cleanDisplayUrl = getCleanDisplayUrl(liveShopUploadUrl);

  const handleSimulateCustomerScan = () => {
    setUploadFlowMode('shop_laptop');
    setCurrentView('upload_config');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSettingUpdate = (
    field: keyof typeof shopSettings,
    value: string | boolean | number | undefined
  ) => {
    updateShopSettings({
      ...shopSettings,
      [field]: value,
    });
  };

  const handleShopPaymentQrUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fileName = file.name;
    // Reset file input so selecting the same file again still triggers onChange
    e.target.value = '';

    const applyQrDataUrl = (dataUrl: string) => {
      updateShopSettings(
        {
          ...shopSettings,
          paymentQrDataUrl: dataUrl,
          paymentQrFileName: fileName,
        },
        { immediate: true }
      );
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    };

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const rawDataUrl = reader.result;

      // Compress/resize large camera photos onto a crisp 560x560 canvas so QR saves instantaneously and never lags
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 560;
          let width = img.naturalWidth || img.width || maxDim;
          let height = img.naturalHeight || img.height || maxDim;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, width, height);
            ctx.drawImage(img, 0, 0, width, height);
            const optimizedUrl = canvas.toDataURL('image/jpeg', 0.88);
            applyQrDataUrl(optimizedUrl.length < rawDataUrl.length ? optimizedUrl : rawDataUrl);
            return;
          }
        } catch {
          // fallback to rawDataUrl
        }
        applyQrDataUrl(rawDataUrl);
      };
      img.onerror = () => {
        applyQrDataUrl(rawDataUrl);
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveShopPaymentQr = () => {
    updateShopSettings(
      {
        ...shopSettings,
        paymentQrDataUrl: '',
        paymentQrFileName: '',
      },
      { removePaymentQr: true, immediate: true }
    );
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleSheetRateUpdate = (
    rateKey:
      | 'a4_bw_single'
      | 'a4_bw_double'
      | 'a4_color_single'
      | 'a4_color_double'
      | 'a3_bw_single'
      | 'a3_bw_double'
      | 'a3_color_single'
      | 'a3_color_double',
    rawValue: string
  ) => {
    const val = Math.max(0.5, parseFloat(rawValue) || 0);
    const nextSheetRates = {
      ...pricingConfig.sheetRates,
      [rateKey]: val,
    };
    updatePricing({
      ...pricingConfig,
      baseBwRate: rateKey === 'a4_bw_single' ? val : pricingConfig.baseBwRate,
      baseColorRate: rateKey === 'a4_color_single' ? val : pricingConfig.baseColorRate,
      sheetRates: nextSheetRates,
    });
  };

  const handlePaperSurchargeUpdate = (
    weightKey: '75gsm' | '100gsm' | '180gsm_glossy',
    rawValue: string
  ) => {
    const val = Math.max(0, parseFloat(rawValue) || 0);
    updatePricing({
      ...pricingConfig,
      paperSurcharges: {
        ...pricingConfig.paperSurcharges,
        [weightKey]: val,
      },
    });
  };

  const isRateOptionEnabled = (rateKey: string): boolean => {
    const map = pricingConfig.sheetRates.enabledRates;
    if (map && typeof map[rateKey] === 'boolean') {
      return map[rateKey];
    }
    if (rateKey.startsWith('a4_') && pricingConfig.sheetRates.enableA4 === false) {
      return false;
    }
    if (rateKey.startsWith('a3_') && pricingConfig.sheetRates.enableA3 === false) {
      return false;
    }
    return true;
  };

  const handleToggleRateOption = (rateKey: string) => {
    const current = isRateOptionEnabled(rateKey);
    const nextVal = !current;
    const nextMap: Record<string, boolean> = {
      ...(pricingConfig.sheetRates.enabledRates || {}),
      [rateKey]: nextVal,
    };
    const a4Keys = ['a4_bw_single', 'a4_bw_double', 'a4_color_single', 'a4_color_double'];
    const a3Keys = ['a3_bw_single', 'a3_bw_double', 'a3_color_single', 'a3_color_double'];
    const anyA4Enabled = a4Keys.some((k) => (k in nextMap ? nextMap[k] : isRateOptionEnabled(k)));
    const anyA3Enabled = a3Keys.some((k) => (k in nextMap ? nextMap[k] : isRateOptionEnabled(k)));

    updatePricing({
      ...pricingConfig,
      sheetRates: {
        ...pricingConfig.sheetRates,
        enableA4: anyA4Enabled,
        enableA3: anyA3Enabled,
        enabledRates: nextMap,
      },
    });
  };

  const handleToggleRateGroup = (keys: string[], enable: boolean) => {
    const nextMap: Record<string, boolean> = {
      ...(pricingConfig.sheetRates.enabledRates || {}),
    };
    keys.forEach((k) => {
      nextMap[k] = enable;
    });
    const a4Keys = ['a4_bw_single', 'a4_bw_double', 'a4_color_single', 'a4_color_double'];
    const a3Keys = ['a3_bw_single', 'a3_bw_double', 'a3_color_single', 'a3_color_double'];
    const anyA4Enabled = a4Keys.some((k) => (k in nextMap ? nextMap[k] : isRateOptionEnabled(k)));
    const anyA3Enabled = a3Keys.some((k) => (k in nextMap ? nextMap[k] : isRateOptionEnabled(k)));

    updatePricing({
      ...pricingConfig,
      sheetRates: {
        ...pricingConfig.sheetRates,
        enableA4: anyA4Enabled,
        enableA3: anyA3Enabled,
        enabledRates: nextMap,
      },
    });
  };

  const handleSaveAllSettings = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSaveBtnState('saving');
    updateShopSettings(
      {
        ...shopSettings,
        totalPapersLoaded:
          typeof shopSettings.totalPapersLoaded === 'number' && shopSettings.totalPapersLoaded >= 0
            ? shopSettings.totalPapersLoaded
            : 500,
      },
      { immediate: true }
    );
    updatePricing(
      {
        ...pricingConfig,
        baseBwRate: pricingConfig.sheetRates.a4_bw_single,
        baseColorRate: pricingConfig.sheetRates.a4_color_single,
        sheetRates: {
          ...pricingConfig.sheetRates,
        },
      },
      { immediate: true }
    );
    setTimeout(() => {
      setSaveBtnState('saved');
      setSavedNotice(true);
    }, 200);
    setTimeout(() => {
      setSaveBtnState('idle');
      setSavedNotice(false);
    }, 2000);
  };

  // Job collections for Live Queue vs History
  const allValidJobs = jobs.filter((j) => j.status !== 'cancelled');
  const liveQueueJobs = allValidJobs.filter(
    (j) => j.status === 'queued' || j.status === 'printing' || j.status === 'ready'
  );
  const completedHistoryJobs = allValidJobs.filter((j) => j.status === 'completed');

  const totalRevenue = allValidJobs
    .filter((j) => j.payment.status === 'paid')
    .reduce((sum, j) => sum + j.pricing.total, 0);

  const connectedPrinters = printers.filter((p) => p.status !== 'offline');

  // Paper Tray Tracking: Total Kept in Printer vs Printed vs Left
  const totalPapersKept =
    typeof shopSettings.totalPapersLoaded === 'number' && shopSettings.totalPapersLoaded >= 0
      ? shopSettings.totalPapersLoaded
      : 500;
  const totalPapersPrinted = allValidJobs
    .filter((j) => j.payment.status === 'paid')
    .reduce(
      (sum, j) => sum + (j.options?.effectivePages || j.pageCount || 1) * (j.options?.copies || 1),
      0
    );
  const totalPapersLeft = Math.max(0, totalPapersKept - totalPapersPrinted);
  const papersLeftPercent =
    totalPapersKept > 0
      ? Math.min(100, Math.max(0, Math.round((totalPapersLeft / totalPapersKept) * 100)))
      : 0;
  const papersPrintedPercent =
    totalPapersKept > 0
      ? Math.min(100, Math.max(0, Math.round((totalPapersPrinted / totalPapersKept) * 100)))
      : 0;

  // =========================================================================
  // PART 1: PUBLIC MAIN PAGE (SHOP LOGIN / 6-STEP REGISTER ONBOARDING + PRICING)
  // =========================================================================
  if (!isAdminAuthenticated) {
    const ONBOARDING_STEPS = [
      { step: 1 as const, label: 'Shop', icon: Store },
      { step: 2 as const, label: 'Prices', icon: IndianRupee },
      { step: 3 as const, label: 'Plan', icon: Sparkles },
      { step: 4 as const, label: 'QR', icon: QrCode },
      { step: 5 as const, label: 'Printer', icon: Printer },
      { step: 6 as const, label: 'Done', icon: Check },
    ];

    const previewOnboardingQrUrl = buildCounterQrUrl({
      preferredDomain: shopSettings.websiteDomain,
      shopSlug:
        (regShopName || 'printxpress')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'printxpress',
      includeUploadRoute: true,
    });

    const selectedPlanObj =
      WEBSITE_PRICING_PLANS.find((p) => p.id === regPlan) || WEBSITE_PRICING_PLANS[1];
    const isPlanPaidOrFree = selectedPlanObj.amount === 0;

    // When registering a new shop, show the full 6-Step Onboarding Wizard matching the screenshot
    if (authMode === 'register') {
      return (
        <div className="min-h-[calc(100vh-4rem)] bg-white no-print">
          {/* Top Onboarding Header Strip */}
          <div className="max-w-xl mx-auto px-4 pt-6 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 tabular-nums">
              Step {onboardingStep} of 6
            </span>
            <button
              type="button"
              onClick={() => setAuthMode('login')}
              className="text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
            >
              Existing Shop Login
            </button>
          </div>

          {/* 6-Step Progress Bar + Step Card */}
          <div className="max-w-xl mx-auto px-4 pt-4 pb-20">
            {/* 6-Step Segmented Progress Bar */}
            <div className="grid grid-cols-6 gap-2 mb-8">
              {ONBOARDING_STEPS.map((item) => {
                const Icon = item.icon;
                const isCurrentOrDone = item.step <= onboardingStep;
                return (
                  <button
                    key={item.step}
                    type="button"
                    onClick={() => {
                      if (item.step < onboardingStep) {
                        setOnboardingStep(item.step);
                        return;
                      }
                      if (!regShopName.trim()) return;
                      // Enforce completing required plan payment before moving to step 4 (QR), 5 (Printer), or 6 (Done)
                      if (item.step >= 4 && !isPlanPaidOrFree) {
                        setOnboardingStep(3);
                        setShowPlanPayment(true);
                        return;
                      }
                      setOnboardingStep(item.step);
                    }}
                    className="text-left group focus:outline-hidden cursor-pointer"
                  >
                    <div
                      className={`h-1 rounded-full transition-colors ${
                        isCurrentOrDone ? 'bg-slate-950' : 'bg-slate-200'
                      }`}
                    />
                    <div
                      className={`flex items-center gap-1 mt-2 text-[11px] transition-colors ${
                        isCurrentOrDone
                          ? 'text-slate-950 font-semibold'
                          : 'text-slate-400 font-medium'
                      }`}
                    >
                      <Icon className="w-3 h-3 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* White Onboarding Card */}
            <div className="bg-white rounded-2xl border border-slate-200 p-7 sm:p-8 shadow-2xs">
              {/* STEP 1: SHOP */}
              {onboardingStep === 1 && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!regShopName.trim() || !regEmail.trim() || !regPassword) return;
                    setOnboardingStep(2);
                  }}
                  className="space-y-4"
                >
                  <div>
                    <h1 className="text-xl font-bold text-slate-950 font-display">
                      Welcome to PrintXpress
                    </h1>
                    <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                      Tell students where they are printing. This name appears on your counter screen and QR poster.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                      Shop name
                    </label>
                    <input
                      type="text"
                      required
                      value={regShopName}
                      onChange={(e) => setRegShopName(e.target.value)}
                      placeholder="e.g. Sri Sai Xerox & Prints"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-hidden focus:border-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                      College / location
                    </label>
                    <input
                      type="text"
                      required
                      value={regLocation}
                      onChange={(e) => setRegLocation(e.target.value)}
                      placeholder="e.g. SNIST, Ghatkesar"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-hidden focus:border-slate-900"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                        Shop login email
                      </label>
                      <input
                        type="email"
                        required
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        placeholder="shop@example.com"
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-hidden focus:border-slate-900"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                        Create password
                      </label>
                      <input
                        type="password"
                        required
                        minLength={4}
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-hidden focus:border-slate-900"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="w-full py-3 px-4 bg-slate-950 hover:bg-slate-800 text-white font-semibold text-xs rounded-xl transition-colors cursor-pointer"
                  >
                    Continue
                  </button>
                </form>
              )}

              {/* STEP 2: PRICES */}
              {onboardingStep === 2 && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setOnboardingStep(3);
                  }}
                  className="space-y-5"
                >
                  <div>
                    <h1 className="text-xl font-bold text-slate-950 font-display">
                      Set your printing prices
                    </h1>
                    <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                      Set your per-page rates in ₹ and your shop UPI ID. Customers see these exact prices when they scan your QR code.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                        B&W Single-Sided (₹/pg)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min="0.5"
                        required
                        value={regBwSingle}
                        onChange={(e) => setRegBwSingle(parseFloat(e.target.value) || 2)}
                        className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-200 rounded-xl focus:outline-hidden focus:border-slate-900 tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                        B&W Double-Sided (₹/pg)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min="0.5"
                        required
                        value={regBwDouble}
                        onChange={(e) => setRegBwDouble(parseFloat(e.target.value) || 1.5)}
                        className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-200 rounded-xl focus:outline-hidden focus:border-slate-900 tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                        Color Single-Sided (₹/pg)
                      </label>
                      <input
                        type="number"
                        step="1"
                        min="1"
                        required
                        value={regColorSingle}
                        onChange={(e) => setRegColorSingle(parseFloat(e.target.value) || 10)}
                        className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-200 rounded-xl focus:outline-hidden focus:border-slate-900 tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                        Color Double-Sided (₹/pg)
                      </label>
                      <input
                        type="number"
                        step="1"
                        min="1"
                        required
                        value={regColorDouble}
                        onChange={(e) => setRegColorDouble(parseFloat(e.target.value) || 8)}
                        className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-200 rounded-xl focus:outline-hidden focus:border-slate-900 tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                      Shop UPI ID (for direct customer payments)
                    </label>
                    <input
                      type="text"
                      required
                      value={regUpiId}
                      onChange={(e) => setRegUpiId(e.target.value)}
                      placeholder="yourshop@okaxis or 9876543210@ybl"
                      className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-200 rounded-xl focus:outline-hidden focus:border-slate-900"
                    />
                  </div>

                  <div className="flex items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => setOnboardingStep(1)}
                      className="px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition-colors cursor-pointer"
                    >
                      Back
                    </button>
                    <button
                      type="submit"
                      className="flex-1 py-3 px-4 bg-slate-950 hover:bg-slate-800 text-white font-semibold text-xs rounded-xl transition-colors cursor-pointer"
                    >
                      Continue
                    </button>
                  </div>
                </form>
              )}

              {/* STEP 3: PLAN & SUBSCRIPTION PAYMENT */}
              {onboardingStep === 3 && (
                <div className="space-y-5">
                  {!showPlanPayment ? (
                    <>
                      <div>
                        <h1 className="text-xl font-bold text-slate-950 font-display">
                          Choose your PrintXpress plan
                        </h1>
                        <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                          Select the 7-Day Free Trial (₹0), Monthly Plan (₹149 / 1 calendar month), or Yearly Plan (₹1,999 / 1 calendar year).
                        </p>
                      </div>

                      {!regEmailTrialEligible && (
                        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-medium text-amber-800">
                          One-time Free Trial has already been used by <strong>{regEmail}</strong>. Please choose the Monthly (₹149) or Yearly (₹1,999) plan.
                        </div>
                      )}

                      <div className="space-y-2.5">
                        {WEBSITE_PRICING_PLANS.filter((plan) =>
                          !regEmailTrialEligible ? plan.planType !== 'free_trial' : true
                        ).map((plan) => {
                          const isSelected = regPlan === plan.id;
                          return (
                            <button
                              key={plan.id}
                              type="button"
                              onClick={() => {
                                setRegPlan(plan.id);
                                setShowPlanPayment(false);
                              }}
                              className={`w-full text-left p-4 rounded-xl border transition-all flex items-center justify-between cursor-pointer ${
                                isSelected
                                  ? 'border-slate-950 bg-slate-950 text-white'
                                  : 'border-slate-200 bg-white hover:border-slate-300 text-slate-900'
                              }`}
                            >
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-bold">{plan.id}</span>
                                  <span
                                    className={`text-[10px] font-mono px-2 py-0.5 rounded ${
                                      isSelected
                                        ? 'bg-slate-800 text-slate-200'
                                        : 'bg-slate-100 text-slate-600'
                                    }`}
                                  >
                                    Validity: {plan.validityLabel}
                                  </span>
                                </div>
                                <div
                                  className={`text-[11px] mt-0.5 ${
                                    isSelected ? 'text-slate-300' : 'text-slate-500'
                                  }`}
                                >
                                  {plan.effectiveNote}
                                </div>
                              </div>
                              <div className="text-right font-mono">
                                <span className="text-base font-extrabold tabular-nums">
                                  {plan.price}
                                </span>
                                <span
                                  className={`text-[11px] ml-1 ${
                                    isSelected ? 'text-slate-300' : 'text-slate-500'
                                  }`}
                                >
                                  {plan.period}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() => setOnboardingStep(2)}
                          className="px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition-colors cursor-pointer"
                        >
                          Back
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (selectedPlanObj.amount === 0) {
                              setOnboardingStep(4);
                            } else {
                              setShowPlanPayment(true);
                            }
                          }}
                          className="flex-1 py-3 px-4 bg-slate-950 hover:bg-slate-800 text-white font-semibold text-xs rounded-xl transition-colors cursor-pointer"
                        >
                          {selectedPlanObj.amount === 0
                            ? 'Activate 7-Day Free Trial & Continue'
                            : `Proceed to Pay ${selectedPlanObj.price}`}
                        </button>
                      </div>
                    </>
                  ) : (
                    /* Paid subscriptions remain visible, but cannot be purchased until payments return. */
                    <div className="space-y-5">
                      <div className="space-y-1">
                        <span className="text-[11px] font-mono font-bold uppercase text-blue-600 block">
                          {selectedPlanObj.id}
                        </span>
                        <h2 className="text-lg font-bold text-slate-950 font-display">
                          {selectedPlanObj.price} · {selectedPlanObj.validityLabel}
                        </h2>
                      </div>
                      <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900">
                        Online payments are temporarily unavailable. This paid plan will not be
                        activated until payment processing is restored.
                      </div>

                      <div className="flex items-center justify-start pt-1">
                        <button
                          type="button"
                          onClick={() => setShowPlanPayment(false)}
                          className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition-colors cursor-pointer"
                        >
                          Change Plan
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* STEP 4: QR */}
              {onboardingStep === 4 && (
                <div className="space-y-5">
                  <div>
                    <h1 className="text-xl font-bold text-slate-950 font-display">
                      Your Outside Shop QR Code
                    </h1>
                    <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                      Place this QR poster outside your shop. When customers scan it with their phone, it opens your document upload page directly.
                    </p>
                  </div>

                  <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 text-center space-y-3">
                    <div>
                      <div className="text-sm font-bold text-slate-950">
                        {regShopName || 'Your PrintXpress Shop'}
                      </div>
                      <div className="text-xs text-slate-500">
                        {regLocation || 'Main Campus'}
                      </div>
                    </div>

                    <div className="flex justify-center">
                      <QRCodeSVG
                        value={previewOnboardingQrUrl}
                        size={176}
                        showBrandBadge={true}
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Print QR Poster</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => setOnboardingStep(3)}
                      className="px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition-colors cursor-pointer"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      onClick={() => setOnboardingStep(5)}
                      className="flex-1 py-3 px-4 bg-slate-950 hover:bg-slate-800 text-white font-semibold text-xs rounded-xl transition-colors cursor-pointer"
                    >
                      Continue
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 5: PRINTER */}
              {onboardingStep === 5 && (
                <div className="space-y-4">
                  <div>
                    <h1 className="text-xl font-bold text-slate-950 font-display">
                      Connect your shop printers
                    </h1>
                    <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                      Connect your printers automatically using the PrintXpress Windows Desktop App or add a printer manually below.
                    </p>
                  </div>

                  <div>
                    <button
                      type="button"
                      onClick={() => setShowAddPrinterForm((prev) => !prev)}
                      className="w-full py-2.5 px-3 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{showAddPrinterForm ? 'Close Add Printer' : 'Add Printer'}</span>
                    </button>
                  </div>

                  {showAddPrinterForm && (
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                      <div className="text-xs font-bold text-slate-900">
                        Add Laptop / Hardware Printer
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold text-slate-600">
                          Printer Name / Model
                        </label>
                        <input
                          type="text"
                          value={newPrinterName}
                          onChange={(e) => setNewPrinterName(e.target.value)}
                          placeholder="e.g., HP LaserJet Tank 2606sdw / Canon G3010"
                          className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-blue-600"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                            Connection Port
                          </label>
                          <select
                            value={newPrinterConnection}
                            onChange={(e) =>
                              setNewPrinterConnection(e.target.value as PrinterConnectionType)
                            }
                            className="w-full px-2.5 py-2 rounded-lg bg-white border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-blue-600"
                          >
                            <option value="USB (System Spooler)">USB (System Spooler)</option>
                            <option value="Wi-Fi / LAN (IPP)">Wi-Fi / LAN (IPP)</option>
                            <option value="OS Default Printer">OS Default Printer</option>
                          </select>
                        </div>

                        <div>
                          <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                            Output Mode
                          </label>
                          <select
                            value={newPrinterColor ? 'color' : 'bw'}
                            onChange={(e) => setNewPrinterColor(e.target.value === 'color')}
                            className="w-full px-2.5 py-2 rounded-lg bg-white border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-blue-600"
                          >
                            <option value="bw">B&amp;W Only</option>
                            <option value="color">Color + B&amp;W</option>
                          </select>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={newPrinterDuplex}
                            onChange={(e) => setNewPrinterDuplex(e.target.checked)}
                            className="rounded border-slate-300"
                          />
                          <span>Supports Auto-Duplex (Double-Sided)</span>
                        </label>

                        <button
                          type="button"
                          onClick={handleAddPrinterSubmit}
                          disabled={!newPrinterName.trim()}
                          className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs rounded-lg transition-colors cursor-pointer"
                        >
                          Connect Printer
                        </button>
                      </div>
                    </div>
                  )}

                  {printers.length === 0 ? (
                    <div className="p-5 rounded-xl bg-slate-50 border border-slate-200 text-center space-y-1.5">
                      <Printer className="w-6 h-6 text-slate-400 mx-auto" />
                      <div className="text-xs font-bold text-slate-800">
                        No Printers Connected Yet
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Click <strong>Scan Laptop Internal Printers</strong> above to automatically fetch your laptop&apos;s internal OS print queues, or click <strong>Add Printer</strong>.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                      {printers.map((prn) => (
                        <div
                          key={prn.id}
                          className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 truncate">
                              {prn.name}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {prn.model} • {prn.connectionType}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => togglePrinterStatus(prn.id)}
                              className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase border cursor-pointer transition-colors ${
                                prn.status === 'offline'
                                  ? 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                              }`}
                              title="Click to toggle Online / Offline status"
                            >
                              {prn.status}
                            </button>
                            <button
                              type="button"
                              onClick={() => removePrinter(prn.id)}
                              className="p-1 text-slate-400 hover:text-red-600 transition-colors cursor-pointer"
                              title="Remove printer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => setOnboardingStep(4)}
                      className="px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition-colors cursor-pointer"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      onClick={() => setOnboardingStep(6)}
                      className="flex-1 py-3 px-4 bg-slate-950 hover:bg-slate-800 text-white font-semibold text-xs rounded-xl transition-colors cursor-pointer"
                    >
                      Continue
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 6: DONE */}
              {onboardingStep === 6 && (
                <div className="space-y-5">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                      <CheckCircle2 className="w-6 h-6" />
                    </div>
                    <div>
                      <h1 className="text-xl font-bold text-slate-950 font-display">
                        Your shop is ready!
                      </h1>
                      <p className="text-xs text-slate-500">
                        Review your shop details and launch your live PrintXpress portal.
                      </p>
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Shop Name:</span>
                      <span className="font-bold text-slate-900">
                        {regShopName || 'PrintXpress Shop'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">College / Location:</span>
                      <span className="font-semibold text-slate-800">
                        {regLocation || 'Main Campus'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Print Rates:</span>
                      <span className="font-mono font-semibold text-slate-800 tabular-nums">
                        B&W ₹{regBwSingle}/pg • Color ₹{regColorSingle}/pg
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Selected Plan:</span>
                      <span className="font-bold text-blue-700">{regPlan}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Connected Printers:</span>
                      <span className="font-mono font-semibold text-emerald-700">
                        {printers.length} Active
                      </span>
                    </div>
                  </div>

                  {regError && (
                    <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                      {regError}
                    </div>
                  )}

                  <div className="flex items-center gap-3 pt-1">
                    <button
                      type="button"
                      disabled={isRegistering}
                      onClick={() => setOnboardingStep(5)}
                      className="px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition-colors cursor-pointer"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={isRegistering}
                      onClick={handleCompleteOnboarding}
                      className="flex-1 py-3 px-4 bg-slate-950 hover:bg-slate-800 disabled:opacity-60 text-white font-semibold text-xs rounded-xl transition-colors cursor-pointer"
                    >
                      {isRegistering ? 'Registering Shop...' : 'Launch Shop Dashboard'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="bg-slate-50 no-print">
        {/* HERO + LOGIN / REGISTER SECTION */}
        <section id="auth-section" className="py-12 lg:py-20 border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
              {/* Left Column: Platform Overview for Print Shops */}
              <div className="lg:col-span-7 space-y-6">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-blue-50 border border-blue-200 text-xs font-bold text-blue-700">
                  <Printer className="w-3.5 h-3.5" />
                  <span>Smart Queue & Auto-Printer Bridge for Print Shops</span>
                </div>

                <h1 className="text-3xl sm:text-5xl font-extrabold text-slate-950 font-display tracking-tight leading-[1.12]">
                  Connect your shop printers directly to walk-in customers.
                </h1>

                <p className="text-base text-slate-600 leading-relaxed max-w-2xl">
                  Place your PrintXpress QR code outside your shop. Customers scan with their phone, upload their PDF, choose print options, pay directly to your UPI app, and get a desk collection code — while your connected shop printers automatically spool the job.
                </p>

                {/* Trust Highlights Strip (Works with existing PC & printer / 100% print money stays with you / 0% commission) */}
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5 pt-2 text-xs sm:text-sm text-slate-600 font-medium">
                  <div className="inline-flex items-center gap-2">
                    <Printer className="w-4 h-4 text-slate-500 shrink-0" />
                    <span>Works with your existing PC &amp; printer</span>
                  </div>
                  <div className="inline-flex items-center gap-2">
                    <Banknote className="w-4 h-4 text-slate-500 shrink-0" />
                    <span>100% of print money stays with you</span>
                  </div>
                  <div className="inline-flex items-center gap-2 text-emerald-700 font-semibold">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>0% commission on your prints</span>
                  </div>
                </div>
              </div>

              {/* Right Column: Login / Register (New Shop) Card */}
              <div className="lg:col-span-5">
                <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-6">
                  {/* Mode Switcher Tabs */}
                  <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setAuthMode('login')}
                      className="py-2.5 text-xs font-bold rounded-lg transition-all cursor-pointer bg-white text-slate-900 shadow-2xs"
                    >
                      Existing Shop Login
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOnboardingStep(1);
                        setAuthMode('register');
                      }}
                      className="py-2.5 text-xs font-bold rounded-lg transition-all cursor-pointer text-slate-600 hover:text-slate-900"
                    >
                      Register New Shop
                    </button>
                  </div>

                  <form onSubmit={handleLoginSubmit} className="space-y-4">
                    <div>
                      <h2 className="text-lg font-bold text-slate-900 font-display">
                        Sign in to your Shop Portal
                      </h2>
                      <p className="text-xs text-slate-500">
                        Access your Dashboard, Live Queue, Printers, and Shop QR Code
                      </p>
                    </div>

                    {loginError && (
                      <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                        {loginError}
                      </div>
                    )}

                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        Shop Email
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="email"
                          required
                          value={loginEmail}
                          onChange={(e) => {
                            setLoginEmail(e.target.value);
                            if (loginError) setLoginError('');
                          }}
                          placeholder="Enter your registered shop email"
                          className="w-full pl-9 pr-3 py-2.5 text-xs border border-slate-300 rounded-xl focus:outline-hidden focus:border-blue-600"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        Password
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="password"
                          required
                          value={loginPassword}
                          onChange={(e) => {
                            setLoginPassword(e.target.value);
                            if (loginError) setLoginError('');
                          }}
                          placeholder="Enter your password"
                          className="w-full pl-9 pr-3 py-2.5 text-xs border border-slate-300 rounded-xl focus:outline-hidden focus:border-blue-600"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={isLoggingIn}
                      className="w-full py-3 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold text-xs rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span>{isLoggingIn ? 'Signing in...' : 'Login to Shop Portal'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>

                    <div className="text-center pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setOnboardingStep(1);
                          setAuthMode('register');
                        }}
                        className="text-xs text-slate-500 hover:text-blue-600 font-semibold cursor-pointer"
                      >
                        New print shop? Click here to Register →
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* HOW IT WORKS (01 SCAN THE QR / 02 UPLOAD & CUSTOMISE / 03 COLLECT YOUR PRINTS) */}
        <section id="how-it-works" className="py-14 sm:py-16 bg-slate-50 border-b border-slate-200">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 sm:gap-10">
              {/* Step 01 */}
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-700 shadow-2xs">
                    <QrCode className="w-4 h-4" />
                  </div>
                  <span className="text-xs font-mono font-bold tracking-widest text-slate-400">
                    0 1
                  </span>
                </div>
                <h3 className="text-sm sm:text-base font-bold text-slate-950 font-display pt-1">
                  Scan the QR
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  The counter screen shows a one-time QR code. The first phone to scan it gets a private print session; the code is replaced immediately, so nobody can send work from outside the shop.
                </p>
              </div>

              {/* Step 02 */}
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-700 shadow-2xs">
                    <FileUp className="w-4 h-4" />
                  </div>
                  <span className="text-xs font-mono font-bold tracking-widest text-slate-400">
                    0 2
                  </span>
                </div>
                <h3 className="text-sm sm:text-base font-bold text-slate-950 font-display pt-1">
                  Upload &amp; customise
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  PDF, Word file or photos. Photos can be laid out 1, 2, 4, 6 or 9 to a page, or as passport sheets. Copies, colour, sides and paper size are priced instantly from your own rate card.
                </p>
              </div>

              {/* Step 03 */}
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-700 shadow-2xs">
                    <Printer className="w-4 h-4" />
                  </div>
                  <span className="text-xs font-mono font-bold tracking-widest text-slate-400">
                    0 3
                  </span>
                </div>
                <h3 className="text-sm sm:text-base font-bold text-slate-950 font-display pt-1">
                  Collect your prints
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  The job joins the counter queue with a pickup number, the print agent sends it to your printer, and the student pays on collection.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* BUILT FOR THE COUNTER, NOT FOR A DEMO SECTION */}
        <section id="why-shops-use-it" className="py-16 bg-white border-b border-slate-200">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
            <div className="space-y-1.5">
              <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-950 font-display tracking-tight">
                Built for the counter, not for a demo
              </h2>
              <p className="text-sm text-slate-500">
                Everything here removes a job you do by hand today.
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-200 overflow-hidden grid grid-cols-1 md:grid-cols-3 gap-px">
              {/* 1. Nobody walks away without paying */}
              <div className="bg-white p-6 sm:p-7 space-y-2.5">
                <Lock className="w-4 h-4 text-blue-600" />
                <h3 className="text-sm font-bold text-slate-950">
                  Nobody walks away without paying
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Turn on Hold Print and jobs wait in your queue until you collect the money. One tap or the Spacebar releases them — no wasted paper or ink.
                </p>
              </div>

              {/* 2. No more USB drives */}
              <div className="bg-white p-6 sm:p-7 space-y-2.5">
                <Usb className="w-4 h-4 text-blue-600" />
                <h3 className="text-sm font-bold text-slate-950">
                  No more USB drives
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Students stop plugging unknown pen drives into your counter PC. Files arrive over the web and are deleted after printing.
                </p>
              </div>

              {/* 3. No more WhatsApp chaos */}
              <div className="bg-white p-6 sm:p-7 space-y-2.5">
                <Smartphone className="w-4 h-4 text-blue-600" />
                <h3 className="text-sm font-bold text-slate-950">
                  No more WhatsApp chaos
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  No forwarding files to your personal number, no scrolling chats to find whose assignment is whose. Every job carries a pickup number.
                </p>
              </div>

              {/* 4. Photo sheets, done right */}
              <div className="bg-white p-6 sm:p-7 space-y-2.5">
                <ImageIcon className="w-4 h-4 text-blue-600" />
                <h3 className="text-sm font-bold text-slate-950">
                  Photo sheets, done right
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Passport photos, ID pictures and 2-up or 4-up notes are arranged automatically before printing. No manual page setup.
                </p>
              </div>

              {/* 5. Zero pricing mistakes */}
              <div className="bg-white p-6 sm:p-7 space-y-2.5">
                <Banknote className="w-4 h-4 text-blue-600" />
                <h3 className="text-sm font-bold text-slate-950">
                  Zero pricing mistakes
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Copies, duplex, colour and paper size are calculated on our servers from your rate card — never from the phone.
                </p>
              </div>

              {/* 6. Silent printing */}
              <div className="bg-white p-6 sm:p-7 space-y-2.5">
                <Zap className="w-4 h-4 text-blue-600" />
                <h3 className="text-sm font-bold text-slate-950">
                  Silent printing
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  The agent on your Windows PC prints without a dialog box. Nobody has to stop serving customers to click Print.
                </p>
              </div>

              {/* 7. Files are not kept */}
              <div className="bg-white p-6 sm:p-7 space-y-2.5">
                <Trash2 className="w-4 h-4 text-blue-600" />
                <h3 className="text-sm font-bold text-slate-950">
                  Files are not kept
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Uploaded documents are removed from storage after the job finishes, so student work is never left sitting on a server.
                </p>
              </div>

              {/* Remaining 2-column cell in the 3x3 grid matching the layout */}
              <div className="hidden md:block md:col-span-2 bg-slate-100/80 p-6 sm:p-7" />
            </div>
          </div>
        </section>

        {/* WEBSITE PRICING SECTION FOR PRINT SHOPS */}
        <section id="website-pricing" className="py-16 bg-slate-50 border-b border-slate-200">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-6">
              <div>
                <span className="text-xs font-mono uppercase tracking-widest text-blue-600 font-bold">
                  Platform Subscription Passes • 0% Commission on Your Prints
                </span>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 font-display mt-1">
                  Choose how your shop uses PrintXpress
                </h2>
              </div>
              <p className="text-xs sm:text-sm text-slate-500 max-w-md">
                Every plan includes the exact same full features and <strong>0% commission on your prints</strong> (100% of print money stays with you). Choose a 7-day free trial (₹0), ₹149/month, or ₹1,999/year.
              </p>
            </div>

            <div className="space-y-4">
              {WEBSITE_PRICING_PLANS.map((plan) => (
                <div
                  key={plan.id}
                  className={`rounded-2xl p-6 transition-all border flex flex-col lg:flex-row lg:items-center justify-between gap-6 ${
                    plan.highlighted
                      ? 'border-blue-600 bg-slate-900 text-white shadow-sm'
                      : 'border-slate-200 bg-white hover:border-slate-300 text-slate-900'
                  }`}
                >
                  {/* Left: Plan Identity & Description */}
                  <div className="lg:w-1/3 space-y-2">
                    <div className="inline-flex items-center gap-2">
                      <span
                        className={`text-[10px] font-mono font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-md ${
                          plan.highlighted
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-100 text-slate-700 border border-slate-200'
                        }`}
                      >
                        {plan.badge}
                      </span>
                    </div>
                    <h3
                      className={`text-xl font-extrabold font-display ${
                        plan.highlighted ? 'text-white' : 'text-slate-900'
                      }`}
                    >
                      {plan.id}
                    </h3>
                    <p
                      className={`text-xs leading-relaxed ${
                        plan.highlighted ? 'text-slate-300' : 'text-slate-600'
                      }`}
                    >
                      {plan.description}
                    </p>
                  </div>

                  {/* Middle: Key Features Grid */}
                  <div className="lg:w-2/5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {plan.features.map((feat) => (
                      <div key={feat} className="flex items-start gap-2 text-xs">
                        <CheckCircle2
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            plan.highlighted ? 'text-emerald-400' : 'text-emerald-600'
                          }`}
                        />
                        <span className={plan.highlighted ? 'text-slate-200' : 'text-slate-700'}>
                          {feat}
                        </span>
                      </div>
                    ))}
                  </div>

                  {/* Right: Price & Action */}
                  <div className="lg:w-1/4 flex flex-row lg:flex-col items-center lg:items-end justify-between gap-3 pt-4 lg:pt-0 border-t lg:border-t-0 border-slate-200/60">
                    <div className="lg:text-right">
                      <div className="flex items-baseline lg:justify-end gap-1">
                        <span
                          className={`text-3xl font-extrabold font-mono tabular-nums ${
                            plan.highlighted ? 'text-white' : 'text-slate-900'
                          }`}
                        >
                          {plan.price}
                        </span>
                        <span
                          className={`text-xs ${
                            plan.highlighted ? 'text-slate-400' : 'text-slate-500'
                          }`}
                        >
                          {plan.period}
                        </span>
                      </div>
                      <p
                        className={`text-[11px] font-mono mt-0.5 ${
                          plan.highlighted ? 'text-blue-300' : 'text-slate-500'
                        }`}
                      >
                        {plan.effectiveNote}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSelectPlanForRegistration(plan.id)}
                      className={`py-2.5 px-5 rounded-xl font-bold text-xs transition-colors cursor-pointer whitespace-nowrap ${
                        plan.highlighted
                          ? 'bg-blue-600 hover:bg-blue-500 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 text-white'
                      }`}
                    >
                      Select {plan.id}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* QUESTIONS SHOP OWNERS ASK FIRST (FAQ SECTION) */}
        <section id="shop-faq" className="py-16 bg-white">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-950 font-display tracking-tight">
              Questions shop owners ask first
            </h2>

            <div className="divide-y divide-slate-200 border-t border-b border-slate-200">
              <div className="py-5 space-y-1.5">
                <h3 className="text-sm font-bold text-slate-950">
                  Do I need a new printer?
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  No. Any printer that already works on your Windows counter PC works with PrintXpress — HP, Canon, Epson, Brother, USB, Wi-Fi or network. The agent simply uses the printer Windows already has.
                </p>
              </div>

              <div className="py-5 space-y-1.5">
                <h3 className="text-sm font-bold text-slate-950">
                  What happens if the internet drops?
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Jobs stay in the queue. The moment the agent reconnects it picks up where it left off, and a job stuck mid-download returns to the queue automatically.
                </p>
              </div>

              <div className="py-5 space-y-1.5">
                <h3 className="text-sm font-bold text-slate-950">
                  Can students print from home?
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  No, and that&apos;s the point. Each QR code works once and is replaced after it is scanned, so a photo of the screen is useless.
                </p>
              </div>

              <div className="py-5 space-y-1.5">
                <h3 className="text-sm font-bold text-slate-950">
                  How do students pay?
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Cash or UPI at your counter, straight to you — PrintXpress takes no cut (0% commission on your prints). Every job shows the amount before it is sent, and Hold Print lets you collect before anything prints.
                </p>
              </div>

              <div className="py-5 space-y-1.5">
                <h3 className="text-sm font-bold text-slate-950">
                  How long are files stored?
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Only until printing finishes. Completed and failed jobs have their documents deleted from storage automatically.
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>
    );
  }

  // =========================================================================
  // PART 2: LOGGED-IN SHOP SIDE PORTAL (WITH AUTOMATED SUBSCRIPTION GUARD)
  // =========================================================================
  const isSubscriptionExpired = shopSubscription?.status === 'expired';

  // CASE C & CASE F: AUTOMATIC SUBSCRIPTION EXPIRED LOCK SCREEN
  // Immediately suspends access to all protected dashboard tabs and resources
  if (isSubscriptionExpired) {
    const wasFreeTrial = shopSubscription?.currentPlan === 'free_trial';
    const selectedRenewalAmount = renewalPlan === 'monthly' ? 149 : 1999;
    const selectedRenewalTitle =
      renewalPlan === 'monthly' ? 'Monthly Subscription' : 'Yearly Subscription';
    const selectedRenewalValidity =
      renewalPlan === 'monthly' ? '1 Calendar Month' : '1 Calendar Year';

    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 no-print space-y-6">
        <div className="bg-white rounded-2xl border-2 border-red-200 p-6 sm:p-8 shadow-sm space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-5">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-red-50 border border-red-200 text-xs font-mono font-bold uppercase text-red-700">
                <Lock className="w-3.5 h-3.5" />
                <span>Subscription Expired • Access Suspended</span>
              </div>
              <h1 className="text-2xl font-extrabold text-slate-950 font-display">
                {wasFreeTrial
                  ? 'Your 7-day free trial has expired. Please choose a subscription plan to continue using our services.'
                  : `Your ${shopSubscription?.planDisplayName} has expired. Please choose a subscription plan to continue using our services.`}
              </h1>
              <p className="text-xs text-slate-500">
                Shop: <strong>{shopSettings.shopName}</strong> ({adminEmail}) • Expired at:{' '}
                <span className="font-mono font-semibold text-slate-700">
                  {shopSubscription?.subscriptionEndAt
                    ? new Date(shopSubscription.subscriptionEndAt).toLocaleString()
                    : 'Expired'}
                </span>
              </p>
            </div>
          </div>

          {/* One-Time Free Trial Consumed Notice (Free Trial Option Permanently Hidden) */}
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3 text-xs">
            <div className="text-slate-600">
              <strong>One-Time Free Trial Status:</strong> Consumed (Not eligible for another free trial)
            </div>
            <span className="px-2.5 py-0.5 rounded bg-slate-200 text-slate-800 font-mono text-[10px] font-bold uppercase">
              Trial Used
            </span>
          </div>

          {/* Paid Subscription Options ONLY: Monthly ₹149 & Yearly ₹1,999 */}
          <div className="space-y-3">
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
              Choose a Paid Subscription Plan to Reactivate Your Account
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <button
                type="button"
                onClick={() => {
                  setRenewalPlan('monthly');
                }}
                className={`p-5 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                  renewalPlan === 'monthly'
                    ? 'border-blue-600 bg-blue-50/50'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-bold uppercase text-blue-700">
                    MONTHLY SUBSCRIPTION
                  </span>
                  {renewalPlan === 'monthly' && (
                    <CheckCircle2 className="w-4 h-4 text-blue-600" />
                  )}
                </div>
                <div className="text-3xl font-extrabold font-mono text-slate-950 mt-2 tabular-nums">
                  ₹149
                  <span className="text-xs font-normal text-slate-500 ml-1">
                    / 1 Calendar Month
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-2">
                  Valid for exactly 1 calendar month from verified payment timestamp.
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setRenewalPlan('yearly');
                }}
                className={`p-5 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                  renewalPlan === 'yearly'
                    ? 'border-blue-600 bg-blue-50/50'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-bold uppercase text-purple-700">
                    YEARLY SUBSCRIPTION
                  </span>
                  {renewalPlan === 'yearly' && (
                    <CheckCircle2 className="w-4 h-4 text-blue-600" />
                  )}
                </div>
                <div className="text-3xl font-extrabold font-mono text-slate-950 mt-2 tabular-nums">
                  ₹1,999
                  <span className="text-xs font-normal text-slate-500 ml-1">
                    / 1 Calendar Year
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-2">
                  Valid for exactly 1 calendar year from verified payment timestamp.
                </p>
              </button>
            </div>
          </div>

          {/* Paid renewal remains unavailable until a payment provider is configured. */}
          <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <div className="text-xs font-semibold text-slate-500">
                  Selected Plan &amp; Amount
                </div>
                <div className="text-lg font-extrabold font-mono text-slate-950">
                  {selectedRenewalTitle} — ₹{selectedRenewalAmount.toLocaleString('en-IN')} ({selectedRenewalValidity})
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-xs font-mono font-bold text-amber-800">
                Temporarily unavailable
              </span>
            </div>

            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900">
              Online payments are temporarily unavailable. Your subscription will remain inactive
              until payment processing is restored.
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs text-slate-500">
            <span>
              Backend Clock Reset:{' '}
              <button
                type="button"
                onClick={() => void triggerBackendTestClock('reset', adminEmail)}
                className="text-blue-600 font-semibold hover:underline cursor-pointer"
              >
                Reset Test Clock to Real Time
              </button>
            </span>
            <button
              type="button"
              onClick={logoutAdmin}
              className="text-slate-600 hover:text-slate-900 font-semibold cursor-pointer"
            >
              Logout Shop Account
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 no-print space-y-6">
      {/* =================================================================== */}
      {/* TAB 1: DASHBOARD                                                    */}
      {/* =================================================================== */}
      {activePortalTab === 'dashboard' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <span className="text-xs font-mono uppercase tracking-wider text-blue-600 font-bold block">
                {shopSubscription?.planDisplayName || shopSettings.planName || 'Pro Xerox Hub'} • {shopSettings.stationCode}
              </span>
              <h1 className="text-2xl font-bold text-slate-900 font-display">
                {shopSettings.shopName} — Dashboard
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setActivePortalTab('qr_display')}
                className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <QrCode className="w-4 h-4" />
                <span>Open Shop QR Display</span>
              </button>
              <button
                type="button"
                onClick={handleSimulateCustomerScan}
                className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Smartphone className="w-4 h-4" />
                <span>Upload Document for Printing</span>
              </button>
            </div>
          </div>

          {/* 4 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div
              onClick={() => setActivePortalTab('live_queue')}
              className="bg-white p-5 rounded-2xl border border-slate-200 hover:border-blue-400 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
                <span>Live Print Queue</span>
                <ListOrdered className="w-4 h-4 text-blue-600" />
              </div>
              <div className="text-3xl font-extrabold font-mono text-slate-900 mt-2 tabular-nums">
                {liveQueueJobs.length}
              </div>
              <p className="text-xs text-slate-500 mt-1">Active customer jobs at desk</p>
            </div>

            <div
              onClick={() => setActivePortalTab('history')}
              className="bg-white p-5 rounded-2xl border border-slate-200 hover:border-blue-400 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
                <span>Completed Prints</span>
                <History className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-3xl font-extrabold font-mono text-slate-900 mt-2 tabular-nums">
                {completedHistoryJobs.length}
              </div>
              <p className="text-xs text-slate-500 mt-1">Collected by customers</p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
                <span>UPI Revenue</span>
                <IndianRupee className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-3xl font-extrabold font-mono text-emerald-700 mt-2 tabular-nums">
                {formatCurrency(totalRevenue, pricingConfig.currencySymbol)}
              </div>
              <p className="text-xs text-slate-500 mt-1">Settled to {shopSettings.upiId}</p>
            </div>

            <div
              onClick={() => setActivePortalTab('printers')}
              className="bg-white p-5 rounded-2xl border border-slate-200 hover:border-blue-400 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
                <span>Connected Printers</span>
                <Cpu className="w-4 h-4 text-blue-600" />
              </div>
              <div className="text-3xl font-extrabold font-mono text-slate-900 mt-2 tabular-nums">
                {connectedPrinters.length} / {printers.length}
              </div>
              <p className="text-xs text-emerald-700 font-medium mt-1">
                Auto-Spooler Active
              </p>
            </div>
          </div>

          {/* Automatic < 10% Low Paper Alert Notification Banner */}
          {paperTrayStatus.isLowPaperAlert && (
            <div
              role="alert"
              className="rounded-2xl border-2 border-red-300 bg-red-50/95 p-4 sm:p-5 shadow-xs flex flex-wrap items-center justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-mono font-bold uppercase tracking-wider">
                    Automatic Low Paper Alert (&lt; {paperTrayStatus.alertThresholdPercent}%)
                  </span>
                  <span className="text-xs font-mono font-bold text-red-800 tabular-nums">
                    {paperTrayStatus.remainingPapers} / {paperTrayStatus.totalPapersLoaded} Sheets Left ({paperTrayStatus.remainingPercent}%)
                  </span>
                </div>
                <p className="text-xs sm:text-sm font-bold text-red-950">
                  {paperTrayStatus.alertMessage ||
                    `Remaining paper count has fallen below 10% (${paperTrayStatus.remainingPapers} of ${paperTrayStatus.totalPapersLoaded} sheets left). Please reload paper in the printer tray.`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActivePortalTab('settings')}
                className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
              >
                Reload Paper in Settings →
              </button>
            </div>
          )}

          {/* Printer Paper Tray Status Bar (Papers Printed vs Papers Left) */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center border shrink-0 ${
                    paperTrayStatus.isLowPaperAlert
                      ? 'bg-red-50 text-red-600 border-red-200'
                      : paperTrayStatus.remainingPercent <= 25
                      ? 'bg-amber-50 text-amber-600 border-amber-200'
                      : 'bg-blue-50 text-blue-600 border-blue-200'
                  }`}
                >
                  <Printer className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-bold text-slate-900 font-display">
                      Printer Paper Tray Status
                    </h2>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase border ${
                        paperTrayStatus.isLowPaperAlert
                          ? 'bg-red-50 text-red-700 border-red-200'
                          : paperTrayStatus.remainingPercent <= 25
                          ? 'bg-amber-50 text-amber-700 border-amber-200'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      }`}
                    >
                      {paperTrayStatus.isLowPaperAlert
                        ? `Low Paper Alert (< ${paperTrayStatus.alertThresholdPercent}%)`
                        : `${paperTrayStatus.remainingPercent}% Paper Remaining`}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Live paper usage calculated from printed customer jobs against total papers kept in printer
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 sm:gap-6">
                <div className="text-left sm:text-right">
                  <span className="text-[10px] font-mono font-bold uppercase text-slate-400 block">
                    Papers Kept
                  </span>
                  <span className="text-base font-extrabold font-mono text-slate-900 tabular-nums">
                    {totalPapersKept}
                  </span>
                </div>

                <div className="text-left sm:text-right">
                  <span className="text-[10px] font-mono font-bold uppercase text-blue-600 block">
                    Papers Printed
                  </span>
                  <span className="text-base font-extrabold font-mono text-blue-600 tabular-nums">
                    {totalPapersPrinted}
                  </span>
                </div>

                <div className="text-left sm:text-right">
                  <span className="text-[10px] font-mono font-bold uppercase text-emerald-600 block">
                    Papers Left
                  </span>
                  <span
                    className={`text-base font-extrabold font-mono tabular-nums ${
                      paperTrayStatus.isLowPaperAlert ? 'text-red-600' : 'text-emerald-600'
                    }`}
                  >
                    {totalPapersLeft}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setActivePortalTab('settings')}
                  className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition-colors cursor-pointer"
                >
                  Update Paper Count →
                </button>
              </div>
            </div>

            {/* Visual Progress Bar showing Papers Printed vs Papers Left */}
            <div className="space-y-1.5">
              <div className="w-full h-3.5 bg-slate-100 rounded-full overflow-hidden flex border border-slate-200/80">
                <div
                  className="h-full bg-blue-600 transition-all duration-300"
                  style={{ width: `${papersPrintedPercent}%` }}
                  title={`Papers Printed: ${totalPapersPrinted} (${papersPrintedPercent}%)`}
                />
                <div
                  className={`h-full transition-all duration-300 ${
                    paperTrayStatus.isLowPaperAlert
                      ? 'bg-red-500'
                      : paperTrayStatus.remainingPercent <= 25
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
                  }`}
                  style={{ width: `${papersLeftPercent}%` }}
                  title={`Papers Left: ${totalPapersLeft} (${papersLeftPercent}%)`}
                />
              </div>

              <div className="flex items-center justify-between text-[11px] font-mono text-slate-600">
                <div className="flex items-center gap-2">
                  <span className="inline-block w-2.5 h-2.5 rounded-xs bg-blue-600" />
                  <span>
                    Printed: <strong>{totalPapersPrinted}</strong> sheets ({papersPrintedPercent}%)
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-block w-2.5 h-2.5 rounded-xs ${
                      paperTrayStatus.isLowPaperAlert
                        ? 'bg-red-500'
                        : paperTrayStatus.remainingPercent <= 25
                        ? 'bg-amber-500'
                        : 'bg-emerald-500'
                    }`}
                  />
                  <span>
                    Left in Printer: <strong>{totalPapersLeft}</strong> sheets ({papersLeftPercent}%)
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Dashboard Split: Active Queue Preview + Connected Printers */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Recent Live Queue */}
            <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 font-display">
                  Incoming Live Queue ({liveQueueJobs.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setActivePortalTab('live_queue')}
                  className="text-xs font-bold text-blue-600 hover:underline cursor-pointer"
                >
                  Open Full Queue →
                </button>
              </div>
              <div className="divide-y divide-slate-100">
                {liveQueueJobs.slice(0, 4).map((job) => (
                  <div
                    key={job.id}
                    className="p-4 flex items-center justify-between gap-4 hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-xs px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 tabular-nums">
                          {job.pickupCode || job.id}
                        </span>
                        <span className="font-bold text-xs text-slate-900 truncate">
                          {job.fileName}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono mt-1 flex flex-wrap items-center gap-1.5">
                        <span>
                          {job.options.effectivePages}p × {job.options.copies}c •{' '}
                          {job.options.colorMode.toUpperCase()} •{' '}
                          {job.assignedPrinterName || 'Auto-Assigned Printer'}
                        </span>
                        {job.includeCoverSlip && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
                            + Cover slip
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono font-bold text-xs text-emerald-700 tabular-nums">
                        {formatCurrency(job.pricing.total, pricingConfig.currencySymbol)}
                      </span>
                      {job.heldForSpecialPaper ? (
                        <button
                          type="button"
                          onClick={() => {
                            sendJobToPrinter(job.id);
                            void releaseOrRetryAgentJob(job.id);
                          }}
                          className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold rounded-lg cursor-pointer"
                        >
                          Paper loaded — Print now
                        </button>
                      ) : job.payment.status !== 'paid' ? (
                        <button
                          type="button"
                          onClick={() => markJobPaidAndPrint(job.id, 'counter')}
                          className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold rounded-lg cursor-pointer"
                        >
                          Mark as Paid
                        </button>
                      ) : (
                        <span className="px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-700">
                          Paid • Sent to Printer
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => cancelJob(job.id)}
                        className="w-7 h-7 inline-flex items-center justify-center rounded-lg bg-red-50 hover:bg-red-600 text-red-600 hover:text-white border border-red-200 font-bold text-xs transition-colors cursor-pointer"
                        title="Delete from Live Queue without printing"
                      >
                        <X className="w-3.5 h-3.5 stroke-[2.5]" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Connected System Printers Summary + Counter Alerts */}
            <div className="lg:col-span-5 space-y-6">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 font-display">
                      Connected System Printers
                    </h2>
                    <p className="text-xs text-slate-500">
                      Automatically linked to this shop computer
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActivePortalTab('printers')}
                    className="text-xs font-bold text-blue-600 hover:underline cursor-pointer"
                  >
                    Manage →
                  </button>
                </div>

                <div className="space-y-2.5">
                  {physicalPrinters.length === 0 ? (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500 text-center">
                      No physical printers detected yet. Open the <strong>Printers</strong> tab and click <strong>Refresh Printers</strong>.
                    </div>
                  ) : (
                    physicalPrinters.map((prn) => (
                      <div
                        key={prn.id}
                        className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">{prn.name}</div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {prn.connectionType} •{' '}
                            {prn.isDefaultColor && prn.isDefaultBw
                              ? 'Main B&W + Colour'
                              : prn.isDefaultColor
                              ? 'Colour Printer'
                              : prn.isDefaultBw
                              ? 'Main Printer (B&W)'
                              : 'Standby'}
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase border shrink-0 ${
                            prn.status === 'connected'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}
                        >
                          {prn.status === 'connected' ? 'ONLINE' : 'OFFLINE'}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Windows Agent Pairing Card (Enter 6-Digit Pairing Code + Connect Agent) */}
              <AgentPairing
                compact
                onOpenAgentTab={() => setActivePortalTab('desktop_app')}
              />

              {/* Counter alerts card (Ding on new job, Offline PC Pop-up) */}
              <CounterAlertsCard />
            </div>
          </div>

          {/* Recent Activity (Last eight jobs at this counter) */}
          <RecentActivityCard />
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: LIVE QUEUE                                                   */}
      {/* =================================================================== */}
      {activePortalTab === 'live_queue' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="text-lg font-bold text-slate-900 font-display">
                Live Customer Print Queue ({liveQueueJobs.length})
              </h1>
              <p className="text-xs text-slate-500">
                Real-time jobs paid by customers via the outside QR code and routed to your shop printers
              </p>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search collection code or file..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:outline-hidden focus:border-blue-600"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500 bg-slate-50">
                  <th className="py-3 px-4">Collection Code</th>
                  <th className="py-3 px-4">Document</th>
                  <th className="py-3 px-4">Specs</th>
                  <th className="py-3 px-4">Connected Printer</th>
                  <th className="py-3 px-4">UPI Payment</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {liveQueueJobs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-500">
                      No active print jobs in the queue right now.
                    </td>
                  </tr>
                ) : (
                  liveQueueJobs
                    .filter((j) => {
                      const q = searchQuery.toLowerCase().trim();
                      return (
                        !q ||
                        j.id.toLowerCase().includes(q) ||
                        (j.pickupCode && j.pickupCode.toLowerCase().includes(q)) ||
                        j.fileName.toLowerCase().includes(q)
                      );
                    })
                    .map((job) => (
                      <tr key={job.id} className="hover:bg-slate-50/80">
                        <td className="py-4 px-4 align-top whitespace-nowrap">
                          <span className="font-mono font-extrabold text-sm text-blue-700 bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200 tabular-nums">
                            {job.pickupCode || job.id}
                          </span>
                        </td>

                        <td className="py-4 px-4 align-top max-w-[200px]">
                          <div className="font-bold text-slate-900 truncate" title={job.fileName}>
                            {job.fileName}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                            {(job.fileSize / 1024).toFixed(0)} KB •{' '}
                            {new Date(job.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </div>
                        </td>

                        <td className="py-4 px-4 align-top whitespace-nowrap font-mono text-[11px] text-slate-700 tabular-nums">
                          <div>
                            {job.options.colorMode.toUpperCase()} •{' '}
                            {job.options.paperSize.toUpperCase()} •{' '}
                            {job.options.sides === 'duplex' ? '2-Sided' : '1-Sided'}
                          </div>
                          <div className="text-slate-400">
                            {job.options.effectivePages} pages × {job.options.copies} copies
                          </div>
                        </td>

                        <td className="py-4 px-4 align-top whitespace-nowrap">
                          <div className="text-xs font-semibold text-slate-800">
                            {job.assignedPrinterName || printers[0]?.name || 'Default Windows Printer'}
                          </div>
                          {job.agentState ? (
                            <div className="mt-1 space-y-1">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase border ${
                                  job.agentState === 'COMPLETED'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : job.agentState === 'FAILED' ||
                                      job.agentState === 'NEEDS_ATTENTION'
                                    ? 'bg-red-50 text-red-700 border-red-200'
                                    : 'bg-blue-50 text-blue-700 border-blue-200'
                                }`}
                              >
                                {job.agentState}
                              </span>
                              {job.agentErrorMessage && (
                                <div className="text-[10px] text-red-600 font-medium max-w-[220px] whitespace-normal">
                                  {job.agentErrorMessage}
                                </div>
                              )}
                              {(job.agentState === 'FAILED' ||
                                job.agentState === 'NEEDS_ATTENTION') && (
                                <button
                                  type="button"
                                  onClick={() => void releaseOrRetryAgentJob(job.id)}
                                  className="block text-[10px] font-bold text-blue-600 hover:underline cursor-pointer"
                                >
                                  Retry on Windows Agent →
                                </button>
                              )}
                            </div>
                          ) : job.payment.status === 'paid' ? (
                            <span className="inline-block text-[11px] font-bold text-emerald-600 mt-0.5">
                              Sent Directly to Printer
                            </span>
                          ) : (
                            <span className="inline-block text-[11px] font-semibold text-amber-600 mt-0.5">
                              Waiting for Payment
                            </span>
                          )}
                        </td>

                        <td className="py-4 px-4 align-top whitespace-nowrap">
                          <div className="font-mono font-bold text-slate-900 tabular-nums">
                            {formatCurrency(job.pricing.total, pricingConfig.currencySymbol)}
                          </div>
                          {job.payment.status === 'paid' ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200 mt-1">
                              <CheckCircle2 className="w-3 h-3" />
                              {job.payment.method === 'counter'
                                ? 'PAID (CASH)'
                                : `PAID (${(job.payment.upiApp || 'UPI').toUpperCase()})`}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 mt-1">
                              PENDING (CASH / UPI)
                            </span>
                          )}
                        </td>

                        <td className="py-4 px-4 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            {job.heldForSpecialPaper ? (
                              <button
                                type="button"
                                onClick={() => {
                                  sendJobToPrinter(job.id);
                                  void releaseOrRetryAgentJob(job.id);
                                }}
                                className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-bold text-[11px] rounded-lg transition-colors cursor-pointer shadow-2xs"
                                title="Special paper loaded — release job to printer now"
                              >
                                Paper loaded — Print now
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => markJobPaidAndPrint(job.id, 'counter')}
                                className={`px-3 py-1.5 font-bold text-[11px] rounded-lg transition-colors cursor-pointer ${
                                  job.payment.status === 'paid'
                                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-300 hover:bg-emerald-200'
                                    : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs'
                                }`}
                                title="Mark as Paid and send directly to printer"
                              >
                                Mark as Paid
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => cancelJob(job.id)}
                              className="w-7 h-7 inline-flex items-center justify-center rounded-lg bg-red-50 hover:bg-red-600 text-red-600 hover:text-white border border-red-200 font-extrabold text-xs transition-colors cursor-pointer"
                              title="Delete document from Live Queue without printing"
                            >
                              <X className="w-4 h-4 stroke-[2.5]" />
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

      {/* =================================================================== */}
      {/* TAB 3: HISTORY                                                      */}
      {/* =================================================================== */}
      {activePortalTab === 'history' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-lg font-bold text-slate-900 font-display">
                Completed Print History ({completedHistoryJobs.length})
              </h1>
              <p className="text-xs text-slate-500">
                Archive of all collected customer print jobs and UPI settlements
              </p>
            </div>
            <div className="text-xs font-mono font-bold text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-200 tabular-nums">
              Total Collected Revenue:{' '}
              {formatCurrency(totalRevenue, pricingConfig.currencySymbol)}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500 bg-slate-50">
                  <th className="py-3 px-4">Collection Code</th>
                  <th className="py-3 px-4">Document</th>
                  <th className="py-3 px-4">Specs</th>
                  <th className="py-3 px-4">Amount Paid</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {completedHistoryJobs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-500">
                      No completed print jobs yet.
                    </td>
                  </tr>
                ) : (
                  completedHistoryJobs.map((job) => (
                    <tr key={job.id} className="hover:bg-slate-50">
                      <td className="py-3.5 px-4 font-mono font-bold text-slate-700 tabular-nums">
                        {job.pickupCode || job.id}
                      </td>
                      <td className="py-3.5 px-4 font-semibold text-slate-900">
                        {job.fileName}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-600 tabular-nums">
                        {job.options.effectivePages}p × {job.options.copies}c •{' '}
                        {job.options.colorMode.toUpperCase()} •{' '}
                        {job.options.paperSize.toUpperCase()}
                      </td>
                      <td className="py-3.5 px-4 font-mono font-bold text-emerald-700 tabular-nums">
                        {formatCurrency(job.pricing.total, pricingConfig.currencySymbol)}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => cancelJob(job.id)}
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg cursor-pointer"
                          title="Delete record"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 4: PRINTERS (PHYSICAL WINDOWS PRINTERS & SPOOLER MANAGEMENT)    */}
      {/* =================================================================== */}
      {activePortalTab === 'printers' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <span className="text-xs font-mono uppercase tracking-wider text-emerald-700 font-bold block">
                Automatic Hardware &amp; Windows Spooler Synchronization
              </span>
              <h1 className="text-xl font-bold text-slate-900 font-display mt-0.5">
                Connected Physical Shop Printers ({physicalPrinters.length})
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Automatically detects physical USB, Wi-Fi, Ethernet/LAN &amp; Shared Network printers from your Windows Agent (virtual PDF/XPS/OneNote/Fax printers are automatically excluded).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={isRefreshingPrinters}
                onClick={() => void handleRefreshPrinters()}
                data-testid="refresh-printers-btn"
                className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-bold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw
                  className={`w-4 h-4 ${isRefreshingPrinters ? 'animate-spin' : ''}`}
                />
                <span>
                  {isRefreshingPrinters ? 'Scanning Windows...' : 'Refresh Printers'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowAddPrinterForm((prev) => !prev)}
                className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{showAddPrinterForm ? 'Close Add Printer' : 'Add Printer'}</span>
              </button>
            </div>
          </div>

          {/* Printer Synchronization / Test Print Feedback Banner */}
          {printerActionFeedback && (
            <div
              role="alert"
              className={`p-4 rounded-xl border text-xs font-medium flex items-center justify-between gap-3 ${
                printerActionFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              <div className="flex items-center gap-2.5">
                {printerActionFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                )}
                <span>{printerActionFeedback.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setPrinterActionFeedback(null)}
                className="text-xs font-bold opacity-70 hover:opacity-100 cursor-pointer"
              >
                ✕
              </button>
            </div>
          )}

          {/* Manual Add Printer Form Panel */}
          {showAddPrinterForm && (
            <form
              onSubmit={handleAddPrinterSubmit}
              className="bg-white rounded-2xl border border-emerald-200 p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-mono uppercase tracking-wider text-emerald-700 font-bold">
                    Manual Physical Hardware Registration
                  </span>
                  <h2 className="text-base font-bold text-slate-900 font-display">
                    Add a Physical Printer to Your Shop PC
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddPrinterForm(false)}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
              </div>

              {/* Quick Preset Chips */}
              <div className="space-y-1.5">
                <span className="text-[11px] font-semibold text-slate-500 block">
                  Quick Fill Physical Hardware Printers:
                </span>
                <div className="flex flex-wrap gap-2">
                  {[
                    {
                      label: 'Samsung SCX-3200 Series',
                      conn: 'USB (System Spooler)' as PrinterConnectionType,
                      color: false,
                      duplex: false,
                    },
                    {
                      label: 'HP LaserJet Tank 2606sdw',
                      conn: 'USB (System Spooler)' as PrinterConnectionType,
                      color: false,
                      duplex: true,
                    },
                    {
                      label: 'Canon PIXMA G3010 Ink Tank',
                      conn: 'Wi-Fi / LAN (IPP)' as PrinterConnectionType,
                      color: true,
                      duplex: false,
                    },
                    {
                      label: 'Epson EcoTank L3250 Wi-Fi',
                      conn: 'Wi-Fi / LAN (IPP)' as PrinterConnectionType,
                      color: true,
                      duplex: false,
                    },
                    {
                      label: 'Brother HL-L2321D Laser',
                      conn: 'USB (System Spooler)' as PrinterConnectionType,
                      color: false,
                      duplex: true,
                    },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setNewPrinterName(preset.label);
                        setNewPrinterConnection(preset.conn);
                        setNewPrinterColor(preset.color);
                        setNewPrinterDuplex(preset.duplex);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium transition-colors cursor-pointer"
                    >
                      + {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                    Exact Windows Printer Name
                  </label>
                  <input
                    type="text"
                    required
                    value={newPrinterName}
                    onChange={(e) => setNewPrinterName(e.target.value)}
                    placeholder="e.g., HP LaserJet M1005 MFP"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:bg-white focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                    Connection Type
                  </label>
                  <select
                    value={newPrinterConnection}
                    onChange={(e) =>
                      setNewPrinterConnection(e.target.value as PrinterConnectionType)
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:bg-white focus:outline-none focus:border-blue-600"
                  >
                    <option value="USB (System Spooler)">USB (System Spooler)</option>
                    <option value="Wi-Fi / LAN (IPP)">Wi-Fi / LAN (IPP)</option>
                    <option value="Ethernet / LAN">Ethernet / LAN</option>
                    <option value="Shared Network">Shared Network</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                    Color Capability
                  </label>
                  <select
                    value={newPrinterColor ? 'color' : 'bw'}
                    onChange={(e) => setNewPrinterColor(e.target.value === 'color')}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:bg-white focus:outline-none focus:border-blue-600"
                  >
                    <option value="bw">Black &amp; White (B&amp;W Laser/Ink)</option>
                    <option value="color">Colour + Black &amp; White</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100">
                <div className="flex flex-wrap items-center gap-5">
                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newPrinterDuplex}
                      onChange={(e) => setNewPrinterDuplex(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>Supports Auto-Duplex (Double-Sided)</span>
                  </label>

                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newPrinterSupportsA3}
                      onChange={(e) => setNewPrinterSupportsA3(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>Supports A3 Paper Size</span>
                  </label>
                </div>

                <button
                  type="submit"
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl transition-colors flex items-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Physical Printer</span>
                </button>
              </div>
            </form>
          )}

          {/* Auto-Print Toggle Strip */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Auto-Spool Paid Customer Jobs to Connected Printers
              </h2>
              <p className="text-xs text-slate-500">
                When enabled, as soon as a customer completes UPI payment on their phone, the PDF automatically spools to your selected Main (B&amp;W) or Colour printer.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                handleSettingUpdate('autoPrintPaidJobs', !shopSettings.autoPrintPaidJobs)
              }
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                shopSettings.autoPrintPaidJobs
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-200 text-slate-700'
              }`}
            >
              {shopSettings.autoPrintPaidJobs ? 'Auto-Print: ON' : 'Auto-Print: OFF'}
            </button>
          </div>

          {/* Physical Printer Cards */}
          {physicalPrinters.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-3">
              <Printer className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-bold text-slate-800">
                No Physical Windows Printers Detected Yet
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Start the <strong>PrintXpress Windows Agent</strong> on your counter PC with a USB, Wi-Fi, Ethernet/LAN, or Shared Network printer connected and click <strong>Refresh Printers</strong>. Virtual printers (Microsoft Print to PDF, XPS, OneNote, Fax) are automatically hidden.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  disabled={isRefreshingPrinters}
                  onClick={() => void handleRefreshPrinters()}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-bold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isRefreshingPrinters ? 'animate-spin' : ''}`}
                  />
                  <span>
                    {isRefreshingPrinters ? 'Scanning Windows...' : 'Refresh Printers'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddPrinterForm(true)}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Printer Manually</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {physicalPrinters.map((printer) => {
                const isOnline = printer.status === 'connected';
                const driverLabel = printer.driverName || printer.model || printer.name;
                const isTestingThisPrinter = testingPrinterId === printer.id;

                return (
                  <div
                    key={printer.id}
                    className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col justify-between space-y-4"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 border border-blue-200 flex items-center justify-center shrink-0">
                          {printer.connectionType.includes('USB') ? (
                            <Usb className="w-5 h-5" />
                          ) : printer.connectionType.includes('Wi-Fi') ||
                            printer.connectionType.includes('LAN') ||
                            printer.connectionType.includes('Network') ? (
                            <Wifi className="w-5 h-5" />
                          ) : (
                            <Printer className="w-5 h-5" />
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => togglePrinterStatus(printer.id)}
                            className={`px-2.5 py-0.5 rounded-md text-[10px] font-mono font-bold uppercase border cursor-pointer transition-colors ${
                              !isOnline
                                ? 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                            }`}
                            title="Online / Offline status"
                          >
                            {isOnline ? 'ONLINE' : 'OFFLINE'}
                          </button>
                          <button
                            type="button"
                            onClick={() => removePrinter(printer.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                            title="Disconnect / Remove Printer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="text-sm font-bold text-slate-900">{printer.name}</h3>
                          {(printer.computerName ||
                            agentDevices.find((d) => d.deviceId === printer.agentDeviceId)
                              ?.computerName) && (
                            <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-mono font-semibold">
                              {printer.computerName ||
                                agentDevices.find((d) => d.deviceId === printer.agentDeviceId)
                                  ?.computerName}
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 space-y-1 text-xs text-slate-600 font-mono">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-400">Connection:</span>
                            <span className="font-semibold text-slate-800 text-right">
                              {printer.connectionType}
                              {printer.portName ? ` (${printer.portName})` : ''}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-400">Driver:</span>
                            <span
                              className="font-semibold text-slate-700 truncate max-w-[180px] text-right"
                              title={driverLabel}
                            >
                              {driverLabel}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-400">Status:</span>
                            <span
                              className={`font-bold ${
                                isOnline ? 'text-emerald-700' : 'text-amber-700'
                              }`}
                            >
                              {isOnline ? 'Online & Ready' : 'Offline'}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                          {printer.supportsColor ? 'Colour + B&W' : 'B&W Laser/Ink'}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                          {printer.supportsDuplex ? 'Auto-Duplex' : 'Single-Sided'}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 uppercase font-mono">
                          {printer.paperSizes.join(', ')}
                        </span>
                      </div>

                      <div className="pt-1 text-[11px] font-mono text-slate-500 tabular-nums">
                        Jobs printed today:{' '}
                        <strong className="text-slate-800">{printer.jobsPrintedToday}</strong>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-100 space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void handleSelectPrinterRoleFromTab(printer.id, printer.name, 'bw')
                          }
                          className={`py-2 px-2.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                            printer.isDefaultBw
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {printer.isDefaultBw ? '✓ Main Printer (B&W)' : 'Set Main Printer'}
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            void handleSelectPrinterRoleFromTab(
                              printer.id,
                              printer.name,
                              'color'
                            )
                          }
                          className={`py-2 px-2.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                            printer.isDefaultColor
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {printer.isDefaultColor ? '✓ Colour Printer' : 'Set Colour Printer'}
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={testingPrinterId !== null}
                        onClick={() => void handlePrinterCardTestPrint(printer)}
                        data-testid={`test-print-card-${printer.id}`}
                        className="w-full py-2 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-900 font-bold text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        {isTestingThisPrinter ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>Sending to Windows Spooler...</span>
                          </>
                        ) : (
                          <>
                            <Printer className="w-3.5 h-3.5" />
                            <span>Test Print on {printer.name}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 4B: DESKTOP APP (WINDOWS PRINT AGENT DASHBOARD)                 */}
      {/* =================================================================== */}
      {activePortalTab === 'desktop_app' && <DesktopAppDashboard />}

      {/* =================================================================== */}
      {/* TAB 5: QR CODE DISPLAY (PLACED OUTSIDE THE SHOP)                    */}
      {/* =================================================================== */}
      {activePortalTab === 'qr_display' && (
        <div className="max-w-lg mx-auto">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 text-center space-y-5">
            <div className="space-y-1">
              <span className="text-xs font-mono uppercase tracking-widest text-blue-600 font-bold">
                Place Outside Your Shop
              </span>
              <h1 className="text-2xl font-extrabold text-slate-900 font-display">
                {shopSettings.shopName}
              </h1>
              <p className="text-xs text-slate-500">
                Scan with your phone camera to upload documents, pay via UPI & collect prints at the desk
              </p>
            </div>

            <div
              onClick={() => {
                setUploadFlowMode('customer_qr');
                setCurrentView('upload_config');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="flex justify-center py-2 cursor-pointer"
              title="Click or scan to open Customer Mobile QR Print Portal"
            >
              <QRCodeSVG
                value={liveShopUploadUrl}
                size={240}
                showBrandBadge={true}
                engine={qrEngine}
              />
            </div>

            <div className="text-[11px] font-mono text-slate-400 truncate max-w-sm mx-auto">
              {cleanDisplayUrl}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 6: SETTINGS (CLEAN 2-COLUMN LAYOUT WITH SINGLE SAVE BUTTON)     */}
      {/* =================================================================== */}
      {activePortalTab === 'settings' && (
        <form
          onSubmit={handleSaveAllSettings}
          className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
        >
          {/* LEFT COLUMN: SHOP DETAILS, PAPER STOCK & UPI QR */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-6 space-y-6">
            <div className="border-b border-slate-100 pb-4">
              <h1 className="text-base font-bold text-slate-900 font-display">
                Shop Profile &amp; Payment Setup
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Manage your counter details, paper tray count, and customer UPI QR code.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Shop Name
                </label>
                <input
                  type="text"
                  value={shopSettings.shopName}
                  onChange={(e) => handleSettingUpdate('shopName', e.target.value)}
                  className="w-full px-3.5 py-2.5 text-xs text-slate-900 bg-slate-50/60 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:border-blue-600 transition-colors"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Merchant UPI ID
                </label>
                <input
                  type="text"
                  value={shopSettings.upiId}
                  onChange={(e) => handleSettingUpdate('upiId', e.target.value)}
                  placeholder="yourshop@upi"
                  className="w-full px-3.5 py-2.5 text-xs font-mono text-slate-900 bg-slate-50/60 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:border-blue-600 transition-colors"
                />
              </div>

              <div className="pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-700">
                    Paper Tray Capacity (Sheets Loaded)
                  </label>
                  <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                     Printed: <strong>{totalPapersPrinted}</strong> · Left:{' '}
                    <strong className="text-emerald-700">{totalPapersLeft}</strong>
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={totalPapersKept}
                    onChange={(e) =>
                      handleSettingUpdate(
                        'totalPapersLoaded',
                        Math.max(0, parseInt(e.target.value, 10) || 0)
                      )
                    }
                    placeholder="500"
                    className="flex-1 px-3.5 py-2 text-xs font-mono text-slate-900 bg-slate-50/60 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:border-blue-600 tabular-nums"
                  />
                  {[250, 500, 1000].map((presetSheets) => (
                    <button
                      key={presetSheets}
                      type="button"
                      onClick={() => handleSettingUpdate('totalPapersLoaded', presetSheets)}
                      className={`px-3 py-2 rounded-xl text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                        totalPapersKept === presetSheets
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {presetSheets}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <label className="block text-xs font-semibold text-slate-700 mb-2">
                  Shop Payment UPI QR Image
                </label>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-4">
                  {shopSettings.paymentQrDataUrl ? (
                    <div className="p-1.5 bg-white rounded-lg border border-slate-200 shrink-0">
                      <img
                        src={shopSettings.paymentQrDataUrl}
                        alt="Shop UPI QR"
                        className="w-20 h-20 object-contain rounded"
                      />
                    </div>
                  ) : (
                    <div className="w-20 h-20 rounded-lg bg-white border border-dashed border-slate-300 flex flex-col items-center justify-center text-slate-400 shrink-0">
                      <QrCode className="w-6 h-6 text-slate-400" />
                    </div>
                  )}

                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="text-xs font-semibold text-slate-800 truncate">
                      {shopSettings.paymentQrDataUrl
                        ? shopSettings.paymentQrFileName || 'Custom UPI QR Active'
                        : 'Upload Shop UPI QR Code'}
                    </div>
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      Shown to customers at checkout for direct UPI payments.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{shopSettings.paymentQrDataUrl ? 'Replace QR' : 'Upload QR'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleShopPaymentQrUpload}
                          className="hidden"
                        />
                      </label>
                      {shopSettings.paymentQrDataUrl && (
                        <button
                          type="button"
                          onClick={handleRemoveShopPaymentQr}
                          className="px-2.5 py-1.5 bg-white hover:bg-red-50 text-red-600 border border-slate-200 text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-4">
              <span className="text-[11px] text-slate-500">
                Applies immediately to customer QR uploads.
              </span>
              <button
                type="submit"
                disabled={saveBtnState === 'saving'}
                className={`px-5 py-2.5 font-bold text-xs rounded-xl flex items-center gap-2 cursor-pointer shrink-0 transition-all duration-300 transform ${
                  saveBtnState === 'saved'
                    ? 'bg-emerald-600 text-white scale-105 shadow-md shadow-emerald-600/25 ring-4 ring-emerald-500/20'
                    : saveBtnState === 'saving'
                    ? 'bg-blue-700 text-white scale-95 opacity-90'
                    : 'bg-blue-600 hover:bg-blue-700 hover:-translate-y-0.5 active:translate-y-0 active:scale-95 text-white shadow-xs hover:shadow-md'
                }`}
              >
                {saveBtnState === 'saving' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : saveBtnState === 'saved' ? (
                  <>
                    <Check className="w-4 h-4 animate-bounce" />
                    <span>Saved Settings!</span>
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Save Settings</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* RIGHT COLUMN: PRINT RATES & PAPER PRICING */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-6 space-y-6">
            <div className="border-b border-slate-100 pb-4">
              <h2 className="text-base font-bold text-slate-900 font-display">
                Print Option Rates
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Set per-page pricing and toggle print options ON or OFF for A4, A3, and paper thickness surcharges.
              </p>
            </div>

            {/* A4 & A3 Per-Page Rates */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* A4 Column */}
              <div className="space-y-3">
                {(() => {
                  const a4Keys = ['a4_bw_single', 'a4_bw_double', 'a4_color_single', 'a4_color_double'];
                  const isA4GroupOn = a4Keys.some((k) => isRateOptionEnabled(k));
                  return (
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                      <div>
                        <span className="text-xs font-bold text-slate-800">A4 Paper Rates</span>
                        <span className="text-[11px] font-mono text-slate-400 ml-2">210 × 297 mm</span>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isA4GroupOn}
                        onClick={() => handleToggleRateGroup(a4Keys, !isA4GroupOn)}
                        title={isA4GroupOn ? 'Disable all A4 rates' : 'Enable all A4 rates'}
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                          isA4GroupOn ? 'bg-blue-600' : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                            isA4GroupOn ? 'translate-x-4.5' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>
                  );
                })()}

                {[
                  { key: 'a4_bw_single' as const, label: 'A4 B/W · Single-Sided' },
                  { key: 'a4_bw_double' as const, label: 'A4 B/W · Double-Sided' },
                  { key: 'a4_color_single' as const, label: 'A4 Color · Single-Sided' },
                  { key: 'a4_color_double' as const, label: 'A4 Color · Double-Sided' },
                ].map((item) => {
                  const isEnabled = isRateOptionEnabled(item.key);
                  return (
                    <div
                      key={item.key}
                      className={`flex items-center justify-between gap-2.5 p-2.5 rounded-xl border transition-all ${
                        isEnabled
                          ? 'bg-slate-50/70 border-slate-200/80'
                          : 'bg-slate-100/60 border-slate-200/50 opacity-60'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isEnabled}
                          onClick={() => handleToggleRateOption(item.key)}
                          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                            isEnabled ? 'bg-blue-600' : 'bg-slate-300'
                          }`}
                          title={isEnabled ? 'Turn OFF this print option' : 'Turn ON this print option'}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                              isEnabled ? 'translate-x-4.5' : 'translate-x-0.5'
                            }`}
                          />
                        </button>
                        <label
                          onClick={() => handleToggleRateOption(item.key)}
                          className={`text-xs font-medium truncate cursor-pointer select-none ${
                            isEnabled ? 'text-slate-700' : 'text-slate-400 line-through'
                          }`}
                        >
                          {item.label}
                        </label>
                      </div>

                      <div className="relative w-24 shrink-0">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400">
                          ₹
                        </span>
                        <input
                          type="number"
                          step="0.5"
                          min="0.5"
                          disabled={!isEnabled}
                          value={pricingConfig.sheetRates[item.key]}
                          onChange={(e) => handleSheetRateUpdate(item.key, e.target.value)}
                          className="w-full pl-6 pr-9 py-1.5 text-xs font-mono font-bold text-slate-900 bg-white disabled:bg-slate-100 disabled:text-slate-400 border border-slate-200 rounded-lg focus:outline-hidden focus:border-blue-600 tabular-nums"
                        />
                        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-mono text-slate-400">
                          /pg
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* A3 Column */}
              <div className="space-y-3">
                {(() => {
                  const a3Keys = ['a3_bw_single', 'a3_bw_double', 'a3_color_single', 'a3_color_double'];
                  const isA3GroupOn = a3Keys.some((k) => isRateOptionEnabled(k));
                  return (
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                      <div>
                        <span className="text-xs font-bold text-slate-800">A3 Paper Rates</span>
                        <span className="text-[11px] font-mono text-slate-400 ml-2">297 × 420 mm</span>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isA3GroupOn}
                        onClick={() => handleToggleRateGroup(a3Keys, !isA3GroupOn)}
                        title={isA3GroupOn ? 'Disable all A3 rates' : 'Enable all A3 rates'}
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                          isA3GroupOn ? 'bg-blue-600' : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                            isA3GroupOn ? 'translate-x-4.5' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>
                  );
                })()}

                {[
                  { key: 'a3_bw_single' as const, label: 'A3 B/W · Single-Sided' },
                  { key: 'a3_bw_double' as const, label: 'A3 B/W · Double-Sided' },
                  { key: 'a3_color_single' as const, label: 'A3 Color · Single-Sided' },
                  { key: 'a3_color_double' as const, label: 'A3 Color · Double-Sided' },
                ].map((item) => {
                  const isEnabled = isRateOptionEnabled(item.key);
                  return (
                    <div
                      key={item.key}
                      className={`flex items-center justify-between gap-2.5 p-2.5 rounded-xl border transition-all ${
                        isEnabled
                          ? 'bg-slate-50/70 border-slate-200/80'
                          : 'bg-slate-100/60 border-slate-200/50 opacity-60'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isEnabled}
                          onClick={() => handleToggleRateOption(item.key)}
                          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                            isEnabled ? 'bg-blue-600' : 'bg-slate-300'
                          }`}
                          title={isEnabled ? 'Turn OFF this print option' : 'Turn ON this print option'}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                              isEnabled ? 'translate-x-4.5' : 'translate-x-0.5'
                            }`}
                          />
                        </button>
                        <label
                          onClick={() => handleToggleRateOption(item.key)}
                          className={`text-xs font-medium truncate cursor-pointer select-none ${
                            isEnabled ? 'text-slate-700' : 'text-slate-400 line-through'
                          }`}
                        >
                          {item.label}
                        </label>
                      </div>

                      <div className="relative w-24 shrink-0">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400">
                          ₹
                        </span>
                        <input
                          type="number"
                          step="0.5"
                          min="0.5"
                          disabled={!isEnabled}
                          value={pricingConfig.sheetRates[item.key]}
                          onChange={(e) => handleSheetRateUpdate(item.key, e.target.value)}
                          className="w-full pl-6 pr-9 py-1.5 text-xs font-mono font-bold text-slate-900 bg-white disabled:bg-slate-100 disabled:text-slate-400 border border-slate-200 rounded-lg focus:outline-hidden focus:border-blue-600 tabular-nums"
                        />
                        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-mono text-slate-400">
                          /pg
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Paper Thickness / Media Surcharges */}
            <div className="pt-4 border-t border-slate-100 space-y-3">
              {(() => {
                const gsmKeys = ['75gsm', '100gsm', '180gsm_glossy'];
                const isGsmGroupOn = gsmKeys.some((k) => isRateOptionEnabled(k));
                return (
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-bold text-slate-800">
                        Paper Thickness Surcharges (Extra ₹ / Sheet)
                      </span>
                      <span className="text-[11px] text-slate-400 ml-2">Added per physical sheet</span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isGsmGroupOn}
                      onClick={() => handleToggleRateGroup(gsmKeys, !isGsmGroupOn)}
                      title={isGsmGroupOn ? 'Disable paper thickness options' : 'Enable paper thickness options'}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                        isGsmGroupOn ? 'bg-blue-600' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                          isGsmGroupOn ? 'translate-x-4.5' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  { key: '75gsm' as const, label: '75 GSM Standard', step: '0.5' },
                  { key: '100gsm' as const, label: '100 GSM Bond', step: '0.5' },
                  { key: '180gsm_glossy' as const, label: '180 GSM Glossy', step: '1' },
                ].map((gsm) => {
                  const isEnabled = isRateOptionEnabled(gsm.key);
                  return (
                    <div
                      key={gsm.key}
                      className={`p-3 rounded-xl border space-y-2 transition-all ${
                        isEnabled
                          ? 'bg-slate-50/70 border-slate-200/80'
                          : 'bg-slate-100/60 border-slate-200/50 opacity-60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label
                          onClick={() => handleToggleRateOption(gsm.key)}
                          className={`text-xs font-medium truncate cursor-pointer select-none ${
                            isEnabled ? 'text-slate-700' : 'text-slate-400 line-through'
                          }`}
                        >
                          {gsm.label}
                        </label>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isEnabled}
                          onClick={() => handleToggleRateOption(gsm.key)}
                          className={`relative inline-flex h-4.5 w-8 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                            isEnabled ? 'bg-blue-600' : 'bg-slate-300'
                          }`}
                          title={isEnabled ? 'Turn OFF this paper option' : 'Turn ON this paper option'}
                        >
                          <span
                            className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-xs transition-transform ${
                              isEnabled ? 'translate-x-4' : 'translate-x-0.5'
                            }`}
                          />
                        </button>
                      </div>
                      <div className="relative">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400">
                          +₹
                        </span>
                        <input
                          type="number"
                          step={gsm.step}
                          min="0"
                          disabled={!isEnabled}
                          value={pricingConfig.paperSurcharges[gsm.key]}
                          onChange={(e) => handlePaperSurchargeUpdate(gsm.key, e.target.value)}
                          className="w-full pl-8 pr-3 py-1.5 text-xs font-mono font-bold text-slate-900 bg-white disabled:bg-slate-100 disabled:text-slate-400 border border-slate-200 rounded-lg focus:outline-hidden focus:border-blue-600 tabular-nums"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Order Cover Slips & Hold Special Paper Prints Cards (Matching Reference Screenshot) */}
            <div className="pt-4 border-t border-slate-100 space-y-4">
              {/* Card 1: Order cover slips */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-2xs">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <h3 className="text-sm font-bold text-slate-900 font-display">
                      Order cover slips
                    </h3>
                    <p className="text-xs text-slate-500 leading-relaxed max-w-xl">
                      Prints one small page before each student&apos;s order with the order ID, date, time, files and price, so stacks never mix.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={shopSettings.orderCoverSlips !== false}
                    onClick={() =>
                      handleSettingUpdate(
                        'orderCoverSlips',
                        !(shopSettings.orderCoverSlips !== false)
                      )
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
                      shopSettings.orderCoverSlips !== false
                        ? 'bg-slate-900'
                        : 'bg-slate-200'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs ring-0 transition duration-200 ease-in-out ${
                        shopSettings.orderCoverSlips !== false
                          ? 'translate-x-5'
                          : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="pt-3.5 border-t border-slate-100 flex items-center justify-between gap-4">
                  <span
                    className={`text-xs font-medium ${
                      shopSettings.orderCoverSlips !== false
                        ? 'text-slate-700'
                        : 'text-slate-400'
                    }`}
                  >
                    Skip the slip when the order is just one 1-page document
                  </span>
                  <button
                    type="button"
                    role="switch"
                    disabled={shopSettings.orderCoverSlips === false}
                    aria-checked={shopSettings.skipSlipForSinglePage !== false}
                    onClick={() =>
                      handleSettingUpdate(
                        'skipSlipForSinglePage',
                        !(shopSettings.skipSlipForSinglePage !== false)
                      )
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer disabled:opacity-50 rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
                      shopSettings.skipSlipForSinglePage !== false &&
                      shopSettings.orderCoverSlips !== false
                        ? 'bg-slate-900'
                        : 'bg-slate-200'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs ring-0 transition duration-200 ease-in-out ${
                        shopSettings.skipSlipForSinglePage !== false &&
                        shopSettings.orderCoverSlips !== false
                          ? 'translate-x-5'
                          : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Card 2: Hold special paper prints until paper is loaded */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 flex items-start justify-between gap-4 shadow-2xs">
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-slate-900 font-display">
                    Hold special paper prints until paper is loaded
                  </h3>
                  <p className="text-xs text-slate-500 leading-relaxed max-w-xl">
                    Glossy and certificate jobs wait in the queue so you can load the right paper first, then tap &ldquo;Paper loaded — Print now&rdquo;. Turn off if those printers always have the special paper loaded.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={shopSettings.holdSpecialPaperPrints !== false}
                  onClick={() =>
                    handleSettingUpdate(
                      'holdSpecialPaperPrints',
                      !(shopSettings.holdSpecialPaperPrints !== false)
                    )
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
                    shopSettings.holdSpecialPaperPrints !== false
                      ? 'bg-slate-900'
                      : 'bg-slate-200'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs ring-0 transition duration-200 ease-in-out ${
                      shopSettings.holdSpecialPaperPrints !== false
                        ? 'translate-x-5'
                        : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>
        </form>
      )}
    </div>
  );
};
