import { PrintJob, PricingConfig, ShopSettings, ShopPrinter } from '../types/print';

export const INITIAL_SHOP_PRINTERS: ShopPrinter[] = [];

export const DEFAULT_PRICING: PricingConfig = {
  baseBwRate: 2.0, // ₹2.00 per page for Black & White
  baseColorRate: 10.0, // ₹10.00 per page for Color
  duplexDiscountPercent: 15, // 15% duplex discount
  paperSurcharges: {
    '75gsm': 0,
    '100gsm': 2.0, // ₹2.00 per sheet for 100 GSM bond
    '180gsm_glossy': 15.0, // ₹15.00 per sheet for glossy photo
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
};

export const INITIAL_SEED_JOBS: PrintJob[] = [];
