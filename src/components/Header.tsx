import React from 'react';
import { usePrint } from '../context/PrintContext';
import { ShopPortalTab } from '../types/print';
import {
  Printer,
  LogOut,
  LayoutDashboard,
  ListOrdered,
  History,
  Cpu,
  QrCode,
  Settings,
  Smartphone,
  ArrowLeft,
  Monitor,
} from 'lucide-react';

const SHOP_TABS: { id: ShopPortalTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'live_queue', label: 'Live Queue', icon: ListOrdered },
  { id: 'history', label: 'History', icon: History },
  { id: 'printers', label: 'Printers', icon: Cpu },
  { id: 'desktop_app', label: 'Desktop App', icon: Monitor },
  { id: 'qr_display', label: 'QR Code Display', icon: QrCode },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const Header: React.FC = () => {
  const {
    currentView,
    setCurrentView,
    uploadFlowMode,
    setUploadFlowMode,
    activePortalTab,
    setActivePortalTab,
    isAdminAuthenticated,
    logoutAdmin,
    shopSettings,
    jobs,
    printers,
    agentDevices,
  } = usePrint();

  const liveQueueCount = jobs.filter(
    (j) => j.status === 'queued' || j.status === 'printing' || j.status === 'ready'
  ).length;
  const connectedPrintersCount = printers.length;
  const hasOnlineAgent = agentDevices.some(
    (d) => d.status === 'online' || d.status === 'degraded'
  );

  const handleOpenCustomerScan = () => {
    setUploadFlowMode('shop_laptop');
    setCurrentView('upload_config');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Top bar when in upload_config view
  if (currentView === 'upload_config') {
    return (
      <div className="bg-slate-900 text-slate-300 text-xs py-2.5 px-4 no-print">
        <div className="max-w-xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[11px] text-slate-300">
            {shopSettings.shopName} —{' '}
            {uploadFlowMode === 'shop_laptop' && isAdminAuthenticated
              ? 'Upload Document for Printing (Shop Laptop / WhatsApp)'
              : 'Customer Mobile QR Print Portal'}
          </span>

          {isAdminAuthenticated && (
            <div className="flex items-center gap-3">
              <div className="inline-flex items-center rounded-lg bg-slate-800 p-0.5 border border-slate-700">
                <button
                  type="button"
                  onClick={() => setUploadFlowMode('shop_laptop')}
                  className={`px-2 py-1 rounded-md text-[10px] font-bold transition-colors cursor-pointer ${
                    uploadFlowMode === 'shop_laptop'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Shop Laptop (WhatsApp)
                </button>
                <button
                  type="button"
                  onClick={() => setUploadFlowMode('customer_qr')}
                  className={`px-2 py-1 rounded-md text-[10px] font-bold transition-colors cursor-pointer ${
                    uploadFlowMode === 'customer_qr'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Customer QR Scan
                </button>
              </div>

              <button
                onClick={() => setCurrentView('kiosk_landing')}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-400 hover:text-white cursor-pointer"
              >
                <ArrowLeft className="w-3 h-3" />
                <span>Back to Shop Dashboard</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <header className="sticky top-0 z-40 bg-white border-b border-slate-200 no-print">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between gap-4 h-16">
          {/* Zone 1: Brand Wordmark */}
          <button
            onClick={() => {
              setCurrentView('kiosk_landing');
              if (isAdminAuthenticated) setActivePortalTab('dashboard');
            }}
            className="flex items-center gap-2.5 text-left group focus:outline-hidden cursor-pointer shrink-0"
          >
            <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center text-white group-hover:bg-blue-700 transition-colors">
              <Printer className="w-5 h-5" />
            </div>
            <div>
              <span className="text-lg font-bold tracking-tight text-slate-900 font-display block leading-none">
                PrintXpress
              </span>
              {isAdminAuthenticated && (
                <span className="text-[11px] text-slate-500 font-medium block mt-0.5">
                  {shopSettings.shopName}
                </span>
              )}
            </div>
          </button>

          {/* Zone 2: Navigation (6 Shop Tabs when Logged In, or Main Page Links when Logged Out) */}
          {isAdminAuthenticated ? (
            <nav className="hidden lg:flex items-center gap-1">
              {SHOP_TABS.map((tab) => {
                const Icon = tab.icon;
                const isActive =
                  currentView === 'kiosk_landing' && activePortalTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => {
                      setCurrentView('kiosk_landing');
                      setActivePortalTab(tab.id);
                    }}
                    className={`px-3 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      isActive
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{tab.label}</span>
                    {tab.id === 'live_queue' && liveQueueCount > 0 && (
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full tabular-nums ${
                          isActive
                            ? 'bg-blue-600 text-white'
                            : 'bg-blue-100 text-blue-800'
                        }`}
                      >
                        {liveQueueCount}
                      </span>
                    )}
                    {tab.id === 'printers' && (
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full tabular-nums ${
                          isActive
                            ? 'bg-emerald-600 text-white'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {connectedPrintersCount}
                      </span>
                    )}
                    {tab.id === 'desktop_app' && (
                      <span
                        className={`w-2 h-2 rounded-full ${
                          hasOnlineAgent ? 'bg-emerald-500' : 'bg-slate-300'
                        }`}
                        title={hasOnlineAgent ? 'Print Agent Online' : 'Print Agent Offline'}
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          ) : (
            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
              <button
                type="button"
                onClick={() => setCurrentView('kiosk_landing')}
                className="hover:text-slate-900 transition-colors cursor-pointer"
              >
                Shop Login / Register
              </button>
              <a
                href="#how-it-works"
                onClick={() => setCurrentView('kiosk_landing')}
                className="hover:text-slate-900 transition-colors"
              >
                How it works
              </a>
              <a
                href="#why-shops-use-it"
                onClick={() => setCurrentView('kiosk_landing')}
                className="hover:text-slate-900 transition-colors"
              >
                Why shops use it
              </a>
              <a
                href="#website-pricing"
                onClick={() => setCurrentView('kiosk_landing')}
                className="hover:text-slate-900 transition-colors"
              >
                Website Pricing for Shops
              </a>
              <a
                href="#shop-faq"
                onClick={() => setCurrentView('kiosk_landing')}
                className="hover:text-slate-900 transition-colors"
              >
                FAQ
              </a>
            </nav>
          )}

          {/* Zone 3: Actions */}
          <div className="flex items-center gap-2 shrink-0">
            {isAdminAuthenticated && (
              <>
                <button
                  onClick={handleOpenCustomerScan}
                  className="px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  title="Upload document for printing"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Upload Document for Printing</span>
                  <span className="sm:hidden">Upload</span>
                </button>

                <button
                  onClick={logoutAdmin}
                  className="px-3 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
                  title="Sign out of Shop Portal"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Logout</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Mobile/Tablet Bar for the 6 Shop Tabs when Logged In */}
        {isAdminAuthenticated && (
          <div className="flex lg:hidden items-center gap-1 overflow-x-auto pb-2.5 pt-1 border-t border-slate-100">
            {SHOP_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive =
                currentView === 'kiosk_landing' && activePortalTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => {
                    setCurrentView('kiosk_landing');
                    setActivePortalTab(tab.id);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 bg-slate-100 hover:bg-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </header>
  );
};
