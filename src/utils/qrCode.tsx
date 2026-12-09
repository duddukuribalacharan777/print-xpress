import React from 'react';
import QRCode from 'qrcode';
import { QRCodeSVG as ZpaoQRCodeSVG, QRCodeCanvas as ZpaoQRCodeCanvas } from 'qrcode.react';
import ReactQRCode from 'react-qr-code';
import { Printer } from 'lucide-react';
import {
  isInvalidOrEditorUrl,
  getProductionBaseUrl,
  attachDirectPhoneAccessParams,
} from './appUrl';

export type QrEngineType = 'qrcode.react' | 'react-qr-code' | 'canvas';

interface QRCodeSVGProps {
  value: string;
  size?: number;
  fgColor?: string;
  bgColor?: string;
  includeMargin?: boolean;
  className?: string;
  label?: string;
  showBrandBadge?: boolean;
  engine?: QrEngineType;
}

export interface ReceiverBankPaymentParams {
  mode: 'bank_ifsc' | 'upi_id';
  accountHolderName: string;
  bankName?: string;
  accountNumber?: string;
  ifscCode?: string;
  upiId?: string;
  amount: number;
  orderNote?: string;
}

/**
 * Generates an NPCI-compliant real-time payment URI from receiver bank details
 * (Account Number + IFSC or UPI VPA).
 */
export const buildReceiverPaymentQrPayload = (params: ReceiverBankPaymentParams): string => {
  const cleanName = (params.accountHolderName || 'PrintXpress').trim();
  const formattedAmount = Math.max(0, Number(params.amount || 0)).toFixed(2);
  const note = (params.orderNote || 'PrintXpress Order').trim();

  if (params.mode === 'bank_ifsc') {
    const acct = (params.accountNumber || '').replace(/[^0-9a-zA-Z]/g, '');
    const ifsc = (params.ifscCode || '').replace(/[^0-9a-zA-Z]/g, '').toUpperCase();
    if (acct && ifsc) {
      const npciBankVpa = `${acct}@${ifsc}.ifsc.npci`;
      return `upi://pay?pa=${encodeURIComponent(npciBankVpa)}&pn=${encodeURIComponent(cleanName)}&am=${encodeURIComponent(formattedAmount)}&cu=INR&tn=${encodeURIComponent(note)}`;
    }
  }

  const vpa = (params.upiId || 'printxpress@hdfcbank').trim();
  return `upi://pay?pa=${encodeURIComponent(vpa)}&pn=${encodeURIComponent(cleanName)}&am=${encodeURIComponent(formattedAmount)}&cu=INR&tn=${encodeURIComponent(note)}`;
};

/**
 * Sanitizes any QR target string to guarantee that if an application URL is provided,
 * it points strictly to the live reachable PrintXpress application URL
 * and never to unresolvable placeholder domains or the AI Studio editor wrapper.
 * Preserves UPI deep links (`upi://pay?...`) and job pickup codes intact.
 */
export const sanitizeQrTargetUrl = (rawValue: string): string => {
  if (!rawValue || !rawValue.trim()) {
    return attachDirectPhoneAccessParams(getProductionBaseUrl());
  }

  const trimmed = rawValue.trim();

  // Preserve UPI payment URIs intact so GPay / PhonePe / Paytm / BHIM scan them natively
  if (/^upi:\/\//i.test(trimmed)) {
    return trimmed;
  }

  // Keep non-URL job tokens or session tokens (e.g., SP-9201, SES-4821-K9) intact
  if (!trimmed.includes('://') && !trimmed.includes('.') && !trimmed.startsWith('/')) {
    return trimmed;
  }

  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);

    if (
      isInvalidOrEditorUrl(parsed.hostname) ||
      isInvalidOrEditorUrl(parsed.href) ||
      parsed.hostname.startsWith('ais-dev-')
    ) {
      const prodBase = getProductionBaseUrl();
      const target = new URL(prodBase);

      parsed.searchParams.forEach((val, key) => {
        if (
          key !== 'showAssistant' &&
          key !== 'showPreview' &&
          key !== 'appParams' &&
          key !== 'shop'
        ) {
          target.searchParams.set(key, val);
        }
      });

      if (parsed.pathname && parsed.pathname !== '/' && !parsed.pathname.startsWith('/apps/')) {
        target.pathname = parsed.pathname;
      }

      return attachDirectPhoneAccessParams(target.toString());
    }

    return attachDirectPhoneAccessParams(parsed.toString());
  } catch {
    return attachDirectPhoneAccessParams(getProductionBaseUrl());
  }
};

/**
 * Generates a high-DPI PNG Data URL using `soldair/node-qrcode` (`qrcode` package).
 */
export const generateQRCodeDataUrl = async (
  value: string,
  options: {
    size?: number;
    fgColor?: string;
    bgColor?: string;
    includeMargin?: boolean;
    errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H';
  } = {}
): Promise<string> => {
  const safeValue = sanitizeQrTargetUrl(value);
  const {
    size = 240,
    fgColor = '#0F172A',
    bgColor = '#FFFFFF',
    includeMargin = true,
    errorCorrectionLevel = 'H',
  } = options;

  return QRCode.toDataURL(safeValue, {
    width: Math.max(size * 2, 512),
    margin: includeMargin ? 2 : 1,
    color: {
      dark: fgColor,
      light: bgColor,
    },
    errorCorrectionLevel,
  });
};

/**
 * Multi-Engine Real-Time QR Code Component powered by open-source GitHub repositories:
 * 1. `zpao/qrcode.react` (`QRCodeSVG` & `QRCodeCanvas`)
 * 2. `rosskhanas/react-qr-code` (`ReactQRCode`)
 * 3. `soldair/node-qrcode` (`QRCode.toDataURL`)
 */
export const QRCodeSVG: React.FC<QRCodeSVGProps> = ({
  value,
  size = 180,
  fgColor = '#0F172A',
  bgColor = '#FFFFFF',
  includeMargin = true,
  className = '',
  label,
  showBrandBadge = true,
  engine = 'qrcode.react',
}) => {
  const safeValue = sanitizeQrTargetUrl(value);
  const badgeSize = Math.max(22, Math.round(size * 0.17));
  const iconSize = Math.max(12, Math.round(badgeSize * 0.56));

  return (
    <div className={`inline-flex flex-col items-center select-none ${className}`}>
      <div className="relative inline-flex items-center justify-center p-2.5 bg-white rounded-xl border border-slate-200 shadow-xs">
        {engine === 'react-qr-code' ? (
          <div style={{ background: bgColor, padding: includeMargin ? 8 : 0 }}>
            <ReactQRCode
              value={safeValue}
              size={size}
              fgColor={fgColor}
              bgColor={bgColor}
              level={showBrandBadge ? 'H' : 'M'}
            />
          </div>
        ) : engine === 'canvas' ? (
          <ZpaoQRCodeCanvas
            value={safeValue}
            size={size}
            fgColor={fgColor}
            bgColor={bgColor}
            marginSize={includeMargin ? 2 : 0}
            level={showBrandBadge ? 'H' : 'M'}
          />
        ) : (
          <ZpaoQRCodeSVG
            value={safeValue}
            size={size}
            fgColor={fgColor}
            bgColor={bgColor}
            marginSize={includeMargin ? 2 : 0}
            level={showBrandBadge ? 'H' : 'M'}
          />
        )}

        {showBrandBadge && size >= 110 && (
          <div
            style={{ width: badgeSize, height: badgeSize }}
            className="absolute bg-blue-600 text-white rounded-lg border-2 border-white shadow-sm flex items-center justify-center pointer-events-none"
          >
            <Printer style={{ width: iconSize, height: iconSize }} />
          </div>
        )}
      </div>
      {label && (
        <span className="mt-2 text-xs font-mono font-medium text-slate-500 uppercase tracking-wider">
          {label}
        </span>
      )}
    </div>
  );
};
