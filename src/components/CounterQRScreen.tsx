import React, { useState, useEffect } from 'react';
import { usePrint } from '../context/PrintContext';
import {
  Download,
  Monitor,
  Check,
  ExternalLink,
  Printer,
  Copy,
  ShieldCheck,
  AlertCircle,
  Globe,
} from 'lucide-react';
import { QRCodeSVG, generateQRCodeDataUrl } from '../utils/qrCode';
import {
  getProductionBaseUrl,
  buildCounterQrUrl,
  setCustomPublishedUrl,
  isInvalidOrEditorUrl,
  normalizeProductionOrigin,
} from '../utils/appUrl';
import { PrintableA4Poster } from './PrintableA4Poster';

export const CounterQRScreen: React.FC = () => {
  const { shopSettings, updateShopSettings, setCurrentView } = usePrint();

  const [shopName, setShopName] = useState(() => {
    const current = shopSettings.shopName || 'PrintXpress';
    if (
      current.toLowerCase().includes('shreenija') ||
      current.toLowerCase().includes('quickprint')
    ) {
      return 'PrintXpress';
    }
    return current;
  });

  const [websiteDomain, setWebsiteDomain] = useState(() => {
    return getProductionBaseUrl(shopSettings.websiteDomain);
  });

  const [qrTargetMode, setQrTargetMode] = useState<'base' | 'upload'>('upload');
  const [isEditingShop, setIsEditingShop] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [posterDownloaded, setPosterDownloaded] = useState(false);
  const [showPosterModal, setShowPosterModal] = useState(false);

  // Dynamic QR target URL pointing specifically to the live reachable PrintXpress app
  const dynamicQrUrl = buildCounterQrUrl({
    preferredDomain: websiteDomain,
    shopSlug: shopName,
    includeUploadRoute: qrTargetMode === 'upload',
  });

  useEffect(() => {
    const syncUrl = () => {
      const updatedBase = getProductionBaseUrl(shopSettings.websiteDomain);
      setWebsiteDomain(updatedBase);
    };
    window.addEventListener('printxpress_url_changed', syncUrl);
    return () => window.removeEventListener('printxpress_url_changed', syncUrl);
  }, [shopSettings.websiteDomain]);

  const handleSaveShopInfo = (e: React.FormEvent) => {
    e.preventDefault();
    setUrlError(null);

    const rawDomain = websiteDomain.trim();
    if (!rawDomain) {
      setCustomPublishedUrl('');
      const defaultLive = getProductionBaseUrl();
      setWebsiteDomain(defaultLive);
      updateShopSettings({
        ...shopSettings,
        shopName: shopName.trim() || 'PrintXpress',
        shopSlug: (shopName.trim() || 'printxpress').toLowerCase().replace(/\s+/g, '-'),
        websiteDomain: '',
      });
      setIsEditingShop(false);
      return;
    }

    if (isInvalidOrEditorUrl(rawDomain)) {
      setUrlError(
        'Please enter a reachable live HTTPS domain, or leave blank to use the built-in PrintXpress live server.'
      );
      return;
    }

    const normalized = normalizeProductionOrigin(rawDomain);
    if (!normalized) {
      setUrlError('Please enter a valid reachable HTTPS URL.');
      return;
    }

    setCustomPublishedUrl(normalized);
    setWebsiteDomain(normalized);

    updateShopSettings({
      ...shopSettings,
      shopName: shopName.trim() || 'PrintXpress',
      shopSlug: (shopName.trim() || 'printxpress').toLowerCase().replace(/\s+/g, '-'),
      websiteDomain: normalized,
    });
    setIsEditingShop(false);
  };

  const handleCopyUrl = () => {
    navigator.clipboard.writeText(dynamicQrUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  };

  const handleDownloadQrPng = async () => {
    try {
      const dataUrl = await generateQRCodeDataUrl(dynamicQrUrl, {
        size: 512,
        fgColor: '#1E3A8A',
        bgColor: '#FFFFFF',
        includeMargin: true,
      });
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `printxpress-qr.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setPosterDownloaded(true);
    } catch (err) {
      console.error('Failed to download PrintXpress QR PNG', err);
    }
  };

  const handleOpenPoster = () => {
    setPosterDownloaded(true);
    setShowPosterModal(true);
  };

  return (
    <div className="min-h-screen bg-slate-50/60 py-8 px-4 sm:px-6 lg:px-8 no-print flex justify-center">
      <div className="max-w-md w-full bg-white rounded-3xl p-6 sm:p-8 shadow-sm border border-slate-200 space-y-6">
        {/* Title */}
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 font-display tracking-tight">
            Your counter QR
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
            Students scan this to print on PrintXpress. Stick the poster at your counter, or show the live QR on a screen.
          </p>
        </div>

        {/* Custom-Designed PrintXpress QR Matrix Card */}
        <div className="p-5 bg-gradient-to-b from-blue-50/60 to-slate-50 rounded-2xl border border-blue-200/80 text-center space-y-4">
          {/* PrintXpress Brand Header Inside QR Card */}
          <div className="flex items-center justify-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-xs">
              <Printer className="w-4 h-4" />
            </div>
            <span className="text-base font-extrabold text-slate-900 font-display tracking-tight">
              PrintXpress
            </span>
          </div>

          {/* Mode Switcher: PrintXpress Upload vs PrintXpress Home */}
          <div className="flex items-center justify-center gap-1 p-1 bg-slate-200/70 rounded-xl max-w-xs mx-auto">
            <button
              type="button"
              onClick={() => setQrTargetMode('upload')}
              className={`flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                qrTargetMode === 'upload'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              PrintXpress Upload
            </button>
            <button
              type="button"
              onClick={() => setQrTargetMode('base')}
              className={`flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                qrTargetMode === 'base'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              PrintXpress Home
            </button>
          </div>

          {/* Custom Styled PrintXpress QR Frame */}
          <div className="inline-block p-3.5 bg-white rounded-2xl shadow-md border-2 border-blue-600/20">
            <QRCodeSVG
              value={dynamicQrUrl}
              size={200}
              fgColor="#1E3A8A"
              bgColor="#FFFFFF"
              includeMargin={true}
              showBrandBadge={true}
            />
          </div>

          {/* PrintXpress Link Name & Copy Action */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-center gap-2">
              <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" />
              <a
                href={dynamicQrUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-base font-extrabold text-blue-600 hover:text-blue-800 hover:underline font-display flex items-center gap-1"
              >
                <span>PrintXpress</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <button
                type="button"
                onClick={handleCopyUrl}
                className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg hover:bg-slate-200/60 transition-colors cursor-pointer"
                title="Copy PrintXpress live link"
              >
                {copiedUrl ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              Live mobile &amp; desktop link — opens <strong className="text-slate-700">PrintXpress</strong> directly when scanned
            </p>
          </div>

          {/* Edit PrintXpress Station Name & Optional Custom Domain */}
          {isEditingShop ? (
            <form onSubmit={handleSaveShopInfo} className="space-y-2.5 pt-2 border-t border-slate-200 text-left">
              <div>
                <label className="text-[10px] font-bold text-slate-600 uppercase block mb-1">
                  Station Name (Printed on Poster)
                </label>
                <input
                  type="text"
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  placeholder="PrintXpress"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-hidden focus:border-blue-600"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-slate-600 uppercase block mb-1">
                  Custom Live URL (Optional — leave default for built-in server)
                </label>
                <input
                  type="text"
                  value={websiteDomain}
                  onChange={(e) => {
                    setWebsiteDomain(e.target.value);
                    setUrlError(null);
                  }}
                  placeholder="Leave blank for built-in PrintXpress live server"
                  className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-hidden focus:border-blue-600"
                />
              </div>

              {urlError && (
                <div className="p-2 bg-red-50 border border-red-200 rounded-lg flex items-start gap-1.5 text-[11px] text-red-700">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{urlError}</span>
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="submit"
                  className="flex-1 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                >
                  Save PrintXpress Settings
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsEditingShop(false);
                    setUrlError(null);
                  }}
                  className="px-3 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => setIsEditingShop(true)}
                className="text-[11px] font-medium text-slate-600 hover:text-slate-900 flex items-center gap-1 cursor-pointer"
              >
                <Globe className="w-3 h-3 text-blue-600" />
                <span>Station Settings</span>
              </button>
              <span className="text-slate-300">·</span>
              <button
                type="button"
                onClick={handleDownloadQrPng}
                className="text-[11px] font-medium text-blue-600 hover:text-blue-800 flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                <span>Download PrintXpress QR</span>
              </button>
            </div>
          )}
        </div>

        {/* Card 1: Printable QR Poster */}
        <div className="p-5 bg-slate-50/70 border border-slate-200 rounded-2xl space-y-4">
          <div className="space-y-1.5">
            <Download className="w-5 h-5 text-slate-800 mb-2" />
            <h3 className="text-sm font-bold text-slate-900 font-display">
              Printable QR poster
            </h3>
            <p className="text-xs text-slate-500">
              A4 poster with &ldquo;{shopName}&rdquo; on it.
            </p>
          </div>

          <button
            type="button"
            onClick={handleOpenPoster}
            className="w-full py-2.5 px-4 bg-white hover:bg-slate-100 text-slate-900 border border-slate-200 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-2 cursor-pointer shadow-2xs"
          >
            {posterDownloaded ? (
              <>
                <Check className="w-4 h-4 text-slate-900" />
                <span>Downloaded</span>
              </>
            ) : (
              <>
                <Printer className="w-4 h-4 text-blue-600" />
                <span>Download &amp; Print A4 Poster</span>
              </>
            )}
          </button>
        </div>

        {/* Card 2: Live Counter Screen */}
        <div className="p-5 bg-slate-50/70 border border-slate-200 rounded-2xl space-y-4">
          <div className="space-y-1.5">
            <Monitor className="w-5 h-5 text-slate-800 mb-2" />
            <h3 className="text-sm font-bold text-slate-900 font-display">
              Live counter screen
            </h3>
            <p className="text-xs text-slate-500">
              Optional. The desktop app shows this for you.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setCurrentView('kiosk_display')}
            className="w-full py-2.5 px-4 bg-white hover:bg-slate-100 text-slate-900 border border-slate-200 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-2 cursor-pointer shadow-2xs"
          >
            <ExternalLink className="w-4 h-4 text-slate-700" />
            <span>Open screen</span>
          </button>
        </div>

        {/* Bottom Actions */}
        <div className="flex items-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => setCurrentView('set_prices')}
            className="py-3 px-5 rounded-xl border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
          >
            Back
          </button>
          <button
            type="button"
            onClick={() => setCurrentView('upload_config')}
            className="flex-1 py-3 px-4 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-all shadow-md cursor-pointer text-center"
          >
            Continue
          </button>
        </div>
      </div>

      {/* Printable Poster Modal */}
      {showPosterModal && (
        <PrintableA4Poster
          shopName={shopName}
          qrUrl={dynamicQrUrl}
          onClose={() => setShowPosterModal(false)}
        />
      )}
    </div>
  );
};
