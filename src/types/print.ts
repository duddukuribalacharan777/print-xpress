export type JobStatus = 'queued' | 'printing' | 'ready' | 'completed' | 'cancelled';
export type PaymentStatus = 'paid' | 'pending' | 'pay_at_counter' | 'refunded';
export type PaymentMethod = 'upi' | 'bank_qr' | 'card' | 'counter';
export type ColorMode = 'bw' | 'color';
export type PaperSize = 'a4' | 'a3' | 'letter' | 'legal';
export type Orientation = 'auto' | 'portrait' | 'landscape';
export type Sides = 'simplex' | 'duplex';
export type PaperWeight = '75gsm' | '100gsm' | '180gsm_glossy';

export type ShopPortalTab =
  | 'dashboard'
  | 'live_queue'
  | 'history'
  | 'printers'
  | 'desktop_app'
  | 'qr_display'
  | 'settings';

export type PrinterConnectionType =
  | 'USB (System Spooler)'
  | 'Wi-Fi / LAN (IPP)'
  | 'Ethernet / LAN'
  | 'Shared Network'
  | 'OS Default Printer';

export interface ShopPrinter {
  id: string;
  name: string;
  model: string;
  driverName?: string;
  portName?: string;
  connectionType: PrinterConnectionType;
  status: 'connected' | 'printing' | 'idle' | 'offline';
  supportsColor: boolean;
  supportsDuplex: boolean;
  paperSizes: PaperSize[];
  isDefaultBw?: boolean;
  isDefaultColor?: boolean;
  jobsPrintedToday: number;
  tonerLevelPercent: number;
  isFromAgent?: boolean;
  agentDeviceId?: string;
  computerName?: string;
}

export interface PrintOptions {
  colorMode: ColorMode;
  paperSize: PaperSize;
  orientation: Orientation;
  sides: Sides;
  copies: number;
  pageRange: string;
  effectivePages: number;
  paperWeight: PaperWeight;
}

export interface PricingBreakdown {
  perPageRate: number;
  pagesCost: number;
  paperSurcharge: number;
  subtotal: number;
  total: number;
}

export type AgentJobState =
  | 'READY'
  | 'DOWNLOADING'
  | 'PRINT_SUBMITTED'
  | 'PRINTING'
  | 'COMPLETED'
  | 'UNCERTAIN'
  | 'FAILED'
  | 'NEEDS_ATTENTION';

export interface AgentJobEvent {
  state: AgentJobState;
  timestamp: string;
  deviceId?: string;
  printerName?: string;
  spoolerJobId?: number;
  message?: string;
}

export interface AgentDiscoveredPrinterDetail {
  name: string;
  model?: string;
  portName?: string;
  driverName?: string;
  connectionType?: string;
  status: 'ONLINE' | 'OFFLINE';
  supportsColor: boolean;
  supportsDuplex: boolean;
  paperSizes: string[];
  isDefault?: boolean;
}

export interface AgentHeartbeatRecord {
  timestamp: string;
  status: 'online' | 'offline' | 'degraded' | 'needs_attention';
  mainPrinterStatus: 'ONLINE' | 'OFFLINE';
  colorPrinterStatus: 'ONLINE' | 'OFFLINE';
  currentActivity?: string;
  pendingJobsCount?: number;
}

export interface AgentDeviceInfo {
  deviceId: string;
  shopId: string;
  shopEmail: string;
  stationCode: string;
  agentName?: string;
  computerName?: string;
  deviceName: string;
  osVersion: string;
  agentVersion: string;
  defaultPrinter: string;
  mainPrinter?: string;
  colorPrinter?: string;
  mainPrinterStatus?: 'ONLINE' | 'OFFLINE';
  colorPrinterStatus?: 'ONLINE' | 'OFFLINE';
  discoveredPrinters: string[];
  printerDetails?: AgentDiscoveredPrinterDetail[];
  status: 'online' | 'offline' | 'degraded' | 'needs_attention';
  stationRunning?: boolean;
  currentActivity?: string;
  simulationMode?: boolean;
  pollIntervalSeconds: number;
  pendingJobsCount: number;
  completedJobsCount: number;
  successfulJobsCount?: number;
  failedJobsCount: number;
  lastSeenAt: string;
  lastHeartbeatAt?: string;
  pairedAt: string;
  lastError?: string | null;
  lastSyncError?: string | null;
  lastPrintError?: string | null;
  lastSyncAt?: string;
  windowsPrintersDetectedCount?: number;
  backendPrintersSyncedCount?: number;
  maskedKey?: string;
  heartbeatHistory?: AgentHeartbeatRecord[];
  revoked?: boolean;
}

export interface AgentSyncDiagnostics {
  agentConnected: boolean;
  connectionSource: 'local_bridge' | 'cloud_heartbeat' | 'none';
  shopId: string;
  shopName: string;
  shopEmail: string;
  stationCode: string;
  deviceId: string | null;
  computerName: string | null;
  agentVersion: string | null;
  osVersion: string | null;
  serverUrl: string | null;
  lastHeartbeatAt: string | null;
  lastSyncAt: string | null;
  windowsPrintersDetectedCount: number;
  backendPrintersSyncedCount: number;
  websitePrintersDisplayedCount: number;
  mainPrinter: string | null;
  colorPrinter: string | null;
  agentPrinters: AgentDiscoveredPrinterDetail[];
  shopPrinters: ShopPrinter[];
  syncMismatchDetected: boolean;
  syncMismatchReason: string | null;
  lastSyncError: string | null;
  lastPrintError: string | null;
}

export interface AgentPairingCodeInfo {
  code: string;
  shopId?: string;
  shopEmail?: string;
  stationCode?: string;
  deviceName?: string;
  computerName?: string;
  osVersion?: string;
  agentVersion?: string;
  mainPrinter?: string;
  colorPrinter?: string;
  discoveredPrinters?: string[];
  printerDetails?: AgentDiscoveredPrinterDetail[];
  createdAt: string;
  expiresAt: string;
  consumed: boolean;
  consumedByDeviceId?: string;
}

export interface PaymentDetails {
  method: PaymentMethod;
  status: PaymentStatus;
  upiApp?: 'gpay' | 'phonepe' | 'paytm' | 'bhim';
  transactionId?: string;
  transactionRef?: string;
  paidAt?: string;
  receiverBankSummary?: string;
  verifiedByServer?: boolean;
  webhookSignatureVerified?: boolean;
}

export interface CustomerInfo {
  name: string;
  phone: string;
  email?: string;
  notes?: string;
}

export interface DocumentPagePreview {
  pageNumber: number;
  title: string;
  contentSnippet: string;
  hasChartsOrImages?: boolean;
  accentColor?: string;
}

export interface PrintJob {
  id: string;               // e.g., "PX-4829"
  pickupCode?: string;      // e.g., "PX-4829"
  queueToken?: string;
  assignedPrinterId?: string;
  assignedPrinterName?: string;
  fileName: string;
  fileSize: number;         // in bytes
  fileType: 'pdf' | 'docx' | 'image' | 'text';
  fileDataUrl?: string;     // for uploaded images or generated preview
  fileSha256?: string;
  fileStorageKey?: string;
  fileStorageContentType?: string;
  fileStorageCleanupKeys?: string[];
  contentPreview?: string;
  pageCount: number;
  samplePages: DocumentPagePreview[];
  createdAt: string;
  status: JobStatus;
  options: PrintOptions;
  pricing: PricingBreakdown;
  payment: PaymentDetails;
  customer: CustomerInfo;
  stationId?: string;
  notes?: string;
  // Windows Print Agent lifecycle & atomic claim tracking
  agentState?: AgentJobState;
  agentUpdatedAt?: string;
  claimedByDeviceId?: string;
  claimedAt?: string;
  releasedByAdmin?: boolean;
  releasedByAdminAt?: string;
  spoolerJobId?: number;
  agentErrorMessage?: string;
  agentEvents?: AgentJobEvent[];
  isTestPrint?: boolean;
  includeCoverSlip?: boolean;
  heldForSpecialPaper?: boolean;
}

export interface DetailedSheetRates {
  enableA4: boolean;
  enableA3: boolean;
  enableColor: boolean;
  enableDuplex: boolean;
  a4_bw_single: number;
  a4_bw_double: number;
  a4_color_single: number;
  a4_color_double: number;
  a3_bw_single: number;
  a3_bw_double: number;
  a3_color_single: number;
  a3_color_double: number;
  enabledRates?: Record<string, boolean>;
}

export interface PricingConfig {
  baseBwRate: number;        // e.g. 2.0 (₹)
  baseColorRate: number;     // e.g. 10.0 (₹)
  duplexDiscountPercent: number; // e.g. 15% discount for duplex
  paperSurcharges: {
    '75gsm': number;
    '100gsm': number;
    '180gsm_glossy': number;
  };
  sheetRates: DetailedSheetRates;
  currencySymbol: string;    // "₹"
}

export interface ShopSettings {
  shopName: string;
  ownerName?: string;
  counterName: string;
  shopSlug: string;
  websiteDomain: string;
  address: string;
  contactPhone: string;
  upiId: string;
  stationCode: string;
  operatingHours: string;
  planName?: string;
  autoPrintPaidJobs?: boolean;
  totalPapersLoaded?: number;
  bankAccountName?: string;
  bankAccountNumber?: string;
  bankIfsc?: string;
  bankName?: string;
  paymentQrDataUrl?: string;
  paymentQrFileName?: string;
  orderCoverSlips?: boolean;
  skipSlipForSinglePage?: boolean;
  holdSpecialPaperPrints?: boolean;
}

export type SubscriptionStatus =
  | 'trial_active'
  | 'monthly_active'
  | 'yearly_active'
  | 'expired';

export type SubscriptionPlanType = 'free_trial' | 'monthly' | 'yearly';

export interface SubscriptionTransaction {
  transactionId: string;
  orderId: string;
  shopEmail: string;
  shopName: string;
  planType: SubscriptionPlanType;
  planName: '7-Day Free Trial' | 'Monthly Plan' | 'Yearly Plan';
  amountInr: number;
  currency: 'INR';
  paymentMethod: 'free_trial' | 'upi';
  upiApp?: 'gpay' | 'phonepe' | 'paytm' | 'bhim';
  paymentStatus: 'verified' | 'failed' | 'cancelled';
  signatureVerified: boolean;
  paidAt: string;
  validFrom: string;
  validUntil: string;
}

export interface ShopSubscription {
  userId: string;
  email: string;
  currentPlan: SubscriptionPlanType;
  planDisplayName: '7-Day Free Trial' | 'Monthly Plan' | 'Yearly Plan';
  priceInr: number;
  status: SubscriptionStatus;
  trialUsed: boolean;
  trialStartAt: string | null;
  trialEndAt: string | null;
  subscriptionStartAt: string;
  subscriptionEndAt: string;
  lastPaymentId: string | null;
  lastPaymentAmountInr: number;
  lastPaymentAt: string | null;
  updatedAt: string;
  remainingMs?: number;
  serverTime?: string;
}

export interface PaperTrayStatus {
  totalPapersLoaded: number;
  totalPapersPrinted: number;
  remainingPapers: number;
  remainingPercent: number;
  isLowPaperAlert: boolean;
  alertThresholdPercent: number;
  alertMessage: string | null;
  updatedAt: string;
}
