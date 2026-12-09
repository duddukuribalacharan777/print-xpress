import { PrintOptions, PricingBreakdown, PricingConfig } from '../types/print';

export const parsePageRange = (rangeStr: string, totalPages: number): { count: number; valid: boolean; error?: string } => {
  const clean = rangeStr.trim();
  if (!clean || clean.toLowerCase() === 'all') {
    return { count: totalPages, valid: true };
  }

  const parts = clean.split(',').map((p) => p.trim()).filter(Boolean);
  const selectedPages = new Set<number>();

  for (const part of parts) {
    if (part.includes('-')) {
      const [startStr, endStr] = part.split('-').map((s) => s.trim());
      const start = parseInt(startStr, 10);
      const end = parseInt(endStr, 10);

      if (isNaN(start) || isNaN(end) || start < 1 || end > totalPages || start > end) {
        return { count: 0, valid: false, error: `Invalid range "${part}". Must be between 1 and ${totalPages}.` };
      }

      for (let p = start; p <= end; p++) {
        selectedPages.add(p);
      }
    } else {
      const page = parseInt(part, 10);
      if (isNaN(page) || page < 1 || page > totalPages) {
        return { count: 0, valid: false, error: `Page ${part} is out of bounds (1–${totalPages}).` };
      }
      selectedPages.add(page);
    }
  }

  if (selectedPages.size === 0) {
    return { count: 0, valid: false, error: 'No valid pages selected.' };
  }

  return { count: selectedPages.size, valid: true };
};

export const calculateJobPricing = (
  options: PrintOptions,
  config: PricingConfig
): PricingBreakdown => {
  const { colorMode, sides, copies, effectivePages, paperWeight, paperSize } = options;

  let perPageRate = colorMode === 'color' ? config.baseColorRate : config.baseBwRate;

  if (config.sheetRates) {
    const isA3 = paperSize === 'a3';
    const isColor = colorMode === 'color';
    const isDouble = sides === 'duplex';

    if (isA3) {
      if (isColor) {
        perPageRate = isDouble ? config.sheetRates.a3_color_double : config.sheetRates.a3_color_single;
      } else {
        perPageRate = isDouble ? config.sheetRates.a3_bw_double : config.sheetRates.a3_bw_single;
      }
    } else {
      if (isColor) {
        perPageRate = isDouble ? config.sheetRates.a4_color_double : config.sheetRates.a4_color_single;
      } else {
        perPageRate = isDouble ? config.sheetRates.a4_bw_double : config.sheetRates.a4_bw_single;
      }
    }
  }

  const totalPagesCost = effectivePages * perPageRate * copies;

  // Paper surcharge (applied per sheet)
  const paperSurchargeUnit = config.paperSurcharges[paperWeight] || 0;
  const sheetsPerCopy = sides === 'duplex' ? Math.ceil(effectivePages / 2) : effectivePages;
  const totalPaperSurcharge = sheetsPerCopy * paperSurchargeUnit * copies;

  const subtotal = totalPagesCost + totalPaperSurcharge;
  const total = subtotal;

  return {
    perPageRate,
    pagesCost: Math.round(totalPagesCost * 100) / 100,
    paperSurcharge: Math.round(totalPaperSurcharge * 100) / 100,
    subtotal: Math.round(subtotal * 100) / 100,
    total: Math.round(total * 100) / 100,
  };
};

export const formatCurrency = (amount: number, symbol = '₹'): string => {
  return `${symbol}${amount.toFixed(2)}`;
};

export const generateJobId = (): string => {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `SP-${num}`;
};
