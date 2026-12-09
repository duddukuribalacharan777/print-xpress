import React, { useState, useEffect } from 'react';
import { usePrint } from '../context/PrintContext';
import { CounterAlertsCard } from './CounterAlertsCard';
import { RecentActivityCard } from './RecentActivityCard';
import { AgentPairing } from './AgentPairing';
import {
  PWAInstallButton,
  WindowsPWAInstallInstructionsContent,
} from './PWAInstallComponents';
import {
  KeyRound,
  Trash2,
  Printer,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Monitor,
  ShieldCheck,
  Terminal,
  Play,
  Square,
  Plus,
  Activity,
  Cpu,
  Clock,
  Layers,
  RefreshCw,
  ExternalLink,
} from 'lucide-react';

export const DesktopAppDashboard: React.FC = () => {
  const {
    shopSettings,
    printers,
    setDefaultPrinter,
    setActivePortalTab,
    agentDevices,
    revokeAgentDevice,
    updateAgentDevicePrinters,
    setAgentStationRunning,
    triggerAgentTestPrint,
    refreshAgentPrinters,
  } = usePrint();

  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [showPairAnotherForm, setShowPairAnotherForm] = useState<boolean>(false);

  const [isRevoking, setIsRevoking] = useState<boolean>(false);
  const [isTogglingStation, setIsTogglingStation] = useState<boolean>(false);
  const [isRefreshingPrinters, setIsRefreshingPrinters] = useState<boolean>(false);
  const [testingPrintMode, setTestingPrintMode] = useState<'bw' | 'color' | null>(null);
  const [actionBanner, setActionBanner] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Keep selectedDeviceId synced with available agentDevices
  useEffect(() => {
    if (agentDevices.length === 0) {
      setSelectedDeviceId('');
      return;
    }
    if (!selectedDeviceId || !agentDevices.some((d) => d.deviceId === selectedDeviceId)) {
      setSelectedDeviceId(agentDevices[0].deviceId);
    }
  }, [agentDevices, selectedDeviceId]);

  const activeDevice =
    agentDevices.find((d) => d.deviceId === selectedDeviceId) || agentDevices[0] || null;

  const isAgentOnline =
    activeDevice !== null &&
    (activeDevice.status === 'online' || activeDevice.status === 'degraded');

  const isStationRunning = activeDevice ? activeDevice.stationRunning !== false : false;

  const configuredShopPrinters = printers.filter((p) => {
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
    if (
      ['portprompt:', 'file:', 'xpsport:', 'shrfax:', 'nul:'].some((vp) =>
        port.startsWith(vp)
      )
    ) {
      return false;
    }
    return true;
  });

  // Scope printers to the selected computer when multiple computers are paired
  const activeDevicePrinters = activeDevice
    ? configuredShopPrinters.filter(
        (p) =>
          p.agentDeviceId === activeDevice.deviceId ||
          p.id.startsWith(`PRN-AGENT-${activeDevice.deviceId}-`)
      )
    : configuredShopPrinters;

  const routingPrinters =
    activeDevice && activeDevicePrinters.length > 0
      ? activeDevicePrinters
      : configuredShopPrinters;
  const routingPrinterNames = routingPrinters.map((p) => p.name);

  const defaultBwShopPrinter =
    routingPrinters.find((p) => p.isDefaultBw) || routingPrinters[0];
  const defaultColorShopPrinter =
    routingPrinters.find((p) => p.isDefaultColor) ||
    routingPrinters.find((p) => p.supportsColor) ||
    defaultBwShopPrinter;

  const selectedMainPrinterName =
    (activeDevice?.mainPrinter &&
    routingPrinterNames.includes(activeDevice.mainPrinter)
      ? activeDevice.mainPrinter
      : defaultBwShopPrinter?.name) ||
    activeDevice?.mainPrinter ||
    '';

  const selectedColorPrinterName =
    (activeDevice?.colorPrinter &&
    routingPrinterNames.includes(activeDevice.colorPrinter)
      ? activeDevice.colorPrinter
      : defaultColorShopPrinter?.name) ||
    activeDevice?.colorPrinter ||
    selectedMainPrinterName;

  const selectedDefaultPrinterName =
    (activeDevice?.defaultPrinter &&
    routingPrinterNames.includes(activeDevice.defaultPrinter)
      ? activeDevice.defaultPrinter
      : selectedMainPrinterName) || '';

  const mainShopPrinterObj = routingPrinters.find(
    (p) => p.name === selectedMainPrinterName
  );
  const colorShopPrinterObj = routingPrinters.find(
    (p) => p.name === selectedColorPrinterName
  );

  const isMainPrinterOnline =
    isAgentOnline &&
    (mainShopPrinterObj
      ? mainShopPrinterObj.status === 'connected'
      : (activeDevice?.mainPrinterStatus || 'OFFLINE') === 'ONLINE');

  const isColorPrinterOnline =
    isAgentOnline &&
    (colorShopPrinterObj
      ? colorShopPrinterObj.status === 'connected'
      : (activeDevice?.colorPrinterStatus || 'OFFLINE') === 'ONLINE');

  const detectedPrinterCount = activeDevice
    ? Math.max(
        activeDevicePrinters.length,
        activeDevice.windowsPrintersDetectedCount ?? 0,
        activeDevice.discoveredPrinters?.length ?? 0,
        activeDevice.printerDetails?.length ?? 0
      )
    : configuredShopPrinters.length;

  const onlinePrinterCount = activeDevice
    ? activeDevicePrinters.length > 0
      ? activeDevicePrinters.filter((p) => p.status === 'connected').length
      : (activeDevice.printerDetails || []).filter((pd) => pd.status === 'ONLINE').length
    : configuredShopPrinters.filter((p) => p.status === 'connected').length;

  const handleToggleStation = async (nextRunning: boolean) => {
    if (!activeDevice) return;
    setIsTogglingStation(true);
    setActionBanner(null);
    const ok = await setAgentStationRunning(activeDevice.deviceId, nextRunning);
    setIsTogglingStation(false);
    if (ok) {
      setActionBanner({
        type: 'success',
        message: nextRunning
          ? `Station started on ${activeDevice.computerName}. Automatic silent background printing is active.`
          : `Station paused on ${activeDevice.computerName}. Incoming jobs will wait in the queue until you click Start Station.`,
      });
    } else {
      setActionBanner({
        type: 'error',
        message: 'Could not update station state. Please try again.',
      });
    }
  };

  const handleDisconnectAgent = async () => {
    if (!activeDevice) return;
    setIsRevoking(true);
    setActionBanner(null);
    const targetName =
      activeDevice.computerName || activeDevice.agentName || activeDevice.deviceId;
    const res = await revokeAgentDevice(activeDevice.deviceId);
    setIsRevoking(false);
    if (res.ok) {
      setActionBanner({
        type: 'success',
        message: `Disconnected Windows Agent on ${targetName}.`,
      });
    } else {
      setActionBanner({
        type: 'error',
        message: res.error || 'Failed to disconnect Windows Agent.',
      });
    }
  };

  const handleRefreshPrinters = async () => {
    setIsRefreshingPrinters(true);
    setActionBanner(null);
    const res = await refreshAgentPrinters(activeDevice?.deviceId);
    setIsRefreshingPrinters(false);
    setActionBanner({
      type: res.ok ? 'success' : 'error',
      message: res.message,
    });
  };

  const handleTriggerTestPrint = async (colorMode: 'bw' | 'color', customPrinter?: string) => {
    if (!activeDevice) return;
    setTestingPrintMode(colorMode);
    setActionBanner(null);
    const targetPrinter =
      customPrinter ||
      (colorMode === 'color' ? selectedColorPrinterName : selectedMainPrinterName);
    const res = await triggerAgentTestPrint(targetPrinter, colorMode, activeDevice.deviceId);
    setTestingPrintMode(null);
    if (res.ok) {
      setActionBanner({
        type: 'success',
        message: res.message,
      });
    } else {
      setActionBanner({
        type: 'error',
        message: res.error || res.message || 'Could not dispatch test print job.',
      });
    }
  };

  const handleSelectPrinterRole = async (
    role: 'main' | 'color' | 'default',
    printerName: string
  ) => {
    if (!activeDevice || !printerName) return;
    setActionBanner(null);

    const matchedShopPrinter = configuredShopPrinters.find(
      (p) =>
        p.name === printerName &&
        (!p.agentDeviceId || p.agentDeviceId === activeDevice.deviceId)
    );
    if (matchedShopPrinter) {
      if (role === 'main') {
        setDefaultPrinter(matchedShopPrinter.id, 'bw');
      } else if (role === 'color') {
        setDefaultPrinter(matchedShopPrinter.id, 'color');
      }
    }

    const payload: {
      deviceId: string;
      mainPrinter?: string;
      colorPrinter?: string;
      defaultPrinter?: string;
    } = { deviceId: activeDevice.deviceId };

    if (role === 'main') payload.mainPrinter = printerName;
    if (role === 'color') payload.colorPrinter = printerName;
    if (role === 'default') payload.defaultPrinter = printerName;

    const ok = await updateAgentDevicePrinters(payload);
    if (ok) {
      const label =
        role === 'main'
          ? 'Main B&W printer'
          : role === 'color'
          ? 'Colour printer'
          : 'Default printer';
      setActionBanner({
        type: 'success',
        message: `${label} updated to "${printerName}" for ${activeDevice.computerName}.`,
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Breadcrumb + Live Agent & Printer Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-slate-200">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-semibold text-slate-800">{shopSettings.shopName}</span>
          <span className="text-slate-400">›</span>
          <span className="text-slate-500 font-medium">Windows Print Agent</span>
        </div>

        <div className="flex flex-wrap items-center gap-5 text-xs font-medium">
          <div className="inline-flex items-center gap-2" data-testid="agent-online-indicator">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                isAgentOnline ? 'bg-emerald-600' : 'bg-red-600'
              }`}
            />
            <span className={isAgentOnline ? 'text-slate-700' : 'text-red-700 font-semibold'}>
              {isAgentOnline ? 'Print Agent Online (Silent Mode)' : 'Print Agent Offline'}
            </span>
          </div>

          <div className="inline-flex items-center gap-2" data-testid="printer-online-indicator">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                isMainPrinterOnline ? 'bg-emerald-600' : 'bg-red-600'
              }`}
            />
            <span
              className={
                isMainPrinterOnline ? 'text-slate-700' : 'text-red-700 font-semibold'
              }
            >
              {isMainPrinterOnline ? 'Printer Online' : 'Printer Offline'}
            </span>
          </div>
        </div>
      </div>

      {/* SECTION A: WINDOWS PWA INSTALLATION & AGENT CONNECTION STATUS */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-base sm:text-lg font-bold text-slate-900 font-display">
                PrintXpress Windows Print Agent
              </h1>
              <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-mono font-semibold text-slate-700 tabular-nums">
                v{activeDevice?.agentVersion || '3.8.2'}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-[11px] font-medium text-blue-700">
                Zero-Popup Silent Printing
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-500">
              Install and open <strong>PrintXpress Agent</strong> on your Windows counter PC, enter its 6-digit pairing code below, and click <strong>Connect Agent</strong> to sync printers and start silent printing.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {activeDevice && (
              <button
                type="button"
                onClick={() => setShowPairAnotherForm((prev) => !prev)}
                className="px-4 py-2.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showPairAnotherForm ? 'Hide Pairing Form' : 'Pair Counter PC'}</span>
              </button>
            )}

            <PWAInstallButton variant="hero" />
          </div>
        </div>

        {/* 6-Metric Live Telemetry Strip when connected, or Unpaired Status Banner */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-4">
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
            <div className="text-[11px] font-medium text-slate-500">Agent Status</div>
            <div
              className="mt-1 inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-slate-900"
              data-testid="health-agent-status"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isAgentOnline ? 'bg-emerald-600' : 'bg-red-600'
                }`}
              />
              <span>
                {activeDevice
                  ? isAgentOnline
                    ? 'Online (Silent)'
                    : 'Offline'
                  : 'Not Paired'}
              </span>
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
            <div className="text-[11px] font-medium text-slate-500">Computer Name</div>
            <div
              className="mt-1 text-xs sm:text-sm font-bold font-mono text-slate-900 truncate"
              data-testid="health-computer-name"
            >
              {activeDevice?.computerName || activeDevice?.deviceName || '—'}
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
            <div className="text-[11px] font-medium text-slate-500">Agent Version</div>
            <div
              className="mt-1 text-xs sm:text-sm font-bold font-mono text-slate-900 tabular-nums"
              data-testid="health-agent-version"
            >
              {activeDevice ? `v${activeDevice.agentVersion || '3.8.2'}` : '—'}
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
            <div className="text-[11px] font-medium text-slate-500">Last Heartbeat</div>
            <div
              className="mt-1 text-xs sm:text-sm font-bold font-mono text-slate-900 tabular-nums truncate"
              data-testid="health-last-heartbeat"
              title={
                activeDevice
                  ? new Date(activeDevice.lastHeartbeatAt || activeDevice.lastSeenAt).toLocaleString()
                  : undefined
              }
            >
              {activeDevice
                ? new Date(
                    activeDevice.lastHeartbeatAt || activeDevice.lastSeenAt
                  ).toLocaleTimeString()
                : 'Awaiting pair'}
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
            <div className="text-[11px] font-medium text-slate-500">Detected Printers</div>
            <div
              className="mt-1 text-xs sm:text-sm font-bold font-mono text-slate-900 tabular-nums"
              data-testid="health-detected-printer-count"
            >
              {activeDevice
                ? `${detectedPrinterCount} on ${activeDevice.computerName}`
                : `${configuredShopPrinters.length} in shop`}
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
            <div className="text-[11px] font-medium text-slate-500">Printer Health</div>
            <div
              className={`mt-1 text-xs sm:text-sm font-bold font-mono uppercase ${
                !activeDevice
                  ? 'text-slate-400'
                  : !isAgentOnline
                  ? 'text-red-600'
                  : detectedPrinterCount === 0
                  ? 'text-amber-700'
                  : onlinePrinterCount === detectedPrinterCount
                  ? 'text-emerald-700'
                  : 'text-amber-700'
              }`}
              data-testid="health-printer-state"
            >
              {!activeDevice
                ? 'UNPAIRED'
                : !isAgentOnline
                ? 'AGENT OFFLINE'
                : detectedPrinterCount === 0
                ? '0 DETECTED'
                : `${onlinePrinterCount}/${detectedPrinterCount} ONLINE`}
            </div>
          </div>
        </div>
      </div>

      {/* Action Feedback Banner */}
      {actionBanner && (
        <div
          role="alert"
          className={`p-3.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-3 ${
            actionBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {actionBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            )}
            <span>{actionBanner.message}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setActionBanner(null);
            }}
            className="text-xs font-bold opacity-70 hover:opacity-100 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* SECTION B: WINDOWS AGENT MANUAL 6-DIGIT PAIRING INPUT */}
      {(!activeDevice || showPairAnotherForm) && (
        <AgentPairing
          showSteps
          onPaired={(devId) => {
            setShowPairAnotherForm(false);
            if (devId) setSelectedDeviceId(devId);
          }}
        />
      )}

      {/* SECTIONS C, E, F, G, H, I, J: CONNECTED COMPUTER, PRINTER SELECTION, STATION CONTROLS & BACKGROUND STATUS */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* SECTION C, H, I, J: Connected Computer Info + Start/Stop Station + Background Agent Status + Disconnect */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200 p-6 sm:p-7 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900 font-display">
                  Connected Computer &amp; Silent Station Control
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                  Control automatic silent background printing and inspect live station telemetry
                </p>
              </div>

              {/* Multi-Computer Selector if shop has multiple connected PCs */}
              {agentDevices.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {agentDevices.map((dev) => (
                    <button
                      key={dev.deviceId}
                      type="button"
                      onClick={() => setSelectedDeviceId(dev.deviceId)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                        dev.deviceId === activeDevice?.deviceId
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {dev.computerName || dev.deviceName}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {!activeDevice ? (
              <div className="py-10 px-4 text-center rounded-xl bg-slate-50 border border-slate-200/80 space-y-3">
                <Monitor className="w-8 h-8 text-slate-400 mx-auto" />
                <div className="text-sm font-bold text-slate-800">
                  No Counter PC Paired Yet
                </div>
                <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
                  Enter the 6-digit pairing code from your <strong>PrintXpress Windows Agent</strong> above and click <strong>Connect Agent</strong> to activate silent background printing.
                </p>
              </div>
            ) : (
              <>
                {/* SECTION H & I: Start Station / Stop Station Controls + Background Agent Status */}
                <div
                  className={`rounded-xl border p-4 space-y-3 ${
                    isStationRunning
                      ? 'bg-emerald-50/60 border-emerald-200'
                      : 'bg-amber-50/60 border-amber-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="inline-flex items-center gap-2 text-xs font-bold text-slate-900">
                        <Activity
                          className={`w-4 h-4 ${
                            isStationRunning ? 'text-emerald-600' : 'text-amber-600'
                          }`}
                        />
                        <span>
                          {isStationRunning
                            ? 'Station Running (Silent Background Printing Active)'
                            : 'Station Stopped (Queue Paused)'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600">
                        {activeDevice.currentActivity ||
                          (isStationRunning
                            ? 'Station is automatically polling and silently printing authorized jobs with zero popups.'
                            : 'Station is connected, but automatic silent job dispatch is paused.')}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      {isStationRunning ? (
                        <button
                          type="button"
                          disabled={isTogglingStation}
                          onClick={() => void handleToggleStation(false)}
                          data-testid="stop-station-btn"
                          className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Square className="w-3.5 h-3.5" />
                          <span>{isTogglingStation ? 'Stopping...' : 'Stop Station'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isTogglingStation}
                          onClick={() => void handleToggleStation(true)}
                          data-testid="start-station-btn"
                          className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>{isTogglingStation ? 'Starting...' : 'Start Station'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Spooler Job Counters */}
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200/60 text-center">
                    <div className="bg-white/80 rounded-lg py-1.5 px-2 border border-slate-200/60">
                      <div className="text-[10px] text-slate-500">Active / Pending</div>
                      <div className="text-xs font-bold font-mono text-slate-900 tabular-nums">
                        {activeDevice.pendingJobsCount ?? 0}
                      </div>
                    </div>
                    <div className="bg-white/80 rounded-lg py-1.5 px-2 border border-slate-200/60">
                      <div className="text-[10px] text-slate-500">Printed Silently</div>
                      <div className="text-xs font-bold font-mono text-emerald-700 tabular-nums">
                        {activeDevice.completedJobsCount ?? 0}
                      </div>
                    </div>
                    <div className="bg-white/80 rounded-lg py-1.5 px-2 border border-slate-200/60">
                      <div className="text-[10px] text-slate-500">Spooler Errors</div>
                      <div className="text-xs font-bold font-mono text-red-600 tabular-nums">
                        {activeDevice.failedJobsCount ?? 0}
                      </div>
                    </div>
                  </div>
                </div>

                {/* SECTION C: Connected Computer Information Rows */}
                <div className="divide-y divide-slate-100 text-xs sm:text-sm">
                  <div className="py-2.5 flex items-center justify-between gap-4">
                    <span className="text-slate-500 inline-flex items-center gap-1.5">
                      <Cpu className="w-3.5 h-3.5 text-slate-400" />
                      <span>Agent service</span>
                    </span>
                    <span
                      className="font-semibold text-slate-900 font-mono text-right"
                      data-testid="health-agent-name"
                    >
                      {activeDevice.agentName ||
                        `PrintXpress Windows Agent · ${activeDevice.computerName}`}
                    </span>
                  </div>

                  <div className="py-2.5 flex items-center justify-between gap-4">
                    <span className="text-slate-500 inline-flex items-center gap-1.5">
                      <Monitor className="w-3.5 h-3.5 text-slate-400" />
                      <span>Computer &amp; OS</span>
                    </span>
                    <span className="font-semibold text-slate-900 font-mono text-right">
                      {activeDevice.computerName || activeDevice.deviceName} ·{' '}
                      {activeDevice.osVersion || 'Windows 10/11 (x64)'}
                    </span>
                  </div>

                  <div className="py-2.5 flex items-center justify-between gap-4">
                    <span className="text-slate-500 inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      <span>Last heartbeat</span>
                    </span>
                    <span className="font-semibold text-slate-900 font-mono tabular-nums">
                      {new Date(
                        activeDevice.lastHeartbeatAt || activeDevice.lastSeenAt
                      ).toLocaleString()}
                    </span>
                  </div>

                  <div className="py-2.5 flex items-center justify-between gap-4">
                    <span className="text-slate-500 inline-flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-slate-400" />
                      <span>Authenticated key</span>
                    </span>
                    <span
                      className="font-semibold text-slate-900 font-mono tabular-nums"
                      data-testid="health-masked-key"
                    >
                      {activeDevice.maskedKey || 'pxa_61...'}
                    </span>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* SECTION J: Disconnect Agent & DPAPI Credential Info */}
          {activeDevice && (
            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-medium">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>DPAPI Protected · Agent-Managed Key</span>
              </div>

              <button
                type="button"
                disabled={isRevoking}
                onClick={handleDisconnectAgent}
                data-testid="revoke-agent-btn"
                className="px-4 py-2 rounded-full bg-white hover:bg-red-50 text-red-600 border border-slate-200 hover:border-red-200 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isRevoking ? 'Disconnecting...' : 'Disconnect Agent'}</span>
              </button>
            </div>
          )}
        </div>

        {/* SECTIONS E, F, G: PRINTER ROUTING (SYNCED WITH PRINTERS TAB) & SILENT TEST PRINT */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200 p-6 sm:p-7 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900 font-display">
                  Printer Routing &amp; Silent Test Print
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                  Connected directly to the printers configured in your <strong>Printers</strong> tab
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isRefreshingPrinters}
                  onClick={() => void handleRefreshPrinters()}
                  data-testid="desktop-refresh-printers-btn"
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${isRefreshingPrinters ? 'animate-spin' : ''}`}
                  />
                  <span>
                    {isRefreshingPrinters ? 'Refreshing...' : 'Refresh Printers'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setActivePortalTab('printers')}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <span>Manage in Printers Tab</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
              </div>
            </div>

            {!activeDevice ? (
              <div className="py-10 px-4 text-center rounded-xl bg-slate-50 border border-slate-200/80 space-y-2.5">
                <Printer className="w-8 h-8 text-slate-400 mx-auto" />
                <div className="text-sm font-bold text-slate-800">
                  {configuredShopPrinters.length > 0
                    ? `${configuredShopPrinters.length} Shop Printer${configuredShopPrinters.length === 1 ? '' : 's'} Configured`
                    : 'No Physical Printers Synced Yet'}
                </div>
                <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
                  Pair your <strong>PrintXpress Windows Agent</strong> above to synchronize installed Windows printers and configure Black &amp; White and Colour job routing.
                </p>
              </div>
            ) : routingPrinters.length === 0 ? (
              <div className="py-8 px-4 text-center rounded-xl bg-amber-50/70 border border-amber-200 space-y-2">
                <Printer className="w-7 h-7 text-amber-600 mx-auto" />
                <div className="text-xs sm:text-sm font-bold text-slate-800">
                  No Physical Printers Reported on {activeDevice.computerName}
                </div>
                <p className="text-xs text-slate-600 max-w-sm mx-auto">
                  Connect a physical USB, Wi-Fi, or LAN printer to <strong>{activeDevice.computerName}</strong> and click <strong>Refresh Printers</strong>.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* E. Main Black-and-White Printer Selection */}
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="select-main-bw-printer"
                      className="text-xs font-bold text-slate-800"
                    >
                      Main Printer (Black &amp; White Jobs)
                    </label>
                    <span
                      className={`text-[11px] font-mono font-semibold ${
                        isMainPrinterOnline ? 'text-emerald-700' : 'text-red-600'
                      }`}
                    >
                      {isMainPrinterOnline ? 'ONLINE' : 'OFFLINE'}
                    </span>
                  </div>
                  <select
                    id="select-main-bw-printer"
                    value={selectedMainPrinterName}
                    onChange={(e) => void handleSelectPrinterRole('main', e.target.value)}
                    data-testid="health-main-printer"
                    className="w-full font-semibold text-slate-900 font-mono bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs sm:text-sm focus:outline-hidden focus:border-slate-900"
                  >
                    {routingPrinters.map((p) => (
                      <option key={p.id} value={p.name}>
                        {p.name} ({p.status === 'connected' ? 'Online' : 'Offline'})
                      </option>
                    ))}
                  </select>
                </div>

                {/* F. Colour Printer Selection */}
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="select-color-printer"
                      className="text-xs font-bold text-slate-800"
                    >
                      Colour Printer (Colour Jobs)
                    </label>
                    <span
                      className={`text-[11px] font-mono font-semibold ${
                        isColorPrinterOnline ? 'text-emerald-700' : 'text-red-600'
                      }`}
                    >
                      {isColorPrinterOnline ? 'ONLINE' : 'OFFLINE'}
                    </span>
                  </div>
                  <select
                    id="select-color-printer"
                    value={selectedColorPrinterName}
                    onChange={(e) => void handleSelectPrinterRole('color', e.target.value)}
                    data-testid="health-color-printer"
                    className="w-full font-semibold text-slate-900 font-mono bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs sm:text-sm focus:outline-hidden focus:border-slate-900"
                  >
                    {routingPrinters.map((p) => (
                      <option key={p.id} value={p.name}>
                        {p.name} ({p.supportsColor ? 'Colour + B&W' : 'B&W'})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Default Fallback Printer Selection */}
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="select-default-printer"
                      className="text-xs font-bold text-slate-800"
                    >
                      Default Fallback Printer
                    </label>
                    <span className="text-[11px] text-slate-500">
                      PC: {activeDevice.computerName}
                    </span>
                  </div>
                  <select
                    id="select-default-printer"
                    value={selectedDefaultPrinterName}
                    onChange={(e) => void handleSelectPrinterRole('default', e.target.value)}
                    className="w-full font-semibold text-slate-900 font-mono bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs sm:text-sm focus:outline-hidden focus:border-slate-900"
                  >
                    {routingPrinters.map((p) => (
                      <option key={p.id} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>

          {/* G. Silent Test Print Functionality */}
          {activeDevice && (
            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
              <span className="text-xs text-slate-500">
                Verify silent background printing (no browser popup):
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={testingPrintMode !== null}
                  onClick={() => void handleTriggerTestPrint('bw')}
                  data-testid="test-print-bw-btn"
                  className="px-3.5 py-2 rounded-full bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>
                    {testingPrintMode === 'bw' ? 'Printing B&W...' : 'Test Print B&W'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={testingPrintMode !== null}
                  onClick={() => void handleTriggerTestPrint('color')}
                  data-testid="test-print-color-btn"
                  className="px-3.5 py-2 rounded-full bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>
                    {testingPrintMode === 'color' ? 'Printing Colour...' : 'Test Print Colour'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* SECTION D: CONFIGURED SHOP PRINTERS TABLE (SINGLE SOURCE OF TRUTH FROM PRINTERS TAB) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-7 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 font-display inline-flex items-center gap-2">
              <Layers className="w-4 h-4 text-slate-700" />
              <span>Configured Shop Printers ({configuredShopPrinters.length})</span>
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Synced directly with your <strong>Printers</strong> tab — all silent print jobs route exclusively to these printers
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isRefreshingPrinters}
              onClick={() => void handleRefreshPrinters()}
              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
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
              onClick={() => setActivePortalTab('printers')}
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Add / Edit Printers in Printers Tab</span>
            </button>
          </div>
        </div>

        {configuredShopPrinters.length === 0 ? (
          <div className="p-6 rounded-xl bg-slate-50 border border-slate-200/80 text-center text-xs text-slate-500">
            No physical printers detected yet. Start the Windows Agent and click <strong>Refresh Printers</strong> above, or click <strong>Add / Edit Printers in Printers Tab</strong>.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                  <th className="py-2.5 pr-4">Printer Name</th>
                  <th className="py-2.5 px-3">Connection Type</th>
                  <th className="py-2.5 px-3">Driver Info</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Capabilities</th>
                  <th className="py-2.5 px-3">Paper Sizes</th>
                  <th className="py-2.5 px-3">Jobs Today</th>
                  <th className="py-2.5 pl-3 text-right">Quick Assign &amp; Test</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {configuredShopPrinters.map((printer) => {
                  const isMain = selectedMainPrinterName === printer.name || printer.isDefaultBw;
                  const isColor =
                    selectedColorPrinterName === printer.name || printer.isDefaultColor;
                  const isOnline = printer.status === 'connected';
                  const driverLabel = printer.driverName || printer.model || printer.name;

                  const owningPc =
                    printer.computerName ||
                    agentDevices.find((d) => d.deviceId === printer.agentDeviceId)?.computerName;

                  return (
                    <tr key={printer.id} className="hover:bg-slate-50/80">
                      <td className="py-3 pr-4">
                        <div className="font-bold font-mono text-slate-900">{printer.name}</div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          {owningPc && (
                            <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-mono font-semibold">
                              {owningPc}
                            </span>
                          )}
                          {isMain && (
                            <span className="px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-semibold">
                              Main B&amp;W
                            </span>
                          )}
                          {isColor && (
                            <span className="px-2 py-0.5 rounded bg-blue-600 text-white text-[10px] font-semibold">
                              Colour
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-700">
                        <div className="font-semibold">
                          {printer.connectionType || 'USB (System Spooler)'}
                        </div>
                        {printer.portName && (
                          <div className="text-[11px] text-slate-400">
                            Port: {printer.portName}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-600 max-w-[180px]">
                        <div className="truncate" title={driverLabel}>
                          {driverLabel}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-flex items-center gap-1.5 font-mono font-bold text-[11px] ${
                            isOnline ? 'text-emerald-700' : 'text-red-600'
                          }`}
                        >
                          <span
                            className={`w-2 h-2 rounded-full ${
                              isOnline ? 'bg-emerald-600' : 'bg-red-600'
                            }`}
                          />
                          {isOnline ? 'ONLINE' : 'OFFLINE'}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                              printer.supportsColor
                                ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {printer.supportsColor ? 'Colour + B&W' : 'B&W Only'}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                            {printer.supportsDuplex ? 'Duplex' : '1-Sided'}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-slate-600">
                        {(printer.paperSizes && printer.paperSizes.length > 0
                          ? printer.paperSizes.map((s) => s.toUpperCase())
                          : ['A4']
                        ).join(', ')}
                      </td>
                      <td className="py-3 px-3 font-mono font-bold text-slate-800 tabular-nums">
                        {printer.jobsPrintedToday ?? 0}
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {activeDevice && !isMain && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleSelectPrinterRole('main', printer.name)
                              }
                              className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-semibold cursor-pointer"
                            >
                              Set Main B&amp;W
                            </button>
                          )}
                          {activeDevice && !isColor && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleSelectPrinterRole('color', printer.name)
                              }
                              className="px-2.5 py-1 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-semibold cursor-pointer"
                            >
                              Set Colour
                            </button>
                          )}
                          {activeDevice && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleTriggerTestPrint(
                                  printer.supportsColor ? 'color' : 'bw',
                                  printer.name
                                )
                              }
                              className="px-2.5 py-1 rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold cursor-pointer"
                            >
                              Silent Test
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* WINDOWS PWA INSTALLATION INSTRUCTIONS SECTION (Edge & Chrome) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-7 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 font-display">
              How to Install PrintXpress on Windows
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Click <strong>Install for Windows</strong> above, or follow the browser menu steps for Microsoft Edge or Google Chrome below
            </p>
          </div>
        </div>

        <WindowsPWAInstallInstructionsContent />
      </div>

      {/* Counter alerts (Ding on new job, Offline PC Pop-up) */}
      <CounterAlertsCard />

      {/* Recent activity (Last eight jobs at this counter) */}
      <RecentActivityCard />
    </div>
  );
};
