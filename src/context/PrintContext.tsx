import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  PrintJob,
  JobStatus,
  PaymentStatus,
  PaymentMethod,
  PricingConfig,
  ShopSettings,
  ShopPortalTab,
  ShopPrinter,
  ShopSubscription,
  SubscriptionTransaction,
  PaperTrayStatus,
  AgentDeviceInfo,
  AgentPairingCodeInfo,
} from '../types/print';
import {
  DEFAULT_PRICING,
  DEFAULT_SHOP_SETTINGS,
  INITIAL_SEED_JOBS,
  INITIAL_SHOP_PRINTERS,
} from '../utils/sampleData';
import { generateJobId } from '../utils/pricing';

export type AppView =
  | 'kiosk_landing'
  | 'upload_config'
  | 'direct_preview'
  | 'customer_dashboard'
  | 'admin_station'
  | 'kiosk_display'
  | 'set_prices'
  | 'counter_qr'
  | 'website_admin';

export interface RegisteredShopSummary {
  id: string;
  email: string;
  shopName: string;
  location: string;
  planName: string;
  upiId: string;
  stationCode: string;
  bwRate: number;
  colorRate: number;
  printersCount: number;
  createdAt: string;
  subscription?: ShopSubscription;
}

export interface RegisterShopPayload {
  shopName: string;
  location?: string;
  ownerName?: string;
  email: string;
  password: string;
  upiId: string;
  planName: string;
  transactionId?: string;
  bwRate?: number;
  bwDoubleRate?: number;
  colorRate?: number;
  colorDoubleRate?: number;
}

export interface AuthResult {
  ok: boolean;
  error?: string;
}

interface PrintContextType {
  jobs: PrintJob[];
  currentJob: PrintJob | null;
  activeJobId: string | null;
  currentView: AppView;
  uploadFlowMode: 'shop_laptop' | 'customer_qr';
  setUploadFlowMode: (mode: 'shop_laptop' | 'customer_qr') => void;
  activePortalTab: ShopPortalTab;
  setActivePortalTab: (tab: ShopPortalTab) => void;
  pricingConfig: PricingConfig;
  shopSettings: ShopSettings;
  printers: ShopPrinter[];
  paperTrayStatus: PaperTrayStatus;
  addCustomPrinter: (printerData: {
    name: string;
    model?: string;
    driverName?: string;
    portName?: string;
    connectionType: ShopPrinter['connectionType'];
    supportsColor: boolean;
    supportsDuplex: boolean;
    paperSizes: ShopPrinter['paperSizes'];
  }) => void;
  removePrinter: (printerId: string) => void;
  togglePrinterStatus: (printerId: string) => void;
  setDefaultPrinter: (printerId: string, mode: 'bw' | 'color') => void;
  sendJobToPrinter: (jobId: string, printerId?: string) => void;
  scannerModalOpen: boolean;
  howToUploadModalOpen: boolean;
  customerPhone: string;
  // Subscription & Trial Management State
  shopSubscription: ShopSubscription | null;
  subscriptionHistory: SubscriptionTransaction[];
  platformTransactions: SubscriptionTransaction[];
  serverCurrentTime: string;
  testClockOffsetMs: number;
  checkTrialEligibility: (email: string) => Promise<{ trialEligible: boolean; trialUsed: boolean }>;
  triggerBackendTestClock: (
    action: 'reset' | 'advance_7_days' | 'advance_31_days' | 'advance_366_days' | 'expire_now',
    email?: string
  ) => Promise<void>;
  // Website Admin State (/admin — Platform Owner)
  isWebsiteAdminAuthenticated: boolean;
  websiteAdminEmail: string;
  loginWebsiteAdmin: (email: string, password: string) => Promise<AuthResult>;
  changeWebsiteAdminPassword: (
    currentPassword: string,
    newPassword: string,
    newEmail?: string
  ) => Promise<AuthResult>;
  logoutWebsiteAdmin: () => void;
  platformUpiId: string;
  platformPaymentQrDataUrl: string;
  platformPaymentQrFileName: string;
  registeredShops: RegisteredShopSummary[];
  updatePlatformUpiId: (newUpiId: string) => Promise<void>;
  updatePlatformPaymentQr: (
    qrDataUrl: string,
    qrFileName?: string,
    options?: { remove?: boolean }
  ) => Promise<void>;
  deleteRegisteredShop: (shopId: string) => Promise<void>;
  refreshPlatformOverview: () => Promise<void>;
  // Shop Auth & Onboarding State
  isAdminAuthenticated: boolean;
  adminEmail: string;
  loginAdmin: (email: string, password?: string) => Promise<AuthResult>;
  changeShopPassword: (currentPassword: string, newPassword: string) => Promise<AuthResult>;
  registerNewShop: (payload: RegisterShopPayload) => Promise<AuthResult>;
  logoutAdmin: () => void;
  // Actions
  setCustomerPhone: (phone: string) => void;
  setCurrentView: (view: AppView) => void;
  setScannerModalOpen: (open: boolean) => void;
  setHowToUploadModalOpen: (open: boolean) => void;
  createJob: (jobData: Partial<PrintJob>) => PrintJob;
  updateJobDetails: (jobId: string, updates: Partial<PrintJob>) => void;
  updateJobStatus: (jobId: string, status: JobStatus) => void;
  advanceJobStatus: (jobId: string) => void;
  markPayment: (jobId: string, status: PaymentStatus, method?: PaymentMethod, txId?: string) => void;
  markJobPaidAndPrint: (
    jobId: string,
    method?: PaymentMethod,
    upiApp?: 'gpay' | 'phonepe' | 'paytm' | 'bhim',
    txId?: string
  ) => void;
  cancelJob: (jobId: string) => void;
  updatePricing: (newConfig: PricingConfig, options?: { immediate?: boolean }) => void;
  updateShopSettings: (
    newSettings: ShopSettings,
    options?: { removePaymentQr?: boolean; immediate?: boolean }
  ) => void;
  openDirectPreview: (jobId: string) => boolean;
  resetToSampleData: () => void;
  // Windows Print Agent Management
  agentDevices: AgentDeviceInfo[];
  agentPairingCodes: AgentPairingCodeInfo[];
  connectDesktopAppWithCode: (
    code: string,
    options?: {
      replaceExisting?: boolean;
      computerName?: string;
      mainPrinter?: string;
      colorPrinter?: string;
    }
  ) => Promise<{ ok: boolean; error?: string; device?: AgentDeviceInfo; maskedKey?: string }>;
  rotateAgentDeviceKey: (
    deviceId?: string
  ) => Promise<{ ok: boolean; maskedKey?: string; error?: string }>;
  revokeAgentDevice: (deviceId?: string) => Promise<{ ok: boolean; error?: string }>;
  updateAgentDevicePrinters: (params: {
    deviceId?: string;
    defaultPrinter?: string;
    mainPrinter?: string;
    colorPrinter?: string;
    mainPrinterStatus?: 'ONLINE' | 'OFFLINE';
    colorPrinterStatus?: 'ONLINE' | 'OFFLINE';
    stationRunning?: boolean;
  }) => Promise<boolean>;
  setAgentStationRunning: (deviceId: string, stationRunning: boolean) => Promise<boolean>;
  refreshAgentPrinters: (deviceId?: string) => Promise<{ ok: boolean; count: number; message: string }>;
  triggerAgentTestPrint: (
    printerName?: string,
    colorMode?: 'bw' | 'color',
    deviceId?: string
  ) => Promise<{ ok: boolean; message: string; error?: string; spoolerJobId?: number }>;
  unpairAgentDevice: (deviceId: string) => Promise<void>;
  releaseOrRetryAgentJob: (jobId: string) => Promise<void>;
}

const PrintContext = createContext<PrintContextType | undefined>(undefined);

const LEGACY_KEYS = [
  'printxpress_jobs_v7',
  'printxpress_pricing_v7',
  'printxpress_settings_v7',
  'printxpress_printers_v7',
  'printxpress_phone_v7',
  'printxpress_admin_auth_v7',
  'printxpress_admin_email_v7',
  'printxpress_jobs_v8',
  'printxpress_pricing_v8',
  'printxpress_settings_v8',
  'printxpress_printers_v8',
  'printxpress_phone_v8',
  'printxpress_admin_auth_v8',
  'printxpress_admin_email_v8',
];

const SESSION_KEYS = {
  ADMIN_AUTH: 'printxpress_admin_auth_v9',
  ADMIN_EMAIL: 'printxpress_admin_email_v9',
  ACTIVE_PORTAL_TAB: 'printxpress_active_portal_tab_v1',
  AGENT_DEVICES_CACHE: 'printxpress_agent_devices_cache_v1',
  SHOP_SETTINGS_CACHE: 'printxpress_shop_settings_cache_v1',
  SHOP_PAYMENT_QR_CACHE: 'printxpress_shop_payment_qr_v1',
  PRICING_CONFIG_CACHE: 'printxpress_pricing_config_cache_v1',
  WEBSITE_ADMIN_AUTH: 'printxpress_website_admin_auth_v1',
  WEBSITE_ADMIN_EMAIL: 'printxpress_website_admin_email_v1',
  PLATFORM_PAYMENT_QR_CACHE: 'printxpress_platform_payment_qr_v1',
};

const DEFAULT_PLATFORM_QR_ASSET =
  '/assets/aistudio/WhatsApp_Image_2026-11-13_at_3.38.35_PM_53a3a511.jpeg';
const DEFAULT_PLATFORM_QR_FILENAME = 'Plan_Subscription_UPI_QR.jpeg';

function readPlatformQrFromStorage(): {
  planPaymentQrDataUrl: string;
  planPaymentQrFileName: string;
  removed?: boolean;
} | null {
  try {
    const raw = localStorage.getItem(SESSION_KEYS.PLATFORM_PAYMENT_QR_CACHE);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      if (parsed.removed === true) {
        return {
          planPaymentQrDataUrl: '',
          planPaymentQrFileName: '',
          removed: true,
        };
      }
      if (
        typeof parsed.planPaymentQrDataUrl === 'string' &&
        parsed.planPaymentQrDataUrl.length > 0
      ) {
        return {
          planPaymentQrDataUrl: parsed.planPaymentQrDataUrl,
          planPaymentQrFileName:
            parsed.planPaymentQrFileName || DEFAULT_PLATFORM_QR_FILENAME,
          removed: false,
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writePlatformQrToStorage(
  planPaymentQrDataUrl: string,
  planPaymentQrFileName?: string,
  removed = false
): void {
  try {
    localStorage.setItem(
      SESSION_KEYS.PLATFORM_PAYMENT_QR_CACHE,
      JSON.stringify({
        planPaymentQrDataUrl: removed ? '' : planPaymentQrDataUrl,
        planPaymentQrFileName: removed
          ? ''
          : planPaymentQrFileName || DEFAULT_PLATFORM_QR_FILENAME,
        removed,
      })
    );
  } catch {
    // ignore storage errors
  }
}

function readPermanentQrFromStorage(): {
  paymentQrDataUrl: string;
  paymentQrFileName: string;
} | null {
  try {
    const raw = localStorage.getItem(SESSION_KEYS.SHOP_PAYMENT_QR_CACHE);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.paymentQrDataUrl === 'string' && parsed.paymentQrDataUrl.length > 0) {
      return {
        paymentQrDataUrl: parsed.paymentQrDataUrl,
        paymentQrFileName: parsed.paymentQrFileName || 'Shop UPI QR',
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writePermanentQrToStorage(paymentQrDataUrl: string, paymentQrFileName?: string): void {
  try {
    localStorage.setItem(
      SESSION_KEYS.SHOP_PAYMENT_QR_CACHE,
      JSON.stringify({
        paymentQrDataUrl,
        paymentQrFileName: paymentQrFileName || 'Shop UPI QR',
      })
    );
  } catch {
    // ignore storage errors
  }
}

function clearPermanentQrFromStorage(): void {
  try {
    localStorage.removeItem(SESSION_KEYS.SHOP_PAYMENT_QR_CACHE);
  } catch {
    // ignore storage errors
  }
}

function detectViewFromLocation(): AppView {
  if (typeof window === 'undefined') return 'kiosk_landing';
  const pathname = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  if (pathname === '/admin' || pathname.endsWith('/admin')) {
    return 'website_admin';
  }
  const params = new URLSearchParams(window.location.search);
  const viewParam = params.get('view')?.toLowerCase();
  if (viewParam === 'upload' || viewParam === 'upload_config') {
    return 'upload_config';
  }
  if (viewParam === 'website_admin' || viewParam === 'admin') {
    return 'website_admin';
  }
  if (viewParam === 'prices' || viewParam === 'set_prices') {
    return 'set_prices';
  }
  return 'kiosk_landing';
}

export const PrintProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  useEffect(() => {
    try {
      LEGACY_KEYS.forEach((k) => localStorage.removeItem(k));
      localStorage.removeItem('printxpress_pwa_station_token_v1');
    } catch {
      // ignore storage errors
    }
  }, []);

  const [jobs, setJobs] = useState<PrintJob[]>(INITIAL_SEED_JOBS);
  const [pricingConfig, setPricingConfigState] = useState<PricingConfig>(() => {
    try {
      const raw = localStorage.getItem(SESSION_KEYS.PRICING_CONFIG_CACHE);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return { ...DEFAULT_PRICING, ...parsed };
        }
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_PRICING;
  });

  const setPricingConfig = useCallback(
    (updater: PricingConfig | ((prev: PricingConfig) => PricingConfig)) => {
      setPricingConfigState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        try {
          localStorage.setItem(SESSION_KEYS.PRICING_CONFIG_CACHE, JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
    },
    []
  );

  const [shopSettings, setShopSettingsState] = useState<ShopSettings>(() => {
    let base: ShopSettings = DEFAULT_SHOP_SETTINGS;
    try {
      const raw = localStorage.getItem(SESSION_KEYS.SHOP_SETTINGS_CACHE);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          base = { ...DEFAULT_SHOP_SETTINGS, ...parsed };
        }
      }
    } catch {
      // ignore storage errors
    }
    const savedQr = readPermanentQrFromStorage();
    if (savedQr && !base.paymentQrDataUrl) {
      base = {
        ...base,
        paymentQrDataUrl: savedQr.paymentQrDataUrl,
        paymentQrFileName: savedQr.paymentQrFileName,
      };
    } else if (base.paymentQrDataUrl) {
      writePermanentQrToStorage(base.paymentQrDataUrl, base.paymentQrFileName);
    }
    return base;
  });

  const setShopSettings = useCallback(
    (
      updater: ShopSettings | ((prev: ShopSettings) => ShopSettings),
      allowRemoveQr = false
    ) => {
      setShopSettingsState((prev) => {
        let next = typeof updater === 'function' ? updater(prev) : updater;
        if (!allowRemoveQr) {
          const savedQr = readPermanentQrFromStorage();
          if (next.paymentQrDataUrl && next.paymentQrDataUrl.length > 0) {
            writePermanentQrToStorage(next.paymentQrDataUrl, next.paymentQrFileName);
          } else if (savedQr) {
            next = {
              ...next,
              paymentQrDataUrl: savedQr.paymentQrDataUrl,
              paymentQrFileName: savedQr.paymentQrFileName,
            };
          } else if (prev.paymentQrDataUrl) {
            next = {
              ...next,
              paymentQrDataUrl: prev.paymentQrDataUrl,
              paymentQrFileName: prev.paymentQrFileName,
            };
          }
        }
        try {
          localStorage.setItem(SESSION_KEYS.SHOP_SETTINGS_CACHE, JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
    },
    []
  );

  const [printers, setPrinters] = useState<ShopPrinter[]>(INITIAL_SHOP_PRINTERS);
  const [customerPhone, setCustomerPhoneState] = useState<string>('');

  // Subscription & Trial Management State
  const [shopSubscription, setShopSubscription] = useState<ShopSubscription | null>(null);
  const [subscriptionHistory, setSubscriptionHistory] = useState<SubscriptionTransaction[]>([]);
  const [platformTransactions, setPlatformTransactions] = useState<SubscriptionTransaction[]>([]);
  const [serverCurrentTime, setServerCurrentTime] = useState<string>(new Date().toISOString());
  const [testClockOffsetMs, setTestClockOffsetMs] = useState<number>(0);
  const [backendPaperTrayStatus, setBackendPaperTrayStatus] = useState<PaperTrayStatus | null>(
    null
  );
  const [agentDevices, setAgentDevicesState] = useState<AgentDeviceInfo[]>(() => {
    try {
      const raw = localStorage.getItem(SESSION_KEYS.AGENT_DEVICES_CACHE);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });
  const setAgentDevices = useCallback(
    (updater: AgentDeviceInfo[] | ((prev: AgentDeviceInfo[]) => AgentDeviceInfo[])) => {
      setAgentDevicesState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        try {
          localStorage.setItem(SESSION_KEYS.AGENT_DEVICES_CACHE, JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
    },
    []
  );
  const [agentPairingCodes, setAgentPairingCodes] = useState<AgentPairingCodeInfo[]>([]);

  // Website Admin state (/admin — Platform Owner)
  const [platformUpiId, setPlatformUpiId] = useState<string>('printxpress@upi');
  const [platformPaymentQrDataUrl, setPlatformPaymentQrDataUrl] = useState<string>(() => {
    const cached = readPlatformQrFromStorage();
    if (cached) {
      return cached.removed ? '' : cached.planPaymentQrDataUrl;
    }
    return DEFAULT_PLATFORM_QR_ASSET;
  });
  const [platformPaymentQrFileName, setPlatformPaymentQrFileName] = useState<string>(() => {
    const cached = readPlatformQrFromStorage();
    if (cached) {
      return cached.removed ? '' : cached.planPaymentQrFileName;
    }
    return DEFAULT_PLATFORM_QR_FILENAME;
  });
  const [registeredShops, setRegisteredShops] = useState<RegisteredShopSummary[]>([]);
  const [isWebsiteAdminAuthenticated, setIsWebsiteAdminAuthenticated] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SESSION_KEYS.WEBSITE_ADMIN_AUTH) === 'true';
    } catch {
      return false;
    }
  });
  const [websiteAdminEmail, setWebsiteAdminEmail] = useState<string>(() => {
    try {
      return (
        localStorage.getItem(SESSION_KEYS.WEBSITE_ADMIN_EMAIL) ||
        'duddukuribalacharan777@gmail.com'
      );
    } catch {
      return 'duddukuribalacharan777@gmail.com';
    }
  });

  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SESSION_KEYS.ADMIN_AUTH) === 'true';
    } catch {
      return false;
    }
  });

  const [adminEmail, setAdminEmail] = useState<string>(() => {
    try {
      return localStorage.getItem(SESSION_KEYS.ADMIN_EMAIL) || '';
    } catch {
      return '';
    }
  });

  const [activePortalTab, setActivePortalTabState] = useState<ShopPortalTab>(() => {
    try {
      const saved = localStorage.getItem(SESSION_KEYS.ACTIVE_PORTAL_TAB) as ShopPortalTab | null;
      if (
        saved === 'dashboard' ||
        saved === 'live_queue' ||
        saved === 'history' ||
        saved === 'printers' ||
        saved === 'desktop_app' ||
        saved === 'qr_display' ||
        saved === 'settings'
      ) {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'dashboard';
  });

  const setActivePortalTab = useCallback((tab: ShopPortalTab) => {
    setActivePortalTabState(tab);
    try {
      localStorage.setItem(SESSION_KEYS.ACTIVE_PORTAL_TAB, tab);
    } catch {
      // ignore storage errors
    }
  }, []);
  const [currentView, setCurrentViewState] = useState<AppView>(() => detectViewFromLocation());
  const [uploadFlowMode, setUploadFlowMode] = useState<'shop_laptop' | 'customer_qr'>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const viewParam = params.get('view')?.toLowerCase();
      if (viewParam === 'upload' || viewParam === 'upload_config' || params.get('shop') || params.get('station')) {
        return 'customer_qr';
      }
    }
    return 'shop_laptop';
  });

  const setCurrentView = useCallback((view: AppView) => {
    setCurrentViewState(view);
    if (typeof window !== 'undefined') {
      if (view === 'website_admin') {
        if (window.location.pathname !== '/admin') {
          window.history.pushState({}, '', '/admin');
        }
      } else if (
        window.location.pathname === '/admin' ||
        window.location.pathname.endsWith('/admin')
      ) {
        window.history.pushState({}, '', '/');
      }
    }
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setCurrentViewState(detectViewFromLocation());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [scannerModalOpen, setScannerModalOpen] = useState<boolean>(false);
  const [howToUploadModalOpen, setHowToUploadModalOpen] = useState<boolean>(false);
  const activeShopUpdatesRef = React.useRef<number>(0);
  const shopUpdateSeqRef = React.useRef<number>(0);
  const debouncedSettingsTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const debouncedPricingTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const syncPlatformQrWithStorageAndBackend = useCallback(
    (serverQrUrl?: string, serverQrFileName?: string) => {
      const cached = readPlatformQrFromStorage();
      const hasCustomCachedQr =
        cached &&
        !cached.removed &&
        cached.planPaymentQrDataUrl &&
        cached.planPaymentQrDataUrl !== DEFAULT_PLATFORM_QR_ASSET;
      const isServerDefaultOrEmpty =
        !serverQrUrl || serverQrUrl === DEFAULT_PLATFORM_QR_ASSET;

      if (cached?.removed) {
        if (serverQrUrl && serverQrUrl.length > 0) {
          void fetch('/api/platform/settings', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ removePlanPaymentQr: true }),
          });
        }
        setPlatformPaymentQrDataUrl('');
        setPlatformPaymentQrFileName('');
        return;
      }

      if (hasCustomCachedQr && isServerDefaultOrEmpty) {
        // Restore custom uploaded scanner from localStorage back to backend
        setPlatformPaymentQrDataUrl(cached.planPaymentQrDataUrl);
        setPlatformPaymentQrFileName(cached.planPaymentQrFileName);
        void fetch('/api/platform/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            planPaymentQrDataUrl: cached.planPaymentQrDataUrl,
            planPaymentQrFileName: cached.planPaymentQrFileName,
          }),
        });
        return;
      }

      if (typeof serverQrUrl === 'string' && serverQrUrl.length > 0) {
        const fname = serverQrFileName || DEFAULT_PLATFORM_QR_FILENAME;
        setPlatformPaymentQrDataUrl(serverQrUrl);
        setPlatformPaymentQrFileName(fname);
        writePlatformQrToStorage(serverQrUrl, fname, false);
      }
    },
    []
  );

  const refreshPlatformOverview = useCallback(async () => {
    try {
      const res = await fetch('/api/platform/overview');
      if (!res.ok) return;
      const data = await res.json();
      if (data.platformSettings?.planPaymentUpiId) {
        setPlatformUpiId(data.platformSettings.planPaymentUpiId);
      }
      if (data.platformSettings) {
        syncPlatformQrWithStorageAndBackend(
          data.platformSettings.planPaymentQrDataUrl,
          data.platformSettings.planPaymentQrFileName
        );
      }
      if (data.platformSettings?.adminEmail) {
        setWebsiteAdminEmail(data.platformSettings.adminEmail);
      }
      if (data.platformSettings?.serverTime) {
        setServerCurrentTime(data.platformSettings.serverTime);
      }
      if (typeof data.platformSettings?.testClockOffsetMs === 'number') {
        setTestClockOffsetMs(data.platformSettings.testClockOffsetMs);
      }
      if (Array.isArray(data.shops)) {
        setRegisteredShops(data.shops);
      }
      if (Array.isArray(data.transactions)) {
        setPlatformTransactions(data.transactions);
      }
    } catch {
      // ignore transient poll error
    }
  }, [syncPlatformQrWithStorageAndBackend]);

  const loginWebsiteAdmin = async (email: string, password: string): Promise<AuthResult> => {
    const cleanEmail = email.trim().toLowerCase();
    const cleanPassword = password.trim();
    if (!cleanEmail || !cleanPassword) {
      return { ok: false, error: 'Please enter Website Admin email and password.' };
    }
    try {
      const res = await fetch('/api/platform/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, password: cleanPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        return { ok: false, error: data.error || 'Invalid Website Admin credentials.' };
      }
      setIsWebsiteAdminAuthenticated(true);
      setWebsiteAdminEmail(data.adminEmail || cleanEmail);
      localStorage.setItem(SESSION_KEYS.WEBSITE_ADMIN_AUTH, 'true');
      localStorage.setItem(SESSION_KEYS.WEBSITE_ADMIN_EMAIL, data.adminEmail || cleanEmail);
      await refreshPlatformOverview();
      return { ok: true };
    } catch {
      return { ok: false, error: 'Unable to reach server. Please try again.' };
    }
  };

  const changeWebsiteAdminPassword = async (
    currentPassword: string,
    newPassword: string,
    newEmail?: string
  ): Promise<AuthResult> => {
    try {
      const res = await fetch('/api/platform/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword,
          newPassword,
          newEmail,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        return { ok: false, error: data.error || 'Failed to change Website Admin password.' };
      }
      if (data.adminEmail) {
        setWebsiteAdminEmail(data.adminEmail);
        localStorage.setItem(SESSION_KEYS.WEBSITE_ADMIN_EMAIL, data.adminEmail);
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Unable to reach server. Please try again.' };
    }
  };

  const logoutWebsiteAdmin = () => {
    setIsWebsiteAdminAuthenticated(false);
    localStorage.removeItem(SESSION_KEYS.WEBSITE_ADMIN_AUTH);
  };

  const updatePlatformUpiId = async (newUpiId: string) => {
    const clean = newUpiId.trim();
    if (!clean) return;
    setPlatformUpiId(clean);
    try {
      await fetch('/api/platform/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planPaymentUpiId: clean }),
      });
      await refreshPlatformOverview();
    } catch (e) {
      console.error('Failed to update platform UPI ID', e);
    }
  };

  const updatePlatformPaymentQr = async (
    qrDataUrl: string,
    qrFileName?: string,
    options?: { remove?: boolean }
  ) => {
    const isRemoving = Boolean(options?.remove);
    if (isRemoving) {
      setPlatformPaymentQrDataUrl('');
      setPlatformPaymentQrFileName('');
      writePlatformQrToStorage('', '', true);
      try {
        await fetch('/api/platform/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            planPaymentQrDataUrl: '',
            planPaymentQrFileName: '',
            removePlanPaymentQr: true,
          }),
        });
        await refreshPlatformOverview();
      } catch (e) {
        console.error('Failed to remove platform payment QR', e);
      }
      return;
    }

    const cleanFileName = qrFileName || 'Plan_Subscription_UPI_QR.jpg';
    setPlatformPaymentQrDataUrl(qrDataUrl);
    setPlatformPaymentQrFileName(cleanFileName);
    writePlatformQrToStorage(qrDataUrl, cleanFileName, false);
    try {
      await fetch('/api/platform/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planPaymentQrDataUrl: qrDataUrl,
          planPaymentQrFileName: cleanFileName,
          removePlanPaymentQr: false,
        }),
      });
      await refreshPlatformOverview();
    } catch (e) {
      console.error('Failed to update platform payment QR', e);
    }
  };

  const deleteRegisteredShop = async (shopId: string) => {
    setRegisteredShops((prev) => prev.filter((s) => s.id !== shopId));
    try {
      await fetch(`/api/platform/shops/${encodeURIComponent(shopId)}`, {
        method: 'DELETE',
      });
      await refreshPlatformOverview();
    } catch (e) {
      console.error('Failed to delete registered shop', e);
    }
  };

  // Sync state with Express Backend API (/api/state)
  const syncFromBackend = useCallback(async () => {
    const seqAtPollStart = shopUpdateSeqRef.current;
    try {
      const params = new URLSearchParams();
      let stationParam: string | null = null;
      if (adminEmail) {
        params.set('email', adminEmail);
      } else if (typeof window !== 'undefined') {
        const urlParams = new URLSearchParams(window.location.search);
        stationParam = urlParams.get('station') || urlParams.get('shop');
        if (stationParam) params.set('station', stationParam);
      }

      const res = await fetch(`/api/state?${params.toString()}`);
      if (!res.ok) return;
      const data = await res.json();

      if (data.platformSettings?.planPaymentUpiId) {
        setPlatformUpiId(data.platformSettings.planPaymentUpiId);
      }
      if (data.platformSettings) {
        syncPlatformQrWithStorageAndBackend(
          data.platformSettings.planPaymentQrDataUrl,
          data.platformSettings.planPaymentQrFileName
        );
      }
      if (data.platformSettings?.serverTime) {
        setServerCurrentTime(data.platformSettings.serverTime);
      }
      if (typeof data.platformSettings?.testClockOffsetMs === 'number') {
        setTestClockOffsetMs(data.platformSettings.testClockOffsetMs);
      }

      if (Array.isArray(data.jobs)) {
        setJobs((prev) =>
          JSON.stringify(prev) === JSON.stringify(data.jobs) ? prev : data.jobs
        );
      }

      const shouldApplyShopState =
        isAdminAuthenticated ||
        Boolean(stationParam) ||
        currentView === 'upload_config' ||
        currentView === 'customer_dashboard';

      if (data.shop && shouldApplyShopState) {
        const noConcurrentShopMutation =
          activeShopUpdatesRef.current === 0 &&
          shopUpdateSeqRef.current === seqAtPollStart &&
          !debouncedSettingsTimerRef.current &&
          !debouncedPricingTimerRef.current;

        if (noConcurrentShopMutation) {
          if (data.shop.shopSettings) {
            const incomingSettings = data.shop.shopSettings as ShopSettings;
            const savedQr = readPermanentQrFromStorage();
            if (incomingSettings.paymentQrDataUrl) {
              writePermanentQrToStorage(
                incomingSettings.paymentQrDataUrl,
                incomingSettings.paymentQrFileName
              );
            } else if (savedQr) {
              // Restore permanent QR from localStorage to server if backend didn't have it yet
              incomingSettings.paymentQrDataUrl = savedQr.paymentQrDataUrl;
              incomingSettings.paymentQrFileName = savedQr.paymentQrFileName;
              void fetch('/api/shop/update', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  email: adminEmail || data.shop.email,
                  shopSettings: incomingSettings,
                }),
              });
            }
            setShopSettings((prev) =>
              JSON.stringify(prev) === JSON.stringify(incomingSettings)
                ? prev
                : incomingSettings
            );
          }
          if (data.shop.pricingConfig) {
            setPricingConfig((prev) =>
              JSON.stringify(prev) === JSON.stringify(data.shop.pricingConfig)
                ? prev
                : data.shop.pricingConfig
            );
          }
          if (Array.isArray(data.shop.printers)) {
            setPrinters((prev) =>
              JSON.stringify(prev) === JSON.stringify(data.shop.printers)
                ? prev
                : data.shop.printers
            );
          }
        }
        if (data.shop.subscription) {
          setShopSubscription((prev) => {
            if (!prev) return data.shop.subscription;
            const nextSub = data.shop.subscription as ShopSubscription;
            if (
              prev.status === nextSub.status &&
              prev.currentPlan === nextSub.currentPlan &&
              prev.subscriptionEndAt === nextSub.subscriptionEndAt &&
              Math.abs((prev.remainingMs || 0) - (nextSub.remainingMs || 0)) < 15000
            ) {
              return prev;
            }
            return nextSub;
          });
        }
        if (data.shop.paperTrayStatus) {
          setBackendPaperTrayStatus((prev) =>
            JSON.stringify(prev) === JSON.stringify(data.shop.paperTrayStatus)
              ? prev
              : data.shop.paperTrayStatus
          );
        }
        if (Array.isArray(data.shop.transactions)) {
          setSubscriptionHistory((prev) =>
            JSON.stringify(prev) === JSON.stringify(data.shop.transactions)
              ? prev
              : data.shop.transactions
          );
        }
        if (Array.isArray(data.shop.agentDevices)) {
          setAgentDevices((prev) =>
            JSON.stringify(prev) === JSON.stringify(data.shop.agentDevices)
              ? prev
              : data.shop.agentDevices
          );
        }
        if (Array.isArray(data.shop.agentPairingCodes)) {
          setAgentPairingCodes((prev) =>
            JSON.stringify(prev) === JSON.stringify(data.shop.agentPairingCodes)
              ? prev
              : data.shop.agentPairingCodes
          );
        }
      }
    } catch {
      // Ignore transient network errors during poll
    }
  }, [adminEmail, isAdminAuthenticated, currentView, syncPlatformQrWithStorageAndBackend]);

  useEffect(() => {
    void syncFromBackend();
    if (currentView === 'website_admin') {
      void refreshPlatformOverview();
    }
    const interval = setInterval(() => {
      void syncFromBackend();
      if (currentView === 'website_admin') {
        void refreshPlatformOverview();
      }
    }, 3000);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void syncFromBackend();
      }
    };
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [syncFromBackend, refreshPlatformOverview, currentView]);

  const checkTrialEligibility = async (
    email: string
  ): Promise<{ trialEligible: boolean; trialUsed: boolean }> => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) return { trialEligible: true, trialUsed: false };
    try {
      const res = await fetch('/api/subscription/check-eligibility', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail }),
      });
      if (!res.ok) return { trialEligible: true, trialUsed: false };
      const data = await res.json();
      return {
        trialEligible: Boolean(data.trialEligible),
        trialUsed: Boolean(data.trialUsed),
      };
    } catch {
      return { trialEligible: true, trialUsed: false };
    }
  };

  const triggerBackendTestClock = async (
    action: 'reset' | 'advance_7_days' | 'advance_31_days' | 'advance_366_days' | 'expire_now',
    email?: string
  ) => {
    try {
      await fetch('/api/subscription/test-clock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, email: email || adminEmail }),
      });
      await syncFromBackend();
      await refreshPlatformOverview();
    } catch (e) {
      console.error('Failed to update backend test clock', e);
    }
  };

  const persistShopUpdateToBackend = async (updates: {
    email?: string;
    shopSettings?: ShopSettings;
    pricingConfig?: PricingConfig;
    printers?: ShopPrinter[];
    removePaymentQr?: boolean;
  }) => {
    const targetEmail = updates.email || adminEmail;
    activeShopUpdatesRef.current += 1;
    shopUpdateSeqRef.current += 1;
    try {
      const res = await fetch('/api/shop/update', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: targetEmail,
          shopSettings: updates.shopSettings,
          pricingConfig: updates.pricingConfig,
          printers: updates.printers,
          removePaymentQr: updates.removePaymentQr,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (updates.shopSettings && data.shop?.shopSettings) {
          setShopSettings(data.shop.shopSettings, Boolean(updates.removePaymentQr));
        }
        if (updates.pricingConfig && data.shop?.pricingConfig) {
          setPricingConfig(data.shop.pricingConfig);
        }
      }
      if (currentView === 'website_admin') {
        await refreshPlatformOverview();
      }
    } catch (e) {
      console.error('Failed to update shop on backend', e);
    } finally {
      activeShopUpdatesRef.current = Math.max(0, activeShopUpdatesRef.current - 1);
    }
  };

  const loginAdmin = async (email: string, password?: string): Promise<AuthResult> => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      return { ok: false, error: 'Please enter both your shop email and password.' };
    }

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, password }),
      });

      const data = await res.json();
      if (!res.ok) {
        return {
          ok: false,
          error: data.error || 'No shop account found. Please register your shop first.',
        };
      }

      if (data.shop) {
        if (data.shop.shopSettings) setShopSettings(data.shop.shopSettings);
        if (data.shop.pricingConfig) setPricingConfig(data.shop.pricingConfig);
        if (Array.isArray(data.shop.printers)) setPrinters(data.shop.printers);
        if (data.shop.subscription) setShopSubscription(data.shop.subscription);
        if (Array.isArray(data.shop.transactions)) {
          setSubscriptionHistory(data.shop.transactions);
        }
      } else {
        setPrinters([]);
      }
      if (Array.isArray(data.jobs)) {
        setJobs(data.jobs);
      }

      setIsAdminAuthenticated(true);
      setAdminEmail(cleanEmail);
      setActivePortalTab('dashboard');
      localStorage.setItem(SESSION_KEYS.ADMIN_AUTH, 'true');
      localStorage.setItem(SESSION_KEYS.ADMIN_EMAIL, cleanEmail);
      setCurrentView('kiosk_landing');
      return { ok: true };
    } catch {
      return { ok: false, error: 'Unable to reach server. Please try again.' };
    }
  };

  const changeShopPassword = async (
    currentPassword: string,
    newPassword: string
  ): Promise<AuthResult> => {
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: adminEmail,
          currentPassword,
          newPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        return { ok: false, error: data.error || 'Failed to change shop password.' };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Unable to reach server. Please try again.' };
    }
  };

  const registerNewShop = async (payload: RegisterShopPayload): Promise<AuthResult> => {
    const cleanEmail = (payload.email || '').trim().toLowerCase();
    const cleanPassword = payload.password || '';
    const cleanShopName = payload.shopName.trim() || 'PrintXpress Partner Shop';
    const cleanLocation = (payload.location || '').trim() || 'Main Campus';
    const slug = cleanShopName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    if (!cleanEmail || !cleanPassword) {
      return { ok: false, error: 'Shop email and password are required to register.' };
    }

    const bwSingle = payload.bwRate && payload.bwRate > 0 ? payload.bwRate : 2.0;
    const bwDouble = payload.bwDoubleRate && payload.bwDoubleRate > 0 ? payload.bwDoubleRate : 1.5;
    const colorSingle = payload.colorRate && payload.colorRate > 0 ? payload.colorRate : 10.0;
    const colorDouble =
      payload.colorDoubleRate && payload.colorDoubleRate > 0 ? payload.colorDoubleRate : 8.0;

    const updatedSettings: ShopSettings = {
      ...shopSettings,
      shopName: cleanShopName,
      counterName: cleanLocation,
      address: cleanLocation,
      ownerName: (payload.ownerName || '').trim() || 'Shop Owner',
      shopSlug: slug || 'printxpress',
      upiId: payload.upiId.trim() || 'printxpress@upi',
      planName: payload.planName,
      stationCode: `${(slug || 'SHOP').toUpperCase().slice(0, 10)}-01`,
      autoPrintPaidJobs: true,
    };

    const updatedPricing: PricingConfig = {
      ...pricingConfig,
      baseBwRate: bwSingle,
      baseColorRate: colorSingle,
      sheetRates: {
        ...pricingConfig.sheetRates,
        a4_bw_single: bwSingle,
        a4_bw_double: bwDouble,
        a4_color_single: colorSingle,
        a4_color_double: colorDouble,
      },
    };

    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleanEmail,
          password: cleanPassword,
          shopSettings: updatedSettings,
          pricingConfig: updatedPricing,
          printers,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        return {
          ok: false,
          error: data.error || 'Could not register shop. Please try a different email.',
        };
      }

      setShopSettings(data.shop?.shopSettings || updatedSettings);
      setPricingConfig(data.shop?.pricingConfig || updatedPricing);
      setPrinters(Array.isArray(data.shop?.printers) ? data.shop.printers : []);
      if (data.shop?.subscription) {
        setShopSubscription(data.shop.subscription);
      }
      if (Array.isArray(data.shop?.transactions)) {
        setSubscriptionHistory(data.shop.transactions);
      }
      setJobs(Array.isArray(data.jobs) ? data.jobs : []);
      setIsAdminAuthenticated(true);
      setAdminEmail(cleanEmail);
      setActivePortalTab('dashboard');
      localStorage.setItem(SESSION_KEYS.ADMIN_AUTH, 'true');
      localStorage.setItem(SESSION_KEYS.ADMIN_EMAIL, cleanEmail);
      setCurrentView('kiosk_landing');
      await refreshPlatformOverview();
      return { ok: true };
    } catch {
      return { ok: false, error: 'Failed to connect to backend server.' };
    }
  };

  const logoutAdmin = () => {
    setIsAdminAuthenticated(false);
    setAdminEmail('');
    setPrinters([]);
    setShopSubscription(null);
    setSubscriptionHistory([]);
    localStorage.removeItem(SESSION_KEYS.ADMIN_AUTH);
    localStorage.removeItem(SESSION_KEYS.ADMIN_EMAIL);
    setCurrentView('kiosk_landing');
  };

  const addCustomPrinter = (printerData: {
    name: string;
    model?: string;
    driverName?: string;
    portName?: string;
    connectionType: ShopPrinter['connectionType'];
    supportsColor: boolean;
    supportsDuplex: boolean;
    paperSizes: ShopPrinter['paperSizes'];
  }) => {
    const cleanName = printerData.name.trim();
    if (!cleanName) return;

    const newPrinter: ShopPrinter = {
      id: `PRN-${Date.now()}`,
      name: cleanName,
      model: (printerData.model || cleanName).trim(),
      driverName: (printerData.driverName || printerData.model || cleanName).trim(),
      portName: printerData.portName,
      connectionType: printerData.connectionType,
      status: 'connected',
      supportsColor: printerData.supportsColor,
      supportsDuplex: printerData.supportsDuplex,
      paperSizes: printerData.paperSizes.length > 0 ? printerData.paperSizes : ['a4'],
      isDefaultBw: printers.length === 0,
      isDefaultColor: printers.length === 0 && printerData.supportsColor,
      jobsPrintedToday: 0,
      tonerLevelPercent: 100,
    };

    setPrinters((prev) => {
      const existingIdx = prev.findIndex(
        (p) => p.name.toLowerCase() === cleanName.toLowerCase()
      );
      const next =
        existingIdx >= 0
          ? prev.map((p, idx) =>
              idx === existingIdx
                ? {
                    ...p,
                    model: newPrinter.model,
                    driverName: newPrinter.driverName,
                    connectionType: newPrinter.connectionType,
                    supportsColor: newPrinter.supportsColor,
                    supportsDuplex: newPrinter.supportsDuplex,
                    paperSizes: newPrinter.paperSizes,
                    status: 'connected' as const,
                  }
                : p
            )
          : [...prev, newPrinter];
      void persistShopUpdateToBackend({ printers: next });
      return next;
    });
  };

  const removePrinter = (printerId: string) => {
    setPrinters((prev) => {
      const next = prev.filter((p) => p.id !== printerId);
      void persistShopUpdateToBackend({ printers: next });
      return next;
    });
  };

  const togglePrinterStatus = (printerId: string) => {
    setPrinters((prev) => {
      const next = prev.map((p) =>
        p.id === printerId
          ? {
              ...p,
              status: (p.status === 'offline' ? 'connected' : 'offline') as ShopPrinter['status'],
            }
          : p
      );
      void persistShopUpdateToBackend({ printers: next });
      return next;
    });
  };

  const setDefaultPrinter = (printerId: string, mode: 'bw' | 'color') => {
    setPrinters((prev) => {
      const next = prev.map((p) => ({
        ...p,
        isDefaultBw: mode === 'bw' ? p.id === printerId : p.isDefaultBw,
        isDefaultColor: mode === 'color' ? p.id === printerId : p.isDefaultColor,
      }));
      void persistShopUpdateToBackend({ printers: next });
      return next;
    });
  };

  const spoolTimersRef = React.useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const sendJobToPrinter = (jobId: string, printerId?: string) => {
    const targetJob = jobs.find((j) => j.id === jobId);
    if (!targetJob) return;

    const chosenPrinter =
      printers.find((p) => p.id === printerId) ||
      printers.find((p) =>
        targetJob.options.colorMode === 'color' ? p.isDefaultColor : p.isDefaultBw
      ) ||
      printers[0];

    setJobs((prev) =>
      prev.map((j) =>
        j.id === jobId
          ? {
              ...j,
              status: 'printing',
              assignedPrinterId: chosenPrinter?.id,
              assignedPrinterName: chosenPrinter?.name,
            }
          : j
      )
    );

    void fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'printing',
        assignedPrinterId: chosenPrinter?.id,
        assignedPrinterName: chosenPrinter?.name,
      }),
    });

    if (chosenPrinter) {
      setPrinters((prev) =>
        prev.map((p) =>
          p.id === chosenPrinter.id
            ? { ...p, status: 'printing', jobsPrintedToday: p.jobsPrintedToday + 1 }
            : p
        )
      );
    }
  };

  const setCustomerPhone = (phone: string) => {
    setCustomerPhoneState(phone);
  };

  // Check URL parameters for direct QR scan (`?view=upload`), `/admin`, or job lookup on load
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const jobParam = params.get('job');
    if (jobParam) {
      openDirectPreview(jobParam);
    } else {
      setCurrentViewState(detectViewFromLocation());
    }
  }, []);

  const openDirectPreview = (jobId: string): boolean => {
    const clean = jobId.trim().toUpperCase();
    const found = jobs.find(
      (j) => j.id.toUpperCase() === clean || j.id.replace('SP-', '') === clean
    );

    if (found) {
      setActiveJobId(found.id);
      setCurrentView('direct_preview');
      const url = new URL(window.location.href);
      url.searchParams.set('job', found.id);
      window.history.replaceState({}, '', url.toString());
      return true;
    }
    return false;
  };

  const createJob = (jobData: Partial<PrintJob>): PrintJob => {
    const id = generateJobId();
    const pickupDigits =
      id.replace(/[^0-9]/g, '') || String(Math.floor(1000 + Math.random() * 9000));
    const isColorJob = jobData.options?.colorMode === 'color';
    const matchedPrinter =
      printers.find((p) => (isColorJob ? p.isDefaultColor : p.isDefaultBw)) ||
      printers[0];

    const isPaidJob = (jobData.payment?.status || 'paid') === 'paid';
    const shouldAutoSpool =
      isPaidJob && (jobData.status === 'printing' || shopSettings.autoPrintPaidJobs !== false);

    const newJob: PrintJob = {
      id,
      pickupCode: `PX-${pickupDigits}`,
      assignedPrinterId: matchedPrinter?.id,
      assignedPrinterName: matchedPrinter?.name || 'Connected Shop Printer',
      fileName: jobData.fileName || 'Document.pdf',
      fileSize: jobData.fileSize || 1024 * 350,
      fileType: jobData.fileType || 'pdf',
      fileDataUrl: jobData.fileDataUrl,
      pageCount: jobData.pageCount || 1,
      samplePages: jobData.samplePages || [
        {
          pageNumber: 1,
          title: jobData.fileName || 'Uploaded Document',
          contentSnippet: 'Rendered print spool contents ready for physical output release.',
          hasChartsOrImages: true,
          accentColor: '#2563EB',
        },
      ],
      createdAt: new Date().toISOString(),
      status: shouldAutoSpool ? 'printing' : 'queued',
      options: jobData.options || {
        colorMode: 'bw',
        paperSize: 'a4',
        orientation: 'auto',
        sides: 'simplex',
        copies: 1,
        pageRange: 'All',
        effectivePages: jobData.pageCount || 1,
        paperWeight: '75gsm',
      },
      pricing: jobData.pricing || {
        perPageRate: 2.0,
        pagesCost: 2.0,
        paperSurcharge: 0,
        subtotal: 2.0,
        total: 2.0,
      },
      payment: jobData.payment || {
        method: 'counter',
        status: 'pending',
      },
      customer: jobData.customer || {
        name: 'Walk-in Customer',
        phone: customerPhone,
      },
      stationId: shopSettings.stationCode,
      notes: jobData.notes,
    };

    setJobs((prev) => [newJob, ...prev]);
    setActiveJobId(newJob.id);

    void fetch('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newJob),
    });

    if (shouldAutoSpool) {
      if (matchedPrinter) {
        setPrinters((prev) =>
          prev.map((p) =>
            p.id === matchedPrinter.id
              ? { ...p, status: 'printing', jobsPrintedToday: p.jobsPrintedToday + 1 }
              : p
          )
        );
      }
    }

    return newJob;
  };

  const updateJobDetails = (jobId: string, updates: Partial<PrintJob>) => {
    setJobs((prev) =>
      prev.map((j) => (j.id === jobId ? { ...j, ...updates } : j))
    );
    void fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
  };

  const updateJobStatus = (jobId: string, status: JobStatus) => {
    setJobs((prev) =>
      prev.map((j) => (j.id === jobId ? { ...j, status } : j))
    );
    void fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
  };

  const advanceJobStatus = (jobId: string) => {
    const target = jobs.find((j) => j.id === jobId);
    if (!target) return;
    let nextStatus: JobStatus = target.status;
    if (target.status === 'queued') nextStatus = 'printing';
    else if (target.status === 'printing') nextStatus = 'ready';
    else if (target.status === 'ready') nextStatus = 'completed';
    else if (target.status === 'completed') nextStatus = 'queued';

    updateJobStatus(jobId, nextStatus);
  };

  const markPayment = (
    jobId: string,
    status: PaymentStatus,
    method?: PaymentMethod,
    txId?: string
  ) => {
    const target = jobs.find((j) => j.id === jobId);
    const updatedPayment = {
      ...(target?.payment || { method: 'upi' as PaymentMethod, status }),
      status,
      method: method || target?.payment.method || 'upi',
      transactionId: txId || target?.payment.transactionId,
      paidAt: status === 'paid' ? new Date().toISOString() : target?.payment.paidAt,
    };

    setJobs((prev) =>
      prev.map((j) => (j.id === jobId ? { ...j, payment: updatedPayment } : j))
    );

    void fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payment: updatedPayment }),
    });
  };

  const markJobPaidAndPrint = (
    jobId: string,
    method: PaymentMethod = 'counter',
    upiApp?: 'gpay' | 'phonepe' | 'paytm' | 'bhim',
    txId?: string
  ) => {
    const targetJob = jobs.find((j) => j.id === jobId);
    const chosenPrinter =
      printers.find((p) =>
        targetJob?.options.colorMode === 'color' ? p.isDefaultColor : p.isDefaultBw
      ) || printers[0];

    const updatedPayment = {
      ...(targetJob?.payment || { method, status: 'paid' as PaymentStatus }),
      method,
      upiApp: method === 'upi' ? upiApp || targetJob?.payment.upiApp || 'gpay' : undefined,
      status: 'paid' as PaymentStatus,
      transactionId: txId || targetJob?.payment.transactionId,
      paidAt: new Date().toISOString(),
    };

    const updatedCustomer =
      method === 'counter'
        ? { name: 'Walk-in Customer', phone: 'Paid by Cash' }
        : { name: 'Walk-in Customer', phone: 'Paid via UPI' };

    setJobs((prev) =>
      prev.map((j) =>
        j.id === jobId
          ? {
              ...j,
              payment: updatedPayment,
              customer: updatedCustomer,
              status: 'printing',
              assignedPrinterId: chosenPrinter?.id || j.assignedPrinterId,
              assignedPrinterName: chosenPrinter?.name || j.assignedPrinterName,
            }
          : j
      )
    );

    void fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        payment: updatedPayment,
        customer: updatedCustomer,
        status: 'printing',
        assignedPrinterId: chosenPrinter?.id,
        assignedPrinterName: chosenPrinter?.name,
      }),
    });

    if (chosenPrinter) {
      setPrinters((prev) =>
        prev.map((p) =>
          p.id === chosenPrinter.id
            ? { ...p, status: 'printing', jobsPrintedToday: p.jobsPrintedToday + 1 }
            : p
        )
      );
    }
  };

  const cancelJob = (jobId: string) => {
    if (spoolTimersRef.current[jobId]) {
      clearTimeout(spoolTimersRef.current[jobId]);
      delete spoolTimersRef.current[jobId];
    }
    setJobs((prev) => prev.filter((j) => j.id !== jobId));
    void fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
      method: 'DELETE',
    });
  };

  const updatePricing = (newConfig: PricingConfig, options?: { immediate?: boolean }) => {
    shopUpdateSeqRef.current += 1;
    setPricingConfig(newConfig);
    if (debouncedPricingTimerRef.current) {
      clearTimeout(debouncedPricingTimerRef.current);
      debouncedPricingTimerRef.current = null;
    }
    if (options?.immediate) {
      void persistShopUpdateToBackend({ pricingConfig: newConfig });
    } else {
      debouncedPricingTimerRef.current = setTimeout(() => {
        debouncedPricingTimerRef.current = null;
        void persistShopUpdateToBackend({ pricingConfig: newConfig });
      }, 350);
    }
  };

  const updateShopSettings = (
    newSettings: ShopSettings,
    options?: { removePaymentQr?: boolean; immediate?: boolean }
  ) => {
    shopUpdateSeqRef.current += 1;
    const isRemovingQr = Boolean(options?.removePaymentQr);
    let finalSettings = { ...newSettings };

    if (isRemovingQr) {
      clearPermanentQrFromStorage();
      finalSettings = {
        ...finalSettings,
        paymentQrDataUrl: '',
        paymentQrFileName: '',
      };
    } else if (finalSettings.paymentQrDataUrl && finalSettings.paymentQrDataUrl.length > 0) {
      writePermanentQrToStorage(finalSettings.paymentQrDataUrl, finalSettings.paymentQrFileName);
    } else {
      const savedQr = readPermanentQrFromStorage();
      if (savedQr) {
        finalSettings = {
          ...finalSettings,
          paymentQrDataUrl: savedQr.paymentQrDataUrl,
          paymentQrFileName: savedQr.paymentQrFileName,
        };
      }
    }

    setShopSettings(finalSettings, isRemovingQr);

    if (debouncedSettingsTimerRef.current) {
      clearTimeout(debouncedSettingsTimerRef.current);
      debouncedSettingsTimerRef.current = null;
    }

    if (isRemovingQr || options?.immediate || Boolean(newSettings.paymentQrDataUrl)) {
      void persistShopUpdateToBackend({
        shopSettings: finalSettings,
        removePaymentQr: isRemovingQr,
      });
    } else {
      debouncedSettingsTimerRef.current = setTimeout(() => {
        debouncedSettingsTimerRef.current = null;
        void persistShopUpdateToBackend({ shopSettings: finalSettings });
      }, 350);
    }
  };

  const resetToSampleData = () => {
    clearPermanentQrFromStorage();
    setJobs([]);
    setPricingConfig(DEFAULT_PRICING);
    setShopSettings(DEFAULT_SHOP_SETTINGS, true);
    setPrinters(INITIAL_SHOP_PRINTERS);
    setRegisteredShops([]);
    setShopSubscription(null);
    setSubscriptionHistory([]);
    setPlatformTransactions([]);
    setIsAdminAuthenticated(false);
    setAdminEmail('');
    localStorage.removeItem(SESSION_KEYS.ADMIN_AUTH);
    localStorage.removeItem(SESSION_KEYS.ADMIN_EMAIL);
    localStorage.removeItem(SESSION_KEYS.SHOP_SETTINGS_CACHE);
    localStorage.removeItem(SESSION_KEYS.PRICING_CONFIG_CACHE);
    void fetch('/api/admin/reset', { method: 'DELETE' });
  };

  const connectDesktopAppWithCode = async (
    code: string,
    options?: {
      replaceExisting?: boolean;
      computerName?: string;
      mainPrinter?: string;
      colorPrinter?: string;
    }
  ): Promise<{ ok: boolean; error?: string; device?: AgentDeviceInfo; maskedKey?: string }> => {
    try {
      const normalized = code.replace(/[\s-]+/g, '').trim();
      if (!/^\d{6}$/.test(normalized)) {
        return { ok: false, error: 'Please enter a valid 6-digit pairing code.' };
      }

      const res = await fetch('/api/agent/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: normalized,
          email: adminEmail,
          replaceExisting: options?.replaceExisting ?? false,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        return { ok: false, error: data.error || 'Failed to pair Windows Print Agent.' };
      }
      if (Array.isArray(data.agentDevices)) {
        setAgentDevices(data.agentDevices);
      } else if (data.device) {
        setAgentDevices((prev) => [
          data.device,
          ...prev.filter((d) => d.deviceId !== data.device.deviceId),
        ]);
      }
      await syncFromBackend();
      return {
        ok: true,
        device: data.device,
        maskedKey: data.maskedKey,
      };
    } catch {
      return { ok: false, error: 'Unable to reach backend server to connect Windows Print Agent.' };
    }
  };

  const rotateAgentDeviceKey = async (
    deviceId?: string
  ): Promise<{ ok: boolean; maskedKey?: string; error?: string }> => {
    // Token rotation requires proof of possession (Agent Bearer token or deviceId + DPAPI refreshToken).
    // If called from the browser UI without Agent credentials, guide the user cleanly without weakening /api/agent/rotate-key.
    try {
      const res = await fetch('/api/agent/rotate-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId, email: adminEmail }),
      });
      const data = await res.json();
      if (!res.ok) {
        return {
          ok: false,
          error:
            data.error ||
            'Key rotation requires Windows Agent proof of possession. Use Disconnect Agent and re-pair with a fresh 6-digit code if rotating from the browser.',
        };
      }
      if (Array.isArray(data.agentDevices)) {
        setAgentDevices(data.agentDevices);
      }
      await syncFromBackend();
      return { ok: true, maskedKey: data.maskedKey };
    } catch {
      return { ok: false, error: 'Unable to reach server to rotate agent key.' };
    }
  };

  const revokeAgentDevice = async (
    deviceId?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch('/api/agent/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId, email: adminEmail }),
      });
      const data = await res.json();
      if (!res.ok) {
        return { ok: false, error: data.error || 'Failed to revoke agent.' };
      }
      if (Array.isArray(data.agentDevices)) {
        setAgentDevices(data.agentDevices);
      } else if (deviceId) {
        setAgentDevices((prev) => prev.filter((d) => d.deviceId !== deviceId));
      } else {
        setAgentDevices([]);
      }
      await syncFromBackend();
      return { ok: true };
    } catch {
      return { ok: false, error: 'Unable to reach server to revoke agent.' };
    }
  };

  const updateAgentDevicePrinters = async (params: {
    deviceId?: string;
    defaultPrinter?: string;
    mainPrinter?: string;
    colorPrinter?: string;
    mainPrinterStatus?: 'ONLINE' | 'OFFLINE';
    colorPrinterStatus?: 'ONLINE' | 'OFFLINE';
    stationRunning?: boolean;
  }): Promise<boolean> => {
    try {
      const res = await fetch('/api/agent/printers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...params, email: adminEmail }),
      });
      if (!res.ok) return false;

      const data = await res.json();
      if (Array.isArray(data.shopPrinters)) {
        setPrinters(data.shopPrinters);
      }
      if (Array.isArray(data.agentDevices)) {
        setAgentDevices(data.agentDevices);
      }
      await syncFromBackend();
      return true;
    } catch {
      return false;
    }
  };

  const setAgentStationRunning = async (
    deviceId: string,
    stationRunning: boolean
  ): Promise<boolean> => {
    try {
      const res = await fetch('/api/agent/station-state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId, stationRunning, email: adminEmail }),
      });
      if (!res.ok) return false;
      const data = await res.json();
      if (Array.isArray(data.agentDevices)) {
        setAgentDevices(data.agentDevices);
      }
      await syncFromBackend();
      return true;
    } catch {
      return false;
    }
  };

  const refreshAgentPrinters = async (
    deviceId?: string
  ): Promise<{
    ok: boolean;
    count: number;
    message: string;
  }> => {
    try {
      const res = await fetch('/api/agent/refresh-printers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: adminEmail,
          ...(deviceId ? { deviceId } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        return {
          ok: false,
          count: printers.length,
          message: data.error || 'Failed to refresh physical printers.',
        };
      }
      if (Array.isArray(data.shopPrinters)) {
        setPrinters(data.shopPrinters);
      }
      if (Array.isArray(data.agentDevices)) {
        setAgentDevices(data.agentDevices);
      }
      await syncFromBackend();
      const count = Array.isArray(data.shopPrinters) ? data.shopPrinters.length : printers.length;
      return {
        ok: true,
        count,
        message:
          count > 0
            ? `Synchronized ${count} physical Windows printer${count === 1 ? '' : 's'}.`
            : 'No physical Windows printers detected yet. Start the Windows Print Agent with a connected printer.',
      };
    } catch {
      return {
        ok: false,
        count: printers.length,
        message: 'Could not reach server to refresh printers.',
      };
    }
  };

  const triggerAgentTestPrint = async (
    printerName?: string,
    colorMode: 'bw' | 'color' = 'bw',
    deviceId?: string
  ): Promise<{ ok: boolean; message: string; error?: string; spoolerJobId?: number }> => {
    try {
      const res = await fetch('/api/agent/test-print', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: adminEmail,
          printerName,
          colorMode,
          ...(deviceId ? { deviceId } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const errMsg =
          data.error || 'Failed to submit test print. Verify a physical printer is connected and online.';
        return { ok: false, message: errMsg, error: errMsg };
      }

      const queuedJob = data.job as PrintJob | undefined;
      if (!queuedJob) {
        return {
          ok: false,
          message: 'Server did not create a test print job.',
          error: 'Server did not create a test print job.',
        };
      }

      setJobs((prev) => [queuedJob, ...prev]);

      // Check if the paired Windows Agent claims and submits the job via backend polling within 5 seconds
      const hasOnlineAgent = agentDevices.some(
        (d) => d.status === 'online' || d.status === 'degraded'
      );
      if (!hasOnlineAgent) {
        return {
          ok: false,
          message:
            'PrintXpress Windows Agent is not running or paired. Start the Windows Agent on your counter PC to print.',
          error: 'Windows Print Agent is offline.',
        };
      }

      for (let attempt = 0; attempt < 5; attempt++) {
        await new Promise((r) => setTimeout(r, 900));
        const checkRes = await fetch(
          `/api/shop/bootstrap${adminEmail ? `?email=${encodeURIComponent(adminEmail)}` : ''}`
        );
        if (checkRes.ok) {
          const boot = await checkRes.json();
          const updatedJob = Array.isArray(boot.jobs)
            ? (boot.jobs as PrintJob[]).find((j) => j.id === queuedJob.id)
            : undefined;
          if (updatedJob) {
            if (
              updatedJob.agentState === 'PRINT_SUBMITTED' ||
              updatedJob.agentState === 'PRINTING' ||
              updatedJob.agentState === 'COMPLETED' ||
              updatedJob.status === 'completed'
            ) {
              await syncFromBackend();
              return {
                ok: true,
                spoolerJobId: updatedJob.spoolerJobId,
                message: `Test print submitted to Windows printer "${
                  updatedJob.assignedPrinterName || printerName
                }"${updatedJob.spoolerJobId ? ` (Spooler Job #${updatedJob.spoolerJobId})` : ''}.`,
              };
            }
            if (
              updatedJob.agentState === 'FAILED' ||
              updatedJob.agentState === 'NEEDS_ATTENTION'
            ) {
              await syncFromBackend();
              const err =
                updatedJob.agentErrorMessage ||
                `Windows Spooler reported an error on "${
                  updatedJob.assignedPrinterName || printerName
                }".`;
              return { ok: false, message: err, error: err };
            }
          }
        }
      }

      await syncFromBackend();
      return {
        ok: false,
        message:
          'Test print is queued, but the Windows Agent has not claimed it yet. Make sure PrintXpress Windows Agent is running in your Windows system tray.',
        error: 'Windows Agent did not respond within 5 seconds.',
      };
    } catch {
      return {
        ok: false,
        message: 'Network error while requesting test print.',
        error: 'Network error while requesting test print.',
      };
    }
  };

  const unpairAgentDevice = async (deviceId: string): Promise<void> => {
    await revokeAgentDevice(deviceId);
  };

  const releaseOrRetryAgentJob = async (jobId: string): Promise<void> => {
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/release`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (res.ok) {
        const data = await res.json();
        if (data.job) {
          setJobs((prev) => prev.map((j) => (j.id === jobId ? data.job : j)));
        }
      }
    } catch {
      // ignore error
    }
  };

  const currentJob = jobs.find((j) => j.id === activeJobId) || null;

  const computedPaperTrayStatus: PaperTrayStatus = React.useMemo(() => {
    const totalPapersLoaded =
      typeof shopSettings.totalPapersLoaded === 'number' && shopSettings.totalPapersLoaded >= 0
        ? shopSettings.totalPapersLoaded
        : backendPaperTrayStatus?.totalPapersLoaded ?? 500;

    const validJobs = jobs.filter(
      (j) => j.status !== 'cancelled' && j.payment?.status === 'paid'
    );
    const totalPapersPrinted = validJobs.reduce(
      (sum, j) => sum + (j.options?.effectivePages || j.pageCount || 1) * (j.options?.copies || 1),
      0
    );

    const remainingPapers = Math.max(0, totalPapersLoaded - totalPapersPrinted);
    const remainingPercent =
      totalPapersLoaded > 0
        ? Math.max(
            0,
            Math.min(100, Number(((remainingPapers / totalPapersLoaded) * 100).toFixed(1)))
          )
        : 0;

    const alertThresholdPercent = backendPaperTrayStatus?.alertThresholdPercent ?? 10;
    const isLowPaperAlert = remainingPercent < alertThresholdPercent;

    let alertMessage: string | null = null;
    if (remainingPapers === 0) {
      alertMessage = `Out of Paper Alert: Printer paper tray is empty (0 of ${totalPapersLoaded} sheets remaining — 0%). Please notify the counter staff to reload paper.`;
    } else if (isLowPaperAlert) {
      alertMessage = `Low Paper Alert: Remaining paper count has fallen below 10% (${remainingPapers} of ${totalPapersLoaded} sheets left — ${remainingPercent}%).`;
    }

    return {
      totalPapersLoaded,
      totalPapersPrinted,
      remainingPapers,
      remainingPercent,
      isLowPaperAlert,
      alertThresholdPercent,
      alertMessage: backendPaperTrayStatus?.isLowPaperAlert === isLowPaperAlert && backendPaperTrayStatus?.alertMessage
        ? backendPaperTrayStatus.alertMessage
        : alertMessage,
      updatedAt: backendPaperTrayStatus?.updatedAt || new Date().toISOString(),
    };
  }, [shopSettings.totalPapersLoaded, jobs, backendPaperTrayStatus]);

  return (
    <PrintContext.Provider
      value={{
        jobs,
        currentJob,
        activeJobId,
        currentView,
        uploadFlowMode,
        setUploadFlowMode,
        activePortalTab,
        setActivePortalTab,
        pricingConfig,
        shopSettings,
        printers,
        paperTrayStatus: computedPaperTrayStatus,
        addCustomPrinter,
        removePrinter,
        togglePrinterStatus,
        setDefaultPrinter,
        sendJobToPrinter,
        scannerModalOpen,
        howToUploadModalOpen,
        customerPhone,
        shopSubscription,
        subscriptionHistory,
        platformTransactions,
        serverCurrentTime,
        testClockOffsetMs,
        checkTrialEligibility,
        triggerBackendTestClock,
        isWebsiteAdminAuthenticated,
        websiteAdminEmail,
        loginWebsiteAdmin,
        changeWebsiteAdminPassword,
        logoutWebsiteAdmin,
        platformUpiId,
        platformPaymentQrDataUrl,
        platformPaymentQrFileName,
        registeredShops,
        updatePlatformUpiId,
        updatePlatformPaymentQr,
        deleteRegisteredShop,
        refreshPlatformOverview,
        isAdminAuthenticated,
        adminEmail,
        loginAdmin,
        changeShopPassword,
        registerNewShop,
        logoutAdmin,
        setCustomerPhone,
        setCurrentView,
        setScannerModalOpen,
        setHowToUploadModalOpen,
        createJob,
        updateJobDetails,
        updateJobStatus,
        advanceJobStatus,
        markPayment,
        markJobPaidAndPrint,
        cancelJob,
        updatePricing,
        updateShopSettings,
        openDirectPreview,
        resetToSampleData,
        agentDevices,
        agentPairingCodes,
        connectDesktopAppWithCode,
        rotateAgentDeviceKey,
        revokeAgentDevice,
        updateAgentDevicePrinters,
        setAgentStationRunning,
        refreshAgentPrinters,
        triggerAgentTestPrint,
        unpairAgentDevice,
        releaseOrRetryAgentJob,
      }}
    >
      {children}
    </PrintContext.Provider>
  );
};

export const usePrint = () => {
  const context = useContext(PrintContext);
  if (!context) {
    throw new Error('usePrint must be used within a PrintProvider');
  }
  return context;
};
