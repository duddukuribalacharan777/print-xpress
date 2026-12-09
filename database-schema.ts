import type {
  AgentDeviceInfo,
  AgentPairingCodeInfo,
  PaperTrayStatus,
  PricingConfig,
  PrintJob,
  ShopPrinter,
  ShopSettings,
  ShopSubscription,
  SubscriptionTransaction,
} from './src/types/print.ts';

export interface StoredShopAccount {
  id: string;
  email: string;
  passwordHash?: string;
  password?: string;
  shopSettings: ShopSettings;
  pricingConfig: PricingConfig;
  printers: ShopPrinter[];
  subscription: ShopSubscription;
  paperTrayStatus?: PaperTrayStatus;
  createdAt: string;
}

export interface StoredAgentDevice extends AgentDeviceInfo {
  accessTokenHash: string;
  refreshTokenHash: string;
  accessTokenExpiresAt: string;
  previousAccessTokenHashes?: string[];
  revokedAt?: string;
}

export interface StoredAgentPairingCode extends AgentPairingCodeInfo {
  pendingDelivery?: {
    deviceId: string;
    shopId: string;
    shopName: string;
    shopEmail: string;
    stationCode: string;
    accessToken: string;
    refreshToken: string;
    accessTokenExpiresAt: string;
    maskedKey: string;
    pollIntervalSeconds: number;
  };
}

export interface PlatformSettings {
  planPaymentUpiId: string;
  planPaymentQrDataUrl?: string;
  planPaymentQrFileName?: string;
  planPaymentQrObjectKey?: string;
  planPaymentQrContentType?: string;
  planPaymentQrSha256?: string;
  planPaymentQrSizeBytes?: number;
  pendingR2CleanupKeys?: string[];
  adminEmail: string;
  adminPasswordHash?: string;
  adminPassword?: string;
  testClockOffsetMs?: number;
}

export interface PendingPaymentOrder {
  orderId: string;
  email: string;
  planType: 'monthly' | 'yearly';
  amountInr: number;
  currency: 'INR';
  signatureToken: string;
  createdAt: string;
  consumed: boolean;
}

export interface DatabaseSchema {
  platformSettings: PlatformSettings;
  shops: StoredShopAccount[];
  jobs: PrintJob[];
  usedTrialEmails: string[];
  transactions: SubscriptionTransaction[];
  processedTransactionIds: string[];
  pendingOrders: PendingPaymentOrder[];
  agentPairingCodes: StoredAgentPairingCode[];
  agentDevices: StoredAgentDevice[];
}

export const DEFAULT_PLATFORM_QR_URL =
  '/assets/aistudio/WhatsApp_Image_2026-11-13_at_3.38.35_PM_53a3a511.jpeg';

export const INITIAL_SHOP_PRINTERS: ShopPrinter[] = [];

export const DEFAULT_PRICING: PricingConfig = {
  baseBwRate: 2.0,
  baseColorRate: 10.0,
  duplexDiscountPercent: 15,
  paperSurcharges: {
    '75gsm': 0,
    '100gsm': 2.0,
    '180gsm_glossy': 15.0,
  },
  sheetRates: {
    enableA4: true,
    enableA3: true,
    enableColor: true,
    enableDuplex: true,
    a4_bw_single: 2.0,
    a4_bw_double: 1.5,
    a4_color_single: 10.0,
    a4_color_double: 8.0,
    a3_bw_single: 5.0,
    a3_bw_double: 4.0,
    a3_color_single: 15.0,
    a3_color_double: 12.0,
  },
  currencySymbol: '₹',
};

export const DEFAULT_SHOP_SETTINGS: ShopSettings = {
  shopName: 'PrintXpress Shop',
  ownerName: 'Shop Owner',
  counterName: 'Main Counter',
  shopSlug: 'printxpress',
  websiteDomain: '',
  address: 'Main Campus',
  contactPhone: '',
  upiId: 'printxpress@upi',
  stationCode: 'PRINTXPRESS-01',
  operatingHours: '8:00 AM – 10:30 PM Daily',
  planName: 'Monthly Plan',
  autoPrintPaidJobs: true,
  totalPapersLoaded: 500,
  bankAccountName: '',
  bankName: '',
  bankAccountNumber: '',
  bankIfsc: '',
  orderCoverSlips: true,
  skipSlipForSinglePage: true,
  holdSpecialPaperPrints: true,
};

export const DEFAULT_PLATFORM_SETTINGS: PlatformSettings = {
  planPaymentUpiId: 'printxpress@upi',
  planPaymentQrDataUrl: DEFAULT_PLATFORM_QR_URL,
  planPaymentQrFileName: 'PrintXpress_Plan_Payment_QR.jpeg',
  adminEmail: 'duddukuribalacharan777@gmail.com',
  testClockOffsetMs: 0,
};

export function createEmptyDatabase(): DatabaseSchema {
  return {
    platformSettings: { ...DEFAULT_PLATFORM_SETTINGS },
    shops: [],
    jobs: [],
    usedTrialEmails: [],
    transactions: [],
    processedTransactionIds: [],
    pendingOrders: [],
    agentPairingCodes: [],
    agentDevices: [],
  };
}
