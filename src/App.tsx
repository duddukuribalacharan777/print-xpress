import React from 'react';
import { PrintProvider, usePrint } from './context/PrintContext';
import { Header } from './components/Header';
import { KioskLanding } from './components/KioskLanding';
import { UploadAndConfigurator } from './components/UploadAndConfigurator';
import { DirectPreviewPage } from './components/DirectPreviewPage';
import { CustomerDashboard } from './components/CustomerDashboard';
import { SetPricesScreen } from './components/SetPricesScreen';
import { CounterQRScreen } from './components/CounterQRScreen';
import { WebsiteAdminDashboard } from './components/WebsiteAdminDashboard';
import { Footer } from './components/Footer';
import { PWAInstallModal, PWAStatusBanners } from './components/PWAInstallComponents';

const AppContent: React.FC = () => {
  const { currentView } = usePrint();

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 selection:bg-blue-100 selection:text-blue-900">
      <Header />

      <main className="flex-1">
        {(currentView === 'kiosk_landing' ||
          currentView === 'admin_station' ||
          currentView === 'kiosk_display') && <KioskLanding />}
        {currentView === 'upload_config' && <UploadAndConfigurator />}
        {currentView === 'direct_preview' && <DirectPreviewPage />}
        {currentView === 'customer_dashboard' && <CustomerDashboard />}
        {currentView === 'set_prices' && <SetPricesScreen />}
        {currentView === 'counter_qr' && <CounterQRScreen />}
        {currentView === 'website_admin' && <WebsiteAdminDashboard />}
      </main>

      <Footer />
      <PWAInstallModal />
      <PWAStatusBanners />
    </div>
  );
};

export default function App() {
  return (
    <PrintProvider>
      <AppContent />
    </PrintProvider>
  );
}
