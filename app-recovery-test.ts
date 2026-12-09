import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import {
  DEFAULT_PLATFORM_QR_URL,
  DEFAULT_PRICING,
  DEFAULT_SHOP_SETTINGS,
  INITIAL_SHOP_PRINTERS,
  type DatabaseSchema,
  type StoredAgentDevice,
  type StoredAgentPairingCode,
  type StoredShopAccount,
} from './database-schema.ts';
import { diffDatabaseEntities, type PrintXpressRepository } from './repository.ts';
import type {
  PrintJob,
  PricingConfig,
  ShopSettings,
  ShopPrinter,
  ShopSubscription,
  SubscriptionPlanType,
  SubscriptionTransaction,
  PaperTrayStatus,
  AgentJobState,
  AgentJobEvent,
  AgentDeviceInfo,
  AgentPairingCodeInfo,
  AgentDiscoveredPrinterDetail,
  AgentHeartbeatRecord,
} from './src/types/print';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProductionRuntime =
  process.env.NODE_ENV === 'production' ||
  process.env.npm_lifecycle_event === 'start';
const configuredAgentSignedUrlSecret = process.env.AGENT_SIGNED_URL_SECRET;
if (
  configuredAgentSignedUrlSecret &&
  Buffer.byteLength(configuredAgentSignedUrlSecret, 'utf8') < 32
) {
  throw new Error('AGENT_SIGNED_URL_SECRET must be at least 32 bytes long.');
}
if (isProductionRuntime && !configuredAgentSignedUrlSecret) {
  throw new Error(
    'AGENT_SIGNED_URL_SECRET must be set to a strong random value of at least 32 bytes in production.'
  );
}
const AGENT_SIGNED_URL_SECRET =
  configuredAgentSignedUrlSecret || crypto.randomBytes(32).toString('hex');

const LEGACY_PRINTER_IDS = new Set([
  'PRN-SYS-01',
  'PRN-SYS-02',
  'PRN-SYS-03',
  'PRN-LAPTOP-DEFAULT',
  'PRN-LAPTOP-PDF',
  'PRN-LAPTOP-USB-PORT',
  'PRN-WIN-MS-PDF',
  'PRN-WIN-ONENOTE',
  'PRN-WIN-ONENOTE-PROTECTED',
]);

const VIRTUAL_PORT_KEYWORDS = [
  'portprompt:',
  'file:',
  'xpsport:',
  'shrfax:',
  'nul:',
  'onenote',
  'foxit',
  'bullzip',
  'cutepdf',
  'primopdf',
  'dopdf',
  'pdfcreator',
  'pdf24',
  'novapdf',
  'anydesk',
  'teamviewer',
];

const VIRTUAL_NAME_AND_DRIVER_KEYWORDS = [
  'microsoft print to pdf',
  'print to pdf',
  'microsoft xps document writer',
  'xps document writer',
  'microsoft shared fax',
  'send to microsoft onenote',
  'send to onenote',
  'onenote',
  'fax',
  'adobe pdf',
  'foxit',
  'cutepdf',
  'pdfcreator',
  'primopdf',
  'bullzip',
  'dopdf',
  'clawpdf',
  'pdf24',
  'novapdf',
  'fineprint',
  'pdf-xchange',
  'snagit',
  'paperless',
  'virtual printer',
  'simulated windows spooler',
  'default windows printer',
];

function isVirtualPrinterByMetadata(
  name?: string,
  driverName?: string,
  portName?: string,
  model?: string
): boolean {
  const n = String(name || '').trim().toLowerCase();
  const d = String(driverName || '').trim().toLowerCase();
  const p = String(portName || '').trim().toLowerCase();
  const m = String(model || '').trim().toLowerCase();

  if (!n) return true;
  if (VIRTUAL_PORT_KEYWORDS.some((kw) => p.startsWith(kw) || p.includes(kw))) {
    return true;
  }
  if (
    VIRTUAL_NAME_AND_DRIVER_KEYWORDS.some(
      (kw) => n.includes(kw) || d.includes(kw) || m.includes(kw)
    )
  ) {
    return true;
  }
  return false;
}

function classifyConnectionTypeFromDetail(
  detail?: Partial<AgentDiscoveredPrinterDetail>,
  fallbackName?: string
): ShopPrinter['connectionType'] {
  const explicit = String(detail?.connectionType || '').trim();
  if (
    explicit === 'USB (System Spooler)' ||
    explicit === 'Wi-Fi / LAN (IPP)' ||
    explicit === 'Ethernet / LAN' ||
    explicit === 'Shared Network'
  ) {
    return explicit;
  }
  const port = String(detail?.portName || '').trim().toLowerCase();
  const driver = String(detail?.driverName || detail?.model || '').trim().toLowerCase();
  const name = String(detail?.name || fallbackName || '').trim().toLowerCase();

  if (port.startsWith('\\\\') || name.startsWith('\\\\') || port.includes('shared')) {
    return 'Shared Network';
  }
  if (
    port.startsWith('wsd') ||
    port.startsWith('ipp') ||
    port.startsWith('http') ||
    port.includes('wifi') ||
    port.includes('wi-fi') ||
    port.includes('wireless') ||
    port.includes('airprint') ||
    name.includes('wi-fi') ||
    name.includes('wifi') ||
    name.includes('wireless') ||
    driver.includes('wi-fi') ||
    driver.includes('wireless')
  ) {
    return 'Wi-Fi / LAN (IPP)';
  }
  if (
    port.startsWith('ip_') ||
    port.startsWith('tcp') ||
    port.startsWith('lpr') ||
    port.startsWith('raw') ||
    /^\d{1,3}(\.\d{1,3}){3}/.test(port) ||
    port.includes('ethernet') ||
    port.includes('lan') ||
    name.includes('ethernet') ||
    name.includes('network') ||
    name.includes('lan')
  ) {
    return 'Ethernet / LAN';
  }
  return 'USB (System Spooler)';
}

export function isVirtualNonHardwarePrinter(printer: ShopPrinter): boolean {
  if (LEGACY_PRINTER_IDS.has(printer.id)) return true;
  return isVirtualPrinterByMetadata(
    printer.name,
    printer.driverName,
    printer.portName,
    printer.model
  );
}

// ---------------------------------------------------------------------------
// Exact Calendar & Duration Date Calculation Utilities (UTC)
// ---------------------------------------------------------------------------
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000; // Exact 168 hours

function addExactSevenDays(startDate: Date): Date {
  return new Date(startDate.getTime() + SEVEN_DAYS_MS);
}

function addOneCalendarMonth(startDate: Date): Date {
  const year = startDate.getUTCFullYear();
  const month = startDate.getUTCMonth();
  const day = startDate.getUTCDate();
  const hours = startDate.getUTCHours();
  const minutes = startDate.getUTCMinutes();
  const seconds = startDate.getUTCSeconds();
  const ms = startDate.getUTCMilliseconds();

  const targetMonthIndex = month + 1;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = targetMonthIndex % 12;

  // Days in target month (day 0 of next month gives last day of target month)
  const daysInTargetMonth = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, daysInTargetMonth);

  return new Date(
    Date.UTC(targetYear, normalizedMonth, clampedDay, hours, minutes, seconds, ms)
  );
}

function addOneCalendarYear(startDate: Date): Date {
  const targetYear = startDate.getUTCFullYear() + 1;
  const month = startDate.getUTCMonth();
  const day = startDate.getUTCDate();
  const hours = startDate.getUTCHours();
  const minutes = startDate.getUTCMinutes();
  const seconds = startDate.getUTCSeconds();
  const ms = startDate.getUTCMilliseconds();

  const daysInTargetMonth = new Date(Date.UTC(targetYear, month + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, daysInTargetMonth);

  return new Date(Date.UTC(targetYear, month, clampedDay, hours, minutes, seconds, ms));
}

function normalizePlanInfo(planNameRaw?: string): {
  planType: SubscriptionPlanType;
  planDisplayName: '7-Day Free Trial' | 'Monthly Plan' | 'Yearly Plan';
  priceInr: number;
} {
  const lower = (planNameRaw || '').toLowerCase();
  if (lower.includes('year') || lower.includes('1,999') || lower.includes('1999')) {
    return {
      planType: 'yearly',
      planDisplayName: 'Yearly Plan',
      priceInr: 1999,
    };
  }
  if (lower.includes('month') || lower.includes('149')) {
    return {
      planType: 'monthly',
      planDisplayName: 'Monthly Plan',
      priceInr: 149,
    };
  }
  return {
    planType: 'free_trial',
    planDisplayName: '7-Day Free Trial',
    priceInr: 0,
  };
}

export function createInitialSubscriptionForShop(
  userId: string,
  email: string,
  planNameRaw: string | undefined,
  activationDate: Date,
  transactionId?: string
): ShopSubscription {
  const { planType, planDisplayName, priceInr } = normalizePlanInfo(planNameRaw);
  const startIso = activationDate.toISOString();

  if (planType === 'free_trial') {
    const endIso = addExactSevenDays(activationDate).toISOString();
    return {
      userId,
      email,
      currentPlan: 'free_trial',
      planDisplayName: '7-Day Free Trial',
      priceInr: 0,
      status: 'trial_active',
      trialUsed: true,
      trialStartAt: startIso,
      trialEndAt: endIso,
      subscriptionStartAt: startIso,
      subscriptionEndAt: endIso,
      lastPaymentId: transactionId || null,
      lastPaymentAmountInr: 0,
      lastPaymentAt: null,
      updatedAt: startIso,
    };
  }

  return {
    userId,
    email,
    currentPlan: planType,
    planDisplayName,
    priceInr,
    status: 'expired',
    trialUsed: true,
    trialStartAt: null,
    trialEndAt: null,
    subscriptionStartAt: startIso,
    subscriptionEndAt: startIso,
    lastPaymentId: transactionId || null,
    lastPaymentAmountInr: 0,
    lastPaymentAt: null,
    updatedAt: startIso,
  };
}

// Authoritative Backend Clock (supports controlled test-clock offset for lifecycle verification)
function getServerNowFromDatabase(db: DatabaseSchema): Date {
  const offset = Number(db.platformSettings.testClockOffsetMs || 0);
  return new Date(Date.now() + offset);
}

function hashAgentToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function constantTimeTokenHashEqual(hashA?: string | null, hashB?: string | null): boolean {
  if (!hashA || !hashB) return false;
  const bufA = Buffer.from(hashA, 'utf8');
  const bufB = Buffer.from(hashB, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function hasEmbeddedAuthenticodeSignature(peBuffer: Buffer): boolean {
  if (peBuffer.length < 0x100 || peBuffer.toString('ascii', 0, 2) !== 'MZ') {
    return false;
  }
  const peOffset = peBuffer.readUInt32LE(0x3c);
  if (
    peOffset + 24 + 128 > peBuffer.length ||
    peBuffer.toString('ascii', peOffset, peOffset + 4) !== 'PE\x00\x00'
  ) {
    return false;
  }
  const optionalHeaderOffset = peOffset + 24;
  const magic = peBuffer.readUInt16LE(optionalHeaderOffset);
  const dataDirOffset =
    magic === 0x10b
      ? optionalHeaderOffset + 96
      : magic === 0x20b
      ? optionalHeaderOffset + 112
      : -1;
  if (dataDirOffset < 0) return false;

  // IMAGE_DIRECTORY_ENTRY_SECURITY is DataDirectory[4] (8 bytes: fileOffset + size)
  const securityEntryOffset = dataDirOffset + 4 * 8;
  if (securityEntryOffset + 8 > peBuffer.length) {
    return false;
  }
  const certOffset = peBuffer.readUInt32LE(securityEntryOffset);
  const certSize = peBuffer.readUInt32LE(securityEntryOffset + 4);
  return certOffset > 0 && certSize > 8 && certOffset + certSize <= peBuffer.length;
}

function generateSignedDownloadUrl(
  jobId: string,
  deviceId: string,
  expiresEpochSec: number
): string {
  const payload = `${jobId}|${deviceId}|${expiresEpochSec}`;
  const sig = crypto
    .createHmac('sha256', AGENT_SIGNED_URL_SECRET)
    .update(payload)
    .digest('hex');
  return `/api/agent/jobs/${encodeURIComponent(jobId)}/download?deviceId=${encodeURIComponent(
    deviceId
  )}&expires=${expiresEpochSec}&sig=${sig}`;
}

function verifySignedDownloadParams(
  jobId: string,
  deviceId: string,
  expiresEpochSec: number,
  sig: string
): boolean {
  const nowSec = Math.floor(Date.now() / 1000);
  if (!jobId || !deviceId || !sig || !Number.isFinite(expiresEpochSec)) {
    return false;
  }
  if (nowSec > expiresEpochSec) {
    return false;
  }
  const payload = `${jobId}|${deviceId}|${expiresEpochSec}`;
  const expectedSig = crypto
    .createHmac('sha256', AGENT_SIGNED_URL_SECRET)
    .update(payload)
    .digest('hex');
  return expectedSig === sig;
}

function escapePdfText(text: string): string {
  return String(text || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/**
 * Generates or decodes a valid, spec-compliant %PDF-1.4 binary Buffer for a PrintJob.
 * If the customer uploaded a base64 PDF in `fileDataUrl`, decodes and serves those exact bytes.
 * Otherwise, constructs a clean multi-page PDF document matching the job's pageCount & options.
 */
function buildPrintablePdfBuffer(job: PrintJob): Buffer {
  if (job.fileDataUrl && job.fileDataUrl.startsWith('data:application/pdf;base64,')) {
    const base64Part = job.fileDataUrl.slice('data:application/pdf;base64,'.length);
    const decoded = Buffer.from(base64Part, 'base64');
    if (decoded.length > 32 && decoded.subarray(0, 4).toString('ascii') === '%PDF') {
      return decoded;
    }
  }

  const totalPages = Math.max(1, Math.min(50, Number(job.pageCount) || 1));
  const isLetter = job.options?.paperSize === 'letter';
  const mediaWidth = isLetter ? 612 : 595;
  const mediaHeight = isLetter ? 792 : 842;

  const objects: string[] = [];
  // Obj 1: Catalog
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  // Obj 2: Pages placeholder (filled after creating page objects)
  objects.push('');
  // Obj 3: Font
  objects.push(
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
  );

  const pageObjectIds: number[] = [];
  let nextObjId = 4;

  const rawLines = (job.contentPreview || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (let p = 1; p <= totalPages; p++) {
    const pageObjId = nextObjId++;
    const contentObjId = nextObjId++;
    pageObjectIds.push(pageObjId);

    const headerLine = `PrintXpress Production Job: ${job.queueToken || job.id} (Page ${p} of ${totalPages})`;
    const fileLine = `Document: ${job.fileName || 'Document.pdf'} | Size: ${(
      job.options?.paperSize || 'a4'
    ).toUpperCase()} | Mode: ${(job.options?.colorMode || 'bw').toUpperCase()} | Sides: ${
      job.options?.sides || 'single'
    } | Copies: ${job.options?.copies || 1}`;
    const customerLine = `Customer: ${job.customer?.name || 'Walk-In Customer'} | Station: ${
      job.stationId || 'MAIN'
    } | Payment: ${(job.payment?.status || 'paid').toUpperCase()}`;

    const bodyLines =
      rawLines.length > 0
        ? rawLines.slice(0, 18)
        : [
            'This PDF document was prepared by PrintXpress for automated Windows printing.',
            `Order ID: ${job.id}`,
            `Paper Size: ${(job.options?.paperSize || 'a4').toUpperCase()}`,
            `Color Mode: ${job.options?.colorMode === 'color' ? 'Full Color' : 'Black & White'}`,
            `Duplex Mode: ${job.options?.sides === 'duplex' ? 'Double-Sided (Duplex)' : 'Single-Sided'}`,
            `Page Range: ${job.options?.pageRange || 'All'}`,
            `Copies: ${job.options?.copies || 1}`,
          ];

    const streamOps: string[] = [
      'BT',
      '/F1 14 Tf',
      `50 ${mediaHeight - 60} Td`,
      `(${escapePdfText(headerLine)}) Tj`,
      '/F1 10 Tf',
      '0 -22 Td',
      `(${escapePdfText(fileLine)}) Tj`,
      '0 -16 Td',
      `(${escapePdfText(customerLine)}) Tj`,
      '0 -26 Td',
      '(--------------------------------------------------------------------------------) Tj',
    ];

    for (const line of bodyLines) {
      streamOps.push('0 -18 Td');
      streamOps.push(`(${escapePdfText(line.slice(0, 95))}) Tj`);
    }

    streamOps.push('ET');
    const streamContent = streamOps.join('\n') + '\n';
    const streamByteLen = Buffer.byteLength(streamContent, 'ascii');

    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${mediaWidth} ${mediaHeight}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${streamByteLen} >>\nstream\n${streamContent}endstream\nendobj\n`
    );
  }

  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds
    .map((id) => `${id} 0 R`)
    .join(' ')}] /Count ${totalPages} >>\nendobj\n`;

  let pdfString = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const objStr of objects) {
    offsets.push(Buffer.byteLength(pdfString, 'ascii'));
    pdfString += objStr;
  }

  const xrefOffset = Buffer.byteLength(pdfString, 'ascii');
  pdfString += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdfString += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdfString += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdfString, 'ascii');
}

function maskTokenDisplay(rawTokenOrMasked?: string): string {
  if (!rawTokenOrMasked) return 'pxa_61...';
  if (rawTokenOrMasked.endsWith('...')) return rawTokenOrMasked;
  const clean = rawTokenOrMasked.trim();
  if (clean.length <= 7) return `${clean}...`;
  return `${clean.slice(0, 6)}...`;
}

const AGENT_HEARTBEAT_STALE_MS = 45_000;

function getShopAgentDevicesFromDatabase(
  shop: StoredShopAccount,
  db: DatabaseSchema
): AgentDeviceInfo[] {
  const nowMs = Date.now();
  return db.agentDevices
    .filter(
      (d) =>
        !d.revoked &&
        (d.shopId === shop.id || d.shopEmail.toLowerCase() === shop.email.toLowerCase())
    )
    .map((d) => {
      const lastBeatIso = d.lastHeartbeatAt || d.lastSeenAt || d.pairedAt || new Date().toISOString();
      const lastBeatMs = new Date(lastBeatIso).getTime();
      const heartbeatAgeMs = Number.isFinite(lastBeatMs) ? Math.max(0, nowMs - lastBeatMs) : Infinity;
      const isHeartbeatFresh = heartbeatAgeMs <= AGENT_HEARTBEAT_STALE_MS;
      const isOnline = !d.revoked && d.status !== 'offline' && isHeartbeatFresh;
      const computedStatus: AgentDeviceInfo['status'] = isOnline
        ? d.status === 'degraded'
          ? 'degraded'
          : d.status === 'needs_attention'
          ? 'needs_attention'
          : 'online'
        : 'offline';
      const compName = d.computerName || d.deviceName || 'COUNTER-PC';
      const deviceSyncedPrinters = Array.isArray(shop.printers)
        ? shop.printers.filter(
            (p) =>
              !isVirtualNonHardwarePrinter(p) &&
              (p.agentDeviceId === d.deviceId || p.id.startsWith(`PRN-AGENT-${d.deviceId}-`))
          )
        : [];
      const deviceDefaultBw = deviceSyncedPrinters.find((p) => p.isDefaultBw)?.name;
      const deviceDefaultColor = deviceSyncedPrinters.find((p) => p.isDefaultColor)?.name;
      const mainPrn =
        deviceDefaultBw ||
        d.mainPrinter ||
        d.defaultPrinter ||
        deviceSyncedPrinters[0]?.name ||
        'Not selected';
      const colorPrn =
        deviceDefaultColor ||
        d.colorPrinter ||
        d.mainPrinter ||
        d.defaultPrinter ||
        deviceSyncedPrinters[0]?.name ||
        'Not selected';
      const discPrinters = Array.isArray(d.discoveredPrinters) ? d.discoveredPrinters : [];
      const prnDetails = Array.isArray(d.printerDetails) ? d.printerDetails : [];
      const detectedCount = Math.max(discPrinters.length, prnDetails.length);
      return {
        deviceId: d.deviceId,
        shopId: d.shopId,
        shopEmail: d.shopEmail,
        stationCode: d.stationCode,
        agentName: d.agentName || `Desktop app Â· ${compName}`,
        computerName: compName,
        deviceName: d.deviceName || compName,
        osVersion: d.osVersion || 'Windows 10/11 (x64)',
        agentVersion: d.agentVersion || '3.8.2',
        defaultPrinter: mainPrn,
        mainPrinter: mainPrn,
        colorPrinter: colorPrn,
        mainPrinterStatus: isOnline ? d.mainPrinterStatus || 'ONLINE' : 'OFFLINE',
        colorPrinterStatus: isOnline ? d.colorPrinterStatus || 'ONLINE' : 'OFFLINE',
        discoveredPrinters: discPrinters,
        printerDetails: prnDetails,
        status: computedStatus,
        stationRunning: d.stationRunning ?? true,
        currentActivity: isOnline
          ? d.currentActivity || 'Station active â€” polling print queue'
          : 'Offline â€” no recent heartbeat from Windows Agent',
        simulationMode: Boolean(d.simulationMode),
        lastSeenAt: d.lastSeenAt,
        lastHeartbeatAt: lastBeatIso,
        pairedAt: d.pairedAt,
        pollIntervalSeconds: d.pollIntervalSeconds || 3,
        pendingJobsCount: d.pendingJobsCount || 0,
        completedJobsCount: d.completedJobsCount || 0,
        successfulJobsCount: d.successfulJobsCount ?? d.completedJobsCount ?? 0,
        failedJobsCount: d.failedJobsCount || 0,
        lastError: d.lastError ?? null,
        lastSyncError: d.lastSyncError ?? null,
        lastPrintError: d.lastPrintError ?? d.lastError ?? null,
        lastSyncAt: d.lastSyncAt || lastBeatIso,
        windowsPrintersDetectedCount:
          typeof d.windowsPrintersDetectedCount === 'number'
            ? d.windowsPrintersDetectedCount
            : detectedCount,
        backendPrintersSyncedCount: deviceSyncedPrinters.length,
        maskedKey: d.maskedKey || 'pxa_61...',
        heartbeatHistory: Array.isArray(d.heartbeatHistory)
          ? d.heartbeatHistory.slice(0, 25)
          : [],
      };
    });
}

function hasOnlineWindowsAgent(
  shop: StoredShopAccount | undefined,
  db: DatabaseSchema
): boolean {
  if (!shop) return false;
  const devices = getShopAgentDevicesFromDatabase(shop, db);
  return devices.some((d) => d.status === 'online' || d.status === 'degraded');
}

function isJobEligibleForWindowsAgent(job: PrintJob): boolean {
  if (job.status === 'cancelled' || job.status === 'completed') return false;
  if (job.heldForSpecialPaper && !job.releasedByAdmin) return false;
  const paymentVerified =
    job.payment?.status === 'paid' &&
    (job.payment?.verifiedByServer === true ||
      job.payment?.webhookSignatureVerified === true ||
      job.releasedByAdmin === true ||
      Boolean(job.payment?.paidAt));
  if (!paymentVerified && !job.releasedByAdmin) return false;
  const state = job.agentState || 'READY';
  return state === 'READY';
}

function hasAuthorizationHeader(req: express.Request): boolean {
  return String(req.headers.authorization || '').trim().length > 0;
}

function authenticateAgentRequestFromDatabase(
  req: express.Request,
  db: DatabaseSchema
): { device: StoredAgentDevice; shop: StoredShopAccount } | null {
  const authHeader = String(req.headers.authorization || '').trim();
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return null;
  }
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) return null;

  const tokenHash = hashAgentToken(rawToken);
  const device = db.agentDevices.find(
    (d) =>
      !d.revoked &&
      constantTimeTokenHashEqual(d.accessTokenHash, tokenHash) &&
      !(Array.isArray(d.previousAccessTokenHashes) && d.previousAccessTokenHashes.includes(tokenHash))
  );
  if (!device) return null;

  const expiresMs = new Date(device.accessTokenExpiresAt).getTime();
  if (!Number.isFinite(expiresMs) || Date.now() > expiresMs) {
    return null;
  }

  const shop = db.shops.find(
    (s) => s.id === device.shopId || s.email.toLowerCase() === device.shopEmail.toLowerCase()
  );
  if (!shop) return null;

  return { device, shop };
}

// ---------------------------------------------------------------------------
// Real-Time & Background Automatic Subscription Expiration Engine
// ---------------------------------------------------------------------------
function evaluateShopSubscriptionAtClock(
  shop: StoredShopAccount,
  getServerNow: () => Date
): {
  changed: boolean;
  isExpired: boolean;
  enrichedSubscription: ShopSubscription;
} {
  const now = getServerNow();
  const nowMs = now.getTime();
  const sub = shop.subscription;
  const endMs = new Date(sub.subscriptionEndAt).getTime();

  let changed = false;
  if (sub.status !== 'expired' && nowMs >= endMs) {
    sub.status = 'expired';
    sub.updatedAt = now.toISOString();
    sub.trialUsed = true;
    changed = true;
  }

  const remainingMs = sub.status === 'expired' ? 0 : Math.max(0, endMs - nowMs);
  return {
    changed,
    isExpired: sub.status === 'expired',
    enrichedSubscription: {
      ...sub,
      remainingMs,
      serverTime: now.toISOString(),
    },
  };
}

// ---------------------------------------------------------------------------
// Backend Paper Tray Tracking & Automatic <10% Low Paper Alert Evaluation
// ---------------------------------------------------------------------------
function evaluateShopPaperTrayStatusAtClock(
  shop: StoredShopAccount,
  allJobs: PrintJob[],
  getServerNow: () => Date
): PaperTrayStatus {
  const totalPapersLoaded =
    typeof shop.shopSettings.totalPapersLoaded === 'number' &&
    shop.shopSettings.totalPapersLoaded >= 0
      ? shop.shopSettings.totalPapersLoaded
      : 500;

  const shopValidJobs = allJobs.filter(
    (j) =>
      j.status !== 'cancelled' &&
      j.payment?.status === 'paid' &&
      (!j.stationId ||
        j.stationId === shop.shopSettings.stationCode ||
        j.stationId === shop.shopSettings.shopSlug)
  );

  const totalPapersPrinted = shopValidJobs.reduce(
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

  const alertThresholdPercent = 10;
  const isLowPaperAlert = remainingPercent < alertThresholdPercent;

  let alertMessage: string | null = null;
  if (remainingPapers === 0) {
    alertMessage = `Out of Paper Alert: Printer paper tray is empty (0 of ${totalPapersLoaded} sheets remaining â€” 0%). Please notify the counter staff to reload paper.`;
  } else if (isLowPaperAlert) {
    alertMessage = `Low Paper Alert: Remaining paper count has fallen below 10% (${remainingPapers} of ${totalPapersLoaded} sheets left â€” ${remainingPercent}%).`;
  }

  const status: PaperTrayStatus = {
    totalPapersLoaded,
    totalPapersPrinted,
    remainingPapers,
    remainingPercent,
    isLowPaperAlert,
    alertThresholdPercent,
    alertMessage,
    updatedAt: getServerNow().toISOString(),
  };

  shop.paperTrayStatus = status;
  return status;
}

export async function createApp(repository: PrintXpressRepository) {
  const db = await repository.initialize();
  let persistedSnapshot = structuredClone(db);
  let persistQueue: Promise<void> = Promise.resolve();
  const app = express();
  const getServerNow = () => getServerNowFromDatabase(db);
  const getShopAgentDevices = (shop: StoredShopAccount) =>
    getShopAgentDevicesFromDatabase(shop, db);
  const authenticateAgentRequest = (req: express.Request) =>
    authenticateAgentRequestFromDatabase(req, db);
  const evaluateShopSubscription = (shop: StoredShopAccount) =>
    evaluateShopSubscriptionAtClock(shop, getServerNow);
  const evaluateShopPaperTrayStatus = (shop: StoredShopAccount, jobs: PrintJob[]) =>
    evaluateShopPaperTrayStatusAtClock(shop, jobs, getServerNow);
  const persistDatabase = async () => {
    const snapshot = structuredClone(db);
    const operation = persistQueue.then(async () => {
      await repository.commitEntityChanges(diffDatabaseEntities(persistedSnapshot, snapshot));
      persistedSnapshot = snapshot;
    });
    persistQueue = operation.catch(() => undefined);
    await operation;
  };
  const markRepositoryStateCommitted = () => {
    persistedSnapshot = structuredClone(db);
  };
  const runAtomicRepositoryOperation = async <T>(operation: () => Promise<T>): Promise<T> => {
    const queuedOperation = persistQueue.then(operation);
    persistQueue = queuedOperation.then(
      () => undefined,
      () => undefined
    );
    const result = await queuedOperation;
    markRepositoryStateCommitted();
    return result;
  };
  const runSubscriptionExpirySweep = async () => {
    let anyChanged = false;
    for (const shop of db.shops) {
      const result = evaluateShopSubscription(shop);
      if (result.changed) {
        anyChanged = true;
        console.log(
          `[SubscriptionScheduler] Automatically expired subscription for ${shop.email} (${shop.subscription.planDisplayName}) at ${getServerNow().toISOString()}`
        );
      }
    }
    if (anyChanged) {
      await runAtomicRepositoryOperation(() =>
        repository.updatePlatformSettings(db.platformSettings)
      );
    }
  };
  const asyncRoute = (
    handler: (req: express.Request, res: express.Response) => Promise<void>
  ): express.RequestHandler => (req, res, next) => {
    void handler(req, res).catch(next);
  };

  app.locals.runSubscriptionExpirySweep = runSubscriptionExpirySweep;

  app.use(express.json({ limit: '25mb' }));

  // ---------------------------------------------------------------------------
  // 1. GET /api/state â€” Fetch current shop config, subscription, jobs & platform UPI ID
  // ---------------------------------------------------------------------------
  app.get('/api/state', asyncRoute(async (req, res) => {
    await runSubscriptionExpirySweep();

    const emailParam = String(req.query.email || '').trim().toLowerCase();
    const stationParam = String(req.query.station || '').trim().toLowerCase();

    let shop: StoredShopAccount | undefined;
    if (emailParam) {
      shop = db.shops.find((s) => s.email.toLowerCase() === emailParam);
    }
    if (!shop && stationParam) {
      shop = db.shops.find(
        (s) =>
          s.shopSettings.shopSlug.toLowerCase() === stationParam ||
          s.shopSettings.stationCode.toLowerCase() === stationParam
      );
    }
    if (!shop && db.shops.length > 0) {
      shop = db.shops[0];
    }

    if (!shop) {
      res.json({
        platformSettings: {
          planPaymentUpiId: db.platformSettings.planPaymentUpiId,
          planPaymentQrDataUrl:
            db.platformSettings.planPaymentQrDataUrl !== undefined
              ? db.platformSettings.planPaymentQrDataUrl
              : DEFAULT_PLATFORM_QR_URL,
          planPaymentQrFileName:
            db.platformSettings.planPaymentQrFileName || 'PrintXpress_Plan_Payment_QR.jpeg',
          serverTime: getServerNow().toISOString(),
          testClockOffsetMs: db.platformSettings.testClockOffsetMs || 0,
        },
        shop: null,
        jobs: [],
      });
      return;
    }

    const { isExpired, enrichedSubscription } = evaluateShopSubscription(shop);

    // If subscription is expired, protected print queue jobs are withheld from dashboard
    const shopJobs = isExpired
      ? []
      : db.jobs.filter(
          (j) =>
            !j.stationId ||
            j.stationId === shop!.shopSettings.stationCode ||
            j.stationId === shop!.shopSettings.shopSlug
        );

    const shopTransactions = db.transactions.filter(
      (t) => t.shopEmail.toLowerCase() === shop!.email.toLowerCase()
    );
    const paperTrayStatus = evaluateShopPaperTrayStatus(shop, db.jobs);
    const agentDevices = getShopAgentDevices(shop);
    const nowMs = Date.now();
    const agentPairingCodes = db.agentPairingCodes.filter(
      (c) =>
        !c.consumed &&
        (c.shopId === shop!.id || (c.shopEmail || '').toLowerCase() === shop!.email.toLowerCase()) &&
        new Date(c.expiresAt).getTime() > nowMs
    );

    res.json({
      platformSettings: {
        planPaymentUpiId: db.platformSettings.planPaymentUpiId,
        planPaymentQrDataUrl:
          db.platformSettings.planPaymentQrDataUrl !== undefined
            ? db.platformSettings.planPaymentQrDataUrl
            : DEFAULT_PLATFORM_QR_URL,
        planPaymentQrFileName:
          db.platformSettings.planPaymentQrFileName || 'PrintXpress_Plan_Payment_QR.jpeg',
        serverTime: getServerNow().toISOString(),
        testClockOffsetMs: db.platformSettings.testClockOffsetMs || 0,
      },
      shop: {
        id: shop.id,
        email: shop.email,
        shopSettings: shop.shopSettings,
        pricingConfig: shop.pricingConfig,
        printers: shop.printers,
        subscription: enrichedSubscription,
        paperTrayStatus,
        transactions: shopTransactions,
        agentDevices,
        agentPairingCodes,
      },
      jobs: shopJobs,
    });
  }));

  // ---------------------------------------------------------------------------
  // 1A. POST /api/platform/login â€” Authenticate Website Admin (/admin)
  // ---------------------------------------------------------------------------
  app.post('/api/platform/login', asyncRoute(async (req, res) => {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const cleanPassword = String(req.body?.password || '').trim();

    if (!cleanEmail || !cleanPassword) {
      res.status(400).json({ error: 'Please enter Website Admin email and password.' });
      return;
    }

    const platformSettings = await repository.getPlatformSettings();
    const configuredEmail = platformSettings.adminEmail.toLowerCase();
    const configuredPass = platformSettings.adminPassword;

    if (cleanEmail !== configuredEmail || cleanPassword !== configuredPass) {
      res.status(401).json({
        error: 'Invalid Website Admin email or password.',
      });
      return;
    }

    res.json({
      ok: true,
      adminEmail: platformSettings.adminEmail,
    });
  }));

  // ---------------------------------------------------------------------------
  // 1B. POST /api/platform/change-password â€” Update Website Admin email & password
  // ---------------------------------------------------------------------------
  app.post('/api/platform/change-password', asyncRoute(async (req, res) => {
    const currentPassword = String(req.body?.currentPassword || '').trim();
    const newEmail = String(req.body?.newEmail || '').trim().toLowerCase();
    const newPassword = String(req.body?.newPassword || '').trim();

    const platformSettings = await repository.getPlatformSettings();
    if (currentPassword && currentPassword !== platformSettings.adminPassword) {
      res.status(401).json({ error: 'Current Website Admin password is incorrect.' });
      return;
    }

    if (!newPassword || newPassword.length < 4) {
      res.status(400).json({ error: 'New password must be at least 4 characters.' });
      return;
    }

    db.platformSettings = {
      ...platformSettings,
      adminEmail: newEmail || platformSettings.adminEmail,
      adminPassword: newPassword,
    };

    await runAtomicRepositoryOperation(() =>
      repository.updatePlatformSettings(db.platformSettings)
    );
    res.json({
      ok: true,
      adminEmail: db.platformSettings.adminEmail,
    });
  }));

  // ---------------------------------------------------------------------------
  // 1C. GET /api/platform/overview â€” Website Admin Dashboard data
  // ---------------------------------------------------------------------------
  app.get('/api/platform/overview', asyncRoute(async (_req, res) => {
    await runSubscriptionExpirySweep();

    const shopsSummary = db.shops.map((s) => {
      const { enrichedSubscription } = evaluateShopSubscription(s);
      return {
        id: s.id,
        email: s.email,
        shopName: s.shopSettings.shopName,
        location: s.shopSettings.address || s.shopSettings.counterName,
        planName: enrichedSubscription.planDisplayName,
        upiId: s.shopSettings.upiId,
        stationCode: s.shopSettings.stationCode,
        bwRate: s.pricingConfig.sheetRates.a4_bw_single,
        colorRate: s.pricingConfig.sheetRates.a4_color_single,
        printersCount: Array.isArray(s.printers) ? s.printers.length : 0,
        createdAt: s.createdAt,
        subscription: enrichedSubscription,
      };
    });

    res.json({
      platformSettings: {
        planPaymentUpiId: db.platformSettings.planPaymentUpiId,
        planPaymentQrDataUrl:
          db.platformSettings.planPaymentQrDataUrl !== undefined
            ? db.platformSettings.planPaymentQrDataUrl
            : DEFAULT_PLATFORM_QR_URL,
        planPaymentQrFileName:
          db.platformSettings.planPaymentQrFileName || 'PrintXpress_Plan_Payment_QR.jpeg',
        adminEmail: db.platformSettings.adminEmail,
        serverTime: getServerNow().toISOString(),
        testClockOffsetMs: db.platformSettings.testClockOffsetMs || 0,
      },
      shops: shopsSummary,
      transactions: db.transactions,
      usedTrialEmails: db.usedTrialEmails,
      totalJobsCount: db.jobs.length,
    });
  }));

  // ---------------------------------------------------------------------------
  // 1D. PUT /api/platform/settings â€” Update Website Admin Plan Payment UPI ID, Scanner QR & Credentials
  // ---------------------------------------------------------------------------
  app.put('/api/platform/settings', asyncRoute(async (req, res) => {
    db.platformSettings = await repository.getPlatformSettings();
    const cleanUpi = String(
      req.body?.planPaymentUpiId ?? db.platformSettings.planPaymentUpiId
    ).trim();

    const existingQrUrl =
      db.platformSettings.planPaymentQrDataUrl !== undefined
        ? db.platformSettings.planPaymentQrDataUrl
        : DEFAULT_PLATFORM_QR_URL;
    const existingQrName =
      db.platformSettings.planPaymentQrFileName || 'PrintXpress_Plan_Payment_QR.jpeg';
    const explicitlyRemovingQr = Boolean(req.body?.removePlanPaymentQr);

    let nextQrUrl = existingQrUrl;
    let nextQrName = existingQrName;
    if (explicitlyRemovingQr) {
      nextQrUrl = '';
      nextQrName = '';
    } else if (
      typeof req.body?.planPaymentQrDataUrl === 'string' &&
      req.body.planPaymentQrDataUrl.trim().length > 0
    ) {
      nextQrUrl = req.body.planPaymentQrDataUrl.trim();
      nextQrName =
        String(req.body?.planPaymentQrFileName || '').trim() || 'PrintXpress_Plan_Payment_QR.png';
    }

    db.platformSettings = {
      ...db.platformSettings,
      planPaymentUpiId: cleanUpi || db.platformSettings.planPaymentUpiId,
      planPaymentQrDataUrl: nextQrUrl,
      planPaymentQrFileName: nextQrName,
      ...(req.body?.adminEmail
        ? { adminEmail: String(req.body.adminEmail).trim().toLowerCase() }
        : {}),
      ...(req.body?.adminPassword
        ? { adminPassword: String(req.body.adminPassword).trim() }
        : {}),
    };
    await runAtomicRepositoryOperation(() =>
      repository.updatePlatformSettings(db.platformSettings)
    );
    res.json({
      platformSettings: {
        planPaymentUpiId: db.platformSettings.planPaymentUpiId,
        planPaymentQrDataUrl: db.platformSettings.planPaymentQrDataUrl,
        planPaymentQrFileName: db.platformSettings.planPaymentQrFileName,
        adminEmail: db.platformSettings.adminEmail,
      },
    });
  }));

  // ---------------------------------------------------------------------------
  // 1E. DELETE /api/platform/shops/:id â€” Delete a registered shop from Website Admin
  // ---------------------------------------------------------------------------
  app.delete('/api/platform/shops/:id', asyncRoute(async (req, res) => {
    const { id } = req.params;
    const targetShop = db.shops.find((s) => s.id === id);
    await runAtomicRepositoryOperation(() => repository.deleteShopAndRelatedData(id));
    db.shops = db.shops.filter((s) => s.id !== id);
    if (targetShop) {
      const targetEmail = targetShop.email.toLowerCase();
      db.agentDevices = db.agentDevices.filter(
        (d) => d.shopId !== id && d.shopEmail.toLowerCase() !== targetEmail
      );
      db.agentPairingCodes = db.agentPairingCodes.filter(
        (c) => c.shopId !== id && (c.shopEmail || '').toLowerCase() !== targetEmail
      );
    } else {
      db.agentDevices = db.agentDevices.filter((d) => d.shopId !== id);
      db.agentPairingCodes = db.agentPairingCodes.filter((c) => c.shopId !== id);
    }
    res.json({ ok: true });
  }));

  // ---------------------------------------------------------------------------
  // 1F. POST /api/subscription/check-eligibility â€” Check if email already used 7-Day Free Trial
  // ---------------------------------------------------------------------------
  app.post('/api/subscription/check-eligibility', asyncRoute(async (req, res) => {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    if (!cleanEmail) {
      res.json({ trialEligible: true, trialUsed: false });
      return;
    }
    const [existingShop, usedTrial] = await Promise.all([
      repository.getShopByEmail(cleanEmail),
      repository.hasUsedTrialEmail(cleanEmail),
    ]);
    const hasUsedTrial =
      usedTrial || Boolean(existingShop?.subscription?.trialUsed);
    res.json({
      trialEligible: !hasUsedTrial,
      trialUsed: hasUsedTrial,
    });
  }));

  // ---------------------------------------------------------------------------
  // 1G. POST /api/subscription/test-clock â€” Controlled Backend Clock & Expiry Simulator
  // ---------------------------------------------------------------------------
  app.post('/api/subscription/test-clock', asyncRoute(async (req, res) => {
    const action = String(req.body?.action || '').trim();
    const targetEmail = String(req.body?.email || '').trim().toLowerCase();

    if (action === 'reset') {
      db.platformSettings.testClockOffsetMs = 0;
    } else if (action === 'advance_7_days') {
      db.platformSettings.testClockOffsetMs =
        Number(db.platformSettings.testClockOffsetMs || 0) + SEVEN_DAYS_MS + 5000;
    } else if (action === 'advance_31_days') {
      db.platformSettings.testClockOffsetMs =
        Number(db.platformSettings.testClockOffsetMs || 0) + 32 * 24 * 60 * 60 * 1000;
    } else if (action === 'advance_366_days') {
      db.platformSettings.testClockOffsetMs =
        Number(db.platformSettings.testClockOffsetMs || 0) + 366 * 24 * 60 * 60 * 1000;
    } else if (action === 'expire_now' && targetEmail) {
      const targetShop = db.shops.find((s) => s.email.toLowerCase() === targetEmail);
      if (targetShop) {
        const pastIso = new Date(getServerNow().getTime() - 1000).toISOString();
        targetShop.subscription.subscriptionEndAt = pastIso;
        if (targetShop.subscription.currentPlan === 'free_trial') {
          targetShop.subscription.trialEndAt = pastIso;
        }
      }
    }

    await runSubscriptionExpirySweep();
    await persistDatabase();

    res.json({
      ok: true,
      serverTime: getServerNow().toISOString(),
      testClockOffsetMs: db.platformSettings.testClockOffsetMs || 0,
    });
  }));

  // ---------------------------------------------------------------------------
  // 2. POST /api/auth/register â€” Register a new shop from the 6-step wizard
  // ---------------------------------------------------------------------------
  app.post('/api/auth/register', asyncRoute(async (req, res) => {
    const body = req.body || {};
    const cleanEmail = String(body.email || '').trim().toLowerCase();
    const cleanPassword = String(body.password || '').trim();

    if (!cleanEmail || !cleanPassword) {
      res.status(400).json({ error: 'Shop email and password are required.' });
      return;
    }

    let shopSettings: ShopSettings;
    let pricingConfig: PricingConfig;

    if (body.shopSettings && typeof body.shopSettings === 'object') {
      shopSettings = {
        ...DEFAULT_SHOP_SETTINGS,
        ...body.shopSettings,
      };
    } else {
      const cleanShopName = String(body.shopName || 'PrintXpress Shop').trim();
      const cleanLocation = String(body.location || 'Main Campus').trim();
      const slug =
        cleanShopName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'printxpress-shop';

      shopSettings = {
        ...DEFAULT_SHOP_SETTINGS,
        shopName: cleanShopName,
        counterName: cleanLocation,
        address: cleanLocation,
        ownerName: String(body.ownerName || 'Shop Owner').trim(),
        shopSlug: slug,
        upiId: String(body.upiId || '').trim() || 'shop@upi',
        stationCode: `PX-${slug.toUpperCase().slice(0, 8)}`,
        planName: body.planName || 'Monthly Plan',
        autoPrintPaidJobs: true,
      };
    }

    const requestedPlanInfo = normalizePlanInfo(shopSettings.planName);
    const [existingShop, usedTrial] = await Promise.all([
      repository.getShopByEmail(cleanEmail),
      repository.hasUsedTrialEmail(cleanEmail),
    ]);
    const hasUsedTrial = usedTrial || Boolean(existingShop?.subscription?.trialUsed);

    // Enforce One-Time Free Trial Restriction
    if (requestedPlanInfo.planType === 'free_trial' && hasUsedTrial) {
      res.status(403).json({
        error:
          'One-Time Free Trial Restriction: This account has already used its 7-day free trial. Please choose the Monthly (â‚¹149) or Yearly (â‚¹1,999) subscription plan.',
      });
      return;
    }

    if (requestedPlanInfo.planType !== 'free_trial') {
      res.status(503).json({
        error: 'Online payments are temporarily unavailable. Paid subscriptions are not activated.',
      });
      return;
    }

    if (body.pricingConfig && typeof body.pricingConfig === 'object') {
      pricingConfig = {
        ...DEFAULT_PRICING,
        ...body.pricingConfig,
      };
    } else {
      const bwSingle = Number(body.bwRate) > 0 ? Number(body.bwRate) : 2.0;
      const bwDouble = Number(body.bwDoubleRate) > 0 ? Number(body.bwDoubleRate) : 1.5;
      const colorSingle = Number(body.colorRate) > 0 ? Number(body.colorRate) : 10.0;
      const colorDouble = Number(body.colorDoubleRate) > 0 ? Number(body.colorDoubleRate) : 8.0;

      pricingConfig = {
        ...DEFAULT_PRICING,
        baseBwRate: bwSingle,
        baseColorRate: colorSingle,
        sheetRates: {
          ...DEFAULT_PRICING.sheetRates,
          a4_bw_single: bwSingle,
          a4_bw_double: bwDouble,
          a4_color_single: colorSingle,
          a4_color_double: colorDouble,
        },
      };
    }

    const filteredPrinters = Array.isArray(body.printers)
      ? body.printers.filter((p: ShopPrinter) => p && !isVirtualNonHardwarePrinter(p))
      : INITIAL_SHOP_PRINTERS;

    const existingIdx = db.shops.findIndex((s) => s.email.toLowerCase() === cleanEmail);
    const shopId = existingIdx >= 0 ? db.shops[existingIdx].id : `SHOP-${Date.now()}`;
    const now = getServerNow();

    // Permanently record free trial usage for this email
    const subscription = createInitialSubscriptionForShop(
      shopId,
      cleanEmail,
      requestedPlanInfo.planDisplayName,
      now
    );

    shopSettings.planName = subscription.planDisplayName;

    // Record Free Trial activation in transaction history
    let trialTransaction: SubscriptionTransaction | undefined;
    if (requestedPlanInfo.planType === 'free_trial') {
      const trialTxId = `TRIAL-${Date.now()}`;
      subscription.lastPaymentId = trialTxId;
      trialTransaction = {
        transactionId: trialTxId,
        orderId: `ORD-TRIAL-${Date.now()}`,
        shopEmail: cleanEmail,
        shopName: shopSettings.shopName,
        planType: 'free_trial',
        planName: '7-Day Free Trial',
        amountInr: 0,
        currency: 'INR',
        paymentMethod: 'free_trial',
        paymentStatus: 'verified',
        signatureVerified: true,
        paidAt: subscription.subscriptionStartAt,
        validFrom: subscription.subscriptionStartAt,
        validUntil: subscription.subscriptionEndAt,
      };
    }

    const newAccount: StoredShopAccount = {
      id: shopId,
      email: cleanEmail,
      password: cleanPassword,
      shopSettings,
      pricingConfig,
      printers: filteredPrinters,
      subscription,
      createdAt: now.toISOString(),
    };

    const registered = await runAtomicRepositoryOperation(() =>
      repository.registerTrialShop({
        email: cleanEmail,
        shop: newAccount,
        transaction: trialTransaction,
      })
    );
    if (!registered) {
      res.status(403).json({
        error:
          'One-Time Free Trial Restriction: This account has already used its 7-day free trial. Please choose the Monthly (â‚¹149) or Yearly (â‚¹1,999) subscription plan.',
      });
      return;
    }

    const registeredShopIndex = db.shops.findIndex(
      (shop) => shop.email.toLowerCase() === cleanEmail
    );
    if (registeredShopIndex >= 0) db.shops[registeredShopIndex] = newAccount;
    else db.shops.unshift(newAccount);
    if (!db.usedTrialEmails.includes(cleanEmail)) db.usedTrialEmails.push(cleanEmail);
    if (trialTransaction) db.transactions.unshift(trialTransaction);

    const { enrichedSubscription } = evaluateShopSubscription(newAccount);
    const paperTrayStatus = evaluateShopPaperTrayStatus(newAccount, db.jobs);
    await persistDatabase();

    res.status(201).json({
      shop: {
        id: newAccount.id,
        email: newAccount.email,
        shopSettings: newAccount.shopSettings,
        pricingConfig: newAccount.pricingConfig,
        printers: newAccount.printers,
        subscription: enrichedSubscription,
        paperTrayStatus,
        transactions: db.transactions.filter(
          (t) => t.shopEmail.toLowerCase() === cleanEmail
        ),
      },
      jobs: [],
    });
  }));

  // ---------------------------------------------------------------------------
  // 3. POST /api/auth/login â€” Authenticate an existing registered shop
  // ---------------------------------------------------------------------------
  app.post('/api/auth/login', asyncRoute(async (req, res) => {
    await runSubscriptionExpirySweep();

    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const cleanPassword = String(req.body?.password || '').trim();

    if (!cleanEmail || !cleanPassword) {
      res.status(400).json({ error: 'Please enter both your shop email and password.' });
      return;
    }

    const foundIdx = db.shops.findIndex((s) => s.email.toLowerCase() === cleanEmail);
    const foundShop = foundIdx >= 0 ? db.shops[foundIdx] : undefined;
    if (!foundShop) {
      res.status(401).json({
        error: 'No registered shop found with this email. Please register your shop first.',
      });
      return;
    }

    if (foundShop.password !== cleanPassword) {
      res.status(401).json({
        error: 'Incorrect password for this shop account.',
      });
      return;
    }

    // Keep the most recently authenticated shop at index 0 for default station resolution
    if (foundIdx > 0) {
      db.shops.splice(foundIdx, 1);
      db.shops.unshift(foundShop);
      await persistDatabase();
    }

    const { isExpired, enrichedSubscription } = evaluateShopSubscription(foundShop);
    const paperTrayStatus = evaluateShopPaperTrayStatus(foundShop, db.jobs);

    const shopJobs = isExpired
      ? []
      : db.jobs.filter(
          (j) =>
            !j.stationId ||
            j.stationId === foundShop.shopSettings.stationCode ||
            j.stationId === foundShop.shopSettings.shopSlug
        );

    res.json({
      shop: {
        id: foundShop.id,
        email: foundShop.email,
        shopSettings: foundShop.shopSettings,
        pricingConfig: foundShop.pricingConfig,
        printers: foundShop.printers,
        subscription: enrichedSubscription,
        paperTrayStatus,
        transactions: db.transactions.filter(
          (t) => t.shopEmail.toLowerCase() === cleanEmail
        ),
      },
      jobs: shopJobs,
    });
  }));

  // ---------------------------------------------------------------------------
  // 3B. POST /api/auth/change-password â€” Change a shop's login password
  // ---------------------------------------------------------------------------
  app.post('/api/auth/change-password', asyncRoute(async (req, res) => {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const currentPassword = String(req.body?.currentPassword || '').trim();
    const newPassword = String(req.body?.newPassword || '').trim();

    const foundShop = db.shops.find((s) => s.email.toLowerCase() === cleanEmail);
    if (!foundShop) {
      res.status(404).json({ error: 'Shop account not found.' });
      return;
    }

    if (currentPassword && foundShop.password !== currentPassword) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    if (!newPassword || newPassword.length < 4) {
      res.status(400).json({ error: 'New password must be at least 4 characters.' });
      return;
    }

    foundShop.password = newPassword;
    await persistDatabase();
    res.json({ ok: true });
  }));

  // ---------------------------------------------------------------------------
  // 4. PUT /api/shop/update â€” Update shop settings, pricing, or printers (Protected)
  // ---------------------------------------------------------------------------
  app.put('/api/shop/update', asyncRoute(async (req, res) => {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const incomingSlug = String(req.body?.shopSettings?.shopSlug || '').trim().toLowerCase();
    const incomingStation = String(req.body?.shopSettings?.stationCode || '').trim().toLowerCase();

    let shopIdx = db.shops.findIndex((s) => cleanEmail && s.email.toLowerCase() === cleanEmail);
    if (shopIdx === -1 && (incomingSlug || incomingStation)) {
      shopIdx = db.shops.findIndex(
        (s) =>
          (incomingSlug && s.shopSettings.shopSlug.toLowerCase() === incomingSlug) ||
          (incomingStation && s.shopSettings.stationCode.toLowerCase() === incomingStation)
      );
    }
    if (shopIdx === -1 && db.shops.length > 0) {
      shopIdx = 0;
    }

    const shop = shopIdx >= 0 ? db.shops[shopIdx] : undefined;

    if (!shop) {
      res.status(404).json({ error: 'Shop account not found.' });
      return;
    }

    // Keep the actively updated shop at index 0 so refreshes without email param resolve to the same shop
    if (shopIdx > 0) {
      db.shops.splice(shopIdx, 1);
      db.shops.unshift(shop);
    }

    const { isExpired, enrichedSubscription } = evaluateShopSubscription(shop);
    if (isExpired) {
      res.status(403).json({
        code: 'SUBSCRIPTION_EXPIRED',
        error:
          'Your 7-day free trial or subscription has expired. Please choose a subscription plan to continue using our services.',
        subscription: enrichedSubscription,
      });
      return;
    }

    if (req.body.shopSettings) {
      const incomingSettings = req.body.shopSettings as ShopSettings;
      const existingQrUrl = shop.shopSettings.paymentQrDataUrl;
      const existingQrName = shop.shopSettings.paymentQrFileName;
      const explicitlyRemovingQr = Boolean(req.body.removePaymentQr);

      shop.shopSettings = { ...shop.shopSettings, ...incomingSettings };

      if (explicitlyRemovingQr) {
        shop.shopSettings.paymentQrDataUrl = '';
        shop.shopSettings.paymentQrFileName = '';
      } else if (existingQrUrl && !incomingSettings.paymentQrDataUrl) {
        // Preserve uploaded UPI QR permanently unless explicitly removed via Remove button
        shop.shopSettings.paymentQrDataUrl = existingQrUrl;
        shop.shopSettings.paymentQrFileName = existingQrName || 'Shop UPI QR';
      }
    }
    if (req.body.pricingConfig) {
      shop.pricingConfig = { ...shop.pricingConfig, ...req.body.pricingConfig };
    }
    if (Array.isArray(req.body.printers)) {
      const seenLower = new Set<string>();
      shop.printers = (req.body.printers as ShopPrinter[]).filter((p) => {
        if (!p || !p.name || isVirtualNonHardwarePrinter(p)) return false;
        const key = p.name.trim().toLowerCase();
        if (seenLower.has(key)) return false;
        seenLower.add(key);
        return true;
      });
      const defaultBw =
        shop.printers.find((p) => p.isDefaultBw)?.name || shop.printers[0]?.name || '';
      const defaultColor =
        shop.printers.find((p) => p.isDefaultColor)?.name || defaultBw || '';

      db.agentDevices.forEach((dev) => {
        if (
          !dev.revoked &&
          (dev.shopId === shop.id || dev.shopEmail.toLowerCase() === shop.email.toLowerCase())
        ) {
          if (defaultBw) {
            dev.mainPrinter = defaultBw;
            dev.defaultPrinter = defaultBw;
          }
          if (defaultColor) {
            dev.colorPrinter = defaultColor;
          }
          const mainObj = shop.printers.find(
            (p) => p.name.toLowerCase() === (dev.mainPrinter || '').toLowerCase()
          );
          const colorObj = shop.printers.find(
            (p) => p.name.toLowerCase() === (dev.colorPrinter || '').toLowerCase()
          );
          if (mainObj) {
            dev.mainPrinterStatus = mainObj.status === 'offline' ? 'OFFLINE' : 'ONLINE';
          }
          if (colorObj) {
            dev.colorPrinterStatus = colorObj.status === 'offline' ? 'OFFLINE' : 'ONLINE';
          }
        }
      });
    }

    const paperTrayStatus = evaluateShopPaperTrayStatus(shop, db.jobs);
    await persistDatabase();

    res.json({
      shop: {
        id: shop.id,
        email: shop.email,
        shopSettings: shop.shopSettings,
        pricingConfig: shop.pricingConfig,
        printers: shop.printers,
        subscription: enrichedSubscription,
        paperTrayStatus,
      },
    });
  }));

  // ---------------------------------------------------------------------------
  // 5. POST /api/jobs â€” Create a new print job from customer QR scan
  // ---------------------------------------------------------------------------
  app.post('/api/jobs', asyncRoute(async (req, res) => {
    const jobPayload = (req.body?.job || req.body) as PrintJob | undefined;
    if (!jobPayload || !jobPayload.id) {
      res.status(400).json({ error: 'Valid print job payload is required.' });
      return;
    }

    const targetShop =
      db.shops.find(
        (s) =>
          s.shopSettings.stationCode === jobPayload.stationId ||
          s.shopSettings.shopSlug === jobPayload.stationId
      ) || db.shops[0];

    if (targetShop) {
      const { isExpired } = evaluateShopSubscription(targetShop);
      if (isExpired) {
        res.status(403).json({
          code: 'SUBSCRIPTION_EXPIRED',
          error:
            'This shop subscription has expired. Please ask the shop owner to renew their subscription plan.',
        });
        return;
      }
    }

    const nowIso = getServerNow().toISOString();
    const isPaid = jobPayload.payment?.status === 'paid';
    const totalPagesToPrint =
      (jobPayload.options?.effectivePages || jobPayload.pageCount || 1) *
      (jobPayload.options?.copies || 1);
    const orderCoverSlipsOn = targetShop?.shopSettings?.orderCoverSlips !== false;
    const skipSinglePageOn = targetShop?.shopSettings?.skipSlipForSinglePage !== false;
    const computedIncludeCoverSlip =
      typeof jobPayload.includeCoverSlip === 'boolean'
        ? jobPayload.includeCoverSlip
        : orderCoverSlipsOn && !(skipSinglePageOn && totalPagesToPrint <= 1);

    const holdSpecialPaperOn = targetShop?.shopSettings?.holdSpecialPaperPrints !== false;
    const isSpecialPaper =
      jobPayload.options?.paperWeight === '180gsm_glossy' ||
      jobPayload.options?.paperWeight === '100gsm';
    const computedHeldForSpecialPaper =
      typeof jobPayload.heldForSpecialPaper === 'boolean'
        ? jobPayload.heldForSpecialPaper
        : Boolean(
            holdSpecialPaperOn &&
              isSpecialPaper &&
              !jobPayload.releasedByAdmin &&
              jobPayload.status !== 'printing'
          );

    const agentEvents: AgentJobEvent[] = Array.isArray(jobPayload.agentEvents)
      ? [...jobPayload.agentEvents]
      : [];

    if (isPaid && agentEvents.length === 0) {
      agentEvents.push({
        state: 'READY',
        timestamp: nowIso,
        message: computedHeldForSpecialPaper
          ? 'Payment verified; held in queue until special paper is loaded.'
          : 'Payment verified by server; job queued for Windows Print Agent.',
      });
    }

    const enrichedJob: PrintJob = {
      ...jobPayload,
      status: computedHeldForSpecialPaper ? 'queued' : jobPayload.status,
      includeCoverSlip: computedIncludeCoverSlip,
      heldForSpecialPaper: computedHeldForSpecialPaper,
      payment: jobPayload.payment
        ? {
            ...jobPayload.payment,
            verifiedByServer: isPaid ? true : Boolean(jobPayload.payment.verifiedByServer),
          }
        : jobPayload.payment,
      agentState: isPaid ? jobPayload.agentState || 'READY' : jobPayload.agentState,
      agentUpdatedAt: isPaid ? nowIso : jobPayload.agentUpdatedAt,
      agentEvents,
    };

    db.jobs.unshift(enrichedJob);

    if (targetShop && enrichedJob.assignedPrinterId && enrichedJob.payment?.status === 'paid') {
      targetShop.printers = targetShop.printers.map((p) =>
        p.id === enrichedJob.assignedPrinterId
          ? { ...p, jobsPrintedToday: (p.jobsPrintedToday || 0) + 1 }
          : p
      );
    }

    const paperTrayStatus = targetShop
      ? evaluateShopPaperTrayStatus(targetShop, db.jobs)
      : undefined;

    await persistDatabase();

    res.status(201).json({ job: enrichedJob, paperTrayStatus });
  }));

  // ---------------------------------------------------------------------------
  // 6. PATCH /api/jobs/:id â€” Update job status, payment, or printer assignment (Protected)
  // ---------------------------------------------------------------------------
  app.patch('/api/jobs/:id', asyncRoute(async (req, res) => {
    const { id } = req.params;
    const idx = db.jobs.findIndex((j) => j.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }

    const existing = db.jobs[idx];
    const targetShop =
      db.shops.find(
        (s) =>
          s.shopSettings.stationCode === existing.stationId ||
          s.shopSettings.shopSlug === existing.stationId
      ) || db.shops[0];

    if (targetShop) {
      const { isExpired } = evaluateShopSubscription(targetShop);
      if (isExpired) {
        res.status(403).json({
          code: 'SUBSCRIPTION_EXPIRED',
          error: 'Subscription expired. Renew your plan to manage print jobs.',
        });
        return;
      }
    }

    const nowIso = getServerNow().toISOString();
    const mergedPayment = req.body.payment
      ? { ...existing.payment, ...req.body.payment }
      : existing.payment;
    const newlyPaid =
      mergedPayment?.status === 'paid' && existing.payment?.status !== 'paid';

    if (newlyPaid && mergedPayment) {
      mergedPayment.verifiedByServer = true;
    }

    const updatedEvents = Array.isArray(existing.agentEvents)
      ? [...existing.agentEvents]
      : [];
    if (newlyPaid || (req.body.status === 'printing' && !existing.agentState)) {
      updatedEvents.push({
        state: 'READY',
        timestamp: nowIso,
        message:
          mergedPayment?.method === 'cash'
            ? 'Released by shop administrator (Cash marked as paid).'
            : 'Payment verified by server; ready for Windows Print Agent.',
      });
    }

    const updated: PrintJob = {
      ...existing,
      ...(req.body.status ? { status: req.body.status } : {}),
      ...(req.body.assignedPrinterId ? { assignedPrinterId: req.body.assignedPrinterId } : {}),
      ...(req.body.assignedPrinterName
        ? { assignedPrinterName: req.body.assignedPrinterName }
        : {}),
      ...(req.body.options ? { options: { ...existing.options, ...req.body.options } } : {}),
      ...(req.body.pricing ? { pricing: { ...existing.pricing, ...req.body.pricing } } : {}),
      ...(req.body.customer ? { customer: { ...existing.customer, ...req.body.customer } } : {}),
      ...(mergedPayment ? { payment: mergedPayment } : {}),
      ...(typeof req.body.heldForSpecialPaper === 'boolean'
        ? { heldForSpecialPaper: req.body.heldForSpecialPaper }
        : {}),
      ...(typeof req.body.includeCoverSlip === 'boolean'
        ? { includeCoverSlip: req.body.includeCoverSlip }
        : {}),
      ...(newlyPaid && mergedPayment?.method === 'counter'
        ? { releasedByAdmin: true, releasedByAdminAt: nowIso, heldForSpecialPaper: false }
        : {}),
      ...(newlyPaid || (req.body.status === 'printing' && !existing.agentState)
        ? { agentState: 'READY', agentUpdatedAt: nowIso, agentEvents: updatedEvents }
        : {}),
    };

    db.jobs[idx] = updated;
    await persistDatabase();

    res.json({ job: updated });
  }));

  // ---------------------------------------------------------------------------
  // 6B. POST /api/jobs/:id/release â€” Authorized Shop Admin explicit release for printing
  // ---------------------------------------------------------------------------
  app.post('/api/jobs/:id/release', asyncRoute(async (req, res) => {
    const { id } = req.params;
    const idx = db.jobs.findIndex((j) => j.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }

    const job = db.jobs[idx];
    const nowIso = getServerNow().toISOString();
    const events: AgentJobEvent[] = Array.isArray(job.agentEvents) ? [...job.agentEvents] : [];
    events.push({
      state: 'READY',
      timestamp: nowIso,
      message: 'Explicitly released by authorized shop administrator.',
    });

    const updatedJob: PrintJob = {
      ...job,
      status: 'printing',
      heldForSpecialPaper: false,
      releasedByAdmin: true,
      releasedByAdminAt: nowIso,
      payment: {
        ...job.payment,
        status: 'paid',
        paidAt: job.payment?.paidAt || nowIso,
        verifiedByServer: true,
      },
      agentState: 'READY',
      claimedByDeviceId: undefined,
      claimedAt: undefined,
      agentErrorMessage: undefined,
      agentUpdatedAt: nowIso,
      agentEvents: events,
    };

    db.jobs[idx] = updatedJob;
    await persistDatabase();

    res.json({ ok: true, job: updatedJob });
  }));

  // ---------------------------------------------------------------------------
  // 7. DELETE /api/jobs/:id â€” Remove or cancel a job
  // ---------------------------------------------------------------------------
  app.delete('/api/jobs/:id', asyncRoute(async (req, res) => {
    const { id } = req.params;
    db.jobs = db.jobs.filter((j) => j.id !== id);
    await persistDatabase();
    res.json({ ok: true });
  }));

  // ---------------------------------------------------------------------------
  // 7A. POST /api/agent/pairing-code â€” Generate a 5-minute 6-digit single-use pairing code
  // ---------------------------------------------------------------------------
  const pairingRateLimitMap = new Map<string, { count: number; windowStartMs: number }>();

  const syncRealAgentPrintersToShop = (
    shop: StoredShopAccount,
    deviceId: string,
    computerName: string,
    mainPrinter: string,
    colorPrinter: string,
    discoveredPrinters: string[],
    printerDetails: AgentDiscoveredPrinterDetail[]
  ) => {
    // Filter incoming agent printers to physical printers only (inspecting driver, port, model, name)
    const physicalDetailsMap = new Map<string, AgentDiscoveredPrinterDetail>();
    for (const d of printerDetails || []) {
      const pName = String(d?.name || '').trim();
      if (!pName) continue;
      if (isVirtualPrinterByMetadata(pName, d.driverName, d.portName, d.model)) continue;
      const key = pName.toLowerCase();
      if (!physicalDetailsMap.has(key)) {
        physicalDetailsMap.set(key, {
          ...d,
          name: pName,
          driverName: d.driverName || d.model || pName,
          model: d.driverName || d.model || pName,
          portName: d.portName || 'USB001',
          connectionType: classifyConnectionTypeFromDetail(d, pName),
        });
      }
    }

    const physicalNames: string[] = [];
    const seenLower = new Set<string>();
    for (const rawName of discoveredPrinters || []) {
      const pName = String(rawName || '').trim();
      if (!pName) continue;
      const key = pName.toLowerCase();
      if (seenLower.has(key)) continue;
      const detail = physicalDetailsMap.get(key);
      if (
        isVirtualPrinterByMetadata(
          pName,
          detail?.driverName,
          detail?.portName,
          detail?.model
        )
      ) {
        continue;
      }
      seenLower.add(key);
      physicalNames.push(pName);
    }
    for (const [key, detail] of physicalDetailsMap.entries()) {
      if (!seenLower.has(key)) {
        seenLower.add(key);
        physicalNames.push(detail.name);
      }
    }

    // Remove virtual printers and deduplicate strictly by (agentDeviceId || 'manual', lowerName)
    // so multiple computers with identical printer model names stay isolated per computer.
    const activeDeviceIds = new Set(
      db.agentDevices
        .filter(
          (d) =>
            !d.revoked &&
            (d.shopId === shop.id || d.shopEmail.toLowerCase() === shop.email.toLowerCase())
        )
        .map((d) => d.deviceId)
    );
    activeDeviceIds.add(deviceId);

    const dedupedExisting: ShopPrinter[] = [];
    const seenDevicePrinterKey = new Set<string>();
    for (const p of shop.printers) {
      if (!p || !p.name || isVirtualNonHardwarePrinter(p)) continue;
      if (p.isFromAgent && p.agentDeviceId && !activeDeviceIds.has(p.agentDeviceId)) {
        // Drop orphaned printers belonging to revoked computers
        continue;
      }
      const lower = p.name.trim().toLowerCase();
      const scopeKey = `${p.agentDeviceId || 'manual'}::${lower}`;
      if (seenDevicePrinterKey.has(scopeKey)) continue;
      seenDevicePrinterKey.add(scopeKey);
      dedupedExisting.push(p);
    }
    shop.printers = dedupedExisting;

    // Mark printers previously reported ONLY by this agent that are no longer connected as offline
    shop.printers = shop.printers.map((p) => {
      const lower = p.name.trim().toLowerCase();
      const belongsToThisAgent =
        p.agentDeviceId === deviceId || p.id.startsWith(`PRN-AGENT-${deviceId}-`);
      if (belongsToThisAgent && !seenLower.has(lower)) {
        return { ...p, status: 'offline' as const, computerName: p.computerName || computerName };
      }
      return p;
    });

    // Upsert physical printers reported by this Windows Agent scoped to this deviceId
    const usedIds = new Set(shop.printers.map((p) => p.id));
    physicalNames.forEach((pName, idx) => {
      const lower = pName.toLowerCase();
      const detail = physicalDetailsMap.get(lower);
      const connType = classifyConnectionTypeFromDetail(detail, pName);
      const driverStr = detail?.driverName || detail?.model || pName;
      const portStr = detail?.portName || 'USB001';
      const statusVal: ShopPrinter['status'] =
        detail?.status === 'OFFLINE' ? 'offline' : 'connected';
      const paperSizesArr = Array.isArray(detail?.paperSizes)
        ? (detail!.paperSizes
            .map((s) => String(s).toLowerCase())
            .filter((s) => ['a4', 'letter', 'a3', 'legal'].includes(s)) as ShopPrinter['paperSizes'])
        : (['a4', 'letter'] as ShopPrinter['paperSizes']);

      let existingIdx = shop.printers.findIndex(
        (p) =>
          (p.agentDeviceId === deviceId || p.id.startsWith(`PRN-AGENT-${deviceId}-`)) &&
          p.name.trim().toLowerCase() === lower
      );
      if (existingIdx < 0) {
        existingIdx = shop.printers.findIndex(
          (p) => !p.isFromAgent && !p.agentDeviceId && p.name.trim().toLowerCase() === lower
        );
      }

      if (existingIdx >= 0) {
        const cur = shop.printers[existingIdx];
        shop.printers[existingIdx] = {
          ...cur,
          name: pName,
          model: driverStr,
          driverName: driverStr,
          portName: portStr,
          connectionType: connType,
          status: statusVal,
          supportsColor: detail?.supportsColor ?? cur.supportsColor,
          supportsDuplex: detail?.supportsDuplex ?? cur.supportsDuplex,
          paperSizes: paperSizesArr.length > 0 ? paperSizesArr : cur.paperSizes,
          isFromAgent: true,
          agentDeviceId: deviceId,
          computerName,
        };
      } else {
        let candidateId = `PRN-AGENT-${deviceId}-${idx + 1}`;
        let suffix = idx + 1;
        while (usedIds.has(candidateId)) {
          suffix += 1;
          candidateId = `PRN-AGENT-${deviceId}-${suffix}`;
        }
        usedIds.add(candidateId);
        shop.printers.push({
          id: candidateId,
          name: pName,
          model: driverStr,
          driverName: driverStr,
          portName: portStr,
          connectionType: connType,
          status: statusVal,
          supportsColor: detail?.supportsColor ?? true,
          supportsDuplex: detail?.supportsDuplex ?? false,
          paperSizes: paperSizesArr.length > 0 ? paperSizesArr : ['a4', 'letter'],
          isDefaultBw: false,
          isDefaultColor: false,
          jobsPrintedToday: 0,
          tonerLevelPercent: 95,
          isFromAgent: true,
          agentDeviceId: deviceId,
          computerName,
        });
      }
    });

    // Preserve shop-wide default B&W and Colour printers when already assigned to an existing printer
    const thisDevicePrinters = shop.printers.filter((p) => p.agentDeviceId === deviceId);
    const cleanMain =
      mainPrinter && !isVirtualPrinterByMetadata(mainPrinter) ? mainPrinter : '';
    const cleanColor =
      colorPrinter && !isVirtualPrinterByMetadata(colorPrinter) ? colorPrinter : '';

    const hasShopDefaultBw = shop.printers.some(
      (p) => p.isDefaultBw && !isVirtualNonHardwarePrinter(p)
    );
    const hasShopDefaultColor = shop.printers.some(
      (p) => p.isDefaultColor && !isVirtualNonHardwarePrinter(p)
    );

    if (!hasShopDefaultBw && thisDevicePrinters.length > 0) {
      const targetBw =
        (cleanMain &&
          thisDevicePrinters.find((p) => p.name.toLowerCase() === cleanMain.toLowerCase())) ||
        thisDevicePrinters.find((p) => p.status === 'connected') ||
        thisDevicePrinters[0];
      if (targetBw) {
        shop.printers = shop.printers.map((p) => ({
          ...p,
          isDefaultBw: p.id === targetBw.id,
        }));
      }
    }

    if (!hasShopDefaultColor && thisDevicePrinters.length > 0) {
      const currentBwId = shop.printers.find((p) => p.isDefaultBw)?.id;
      const targetColor =
        (cleanColor &&
          thisDevicePrinters.find((p) => p.name.toLowerCase() === cleanColor.toLowerCase())) ||
        thisDevicePrinters.find((p) => p.supportsColor && p.status === 'connected') ||
        thisDevicePrinters.find((p) => p.supportsColor) ||
        thisDevicePrinters.find((p) => p.id === currentBwId) ||
        thisDevicePrinters[0];
      if (targetColor) {
        shop.printers = shop.printers.map((p) => ({
          ...p,
          isDefaultColor: p.id === targetColor.id,
        }));
      }
    }
  };

  app.post('/api/agent/pairing-code', asyncRoute(async (req, res) => {
    const clientKey = `gen_${String(req.ip || req.headers['x-forwarded-for'] || 'local')}`;
    const nowMs = Date.now();
    const rateEntry = pairingRateLimitMap.get(clientKey);
    if (rateEntry && nowMs - rateEntry.windowStartMs < 60000) {
      if (rateEntry.count >= 30) {
        res.status(429).json({
          error: 'Too many pairing code requests. Please wait a minute before requesting a new code.',
        });
        return;
      }
      rateEntry.count += 1;
    } else {
      pairingRateLimitMap.set(clientKey, { count: 1, windowStartMs: nowMs });
    }

    // Prune expired unconsumed codes so stale pairing sessions never accumulate
    db.agentPairingCodes = db.agentPairingCodes.filter(
      (c) => c.consumed || new Date(c.expiresAt).getTime() > nowMs - 60_000
    );

    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const shop = cleanEmail
      ? db.shops.find((s) => s.email.toLowerCase() === cleanEmail)
      : undefined;

    if (cleanEmail && !shop) {
      res.status(404).json({ error: 'Shop account not found for pairing code generation.' });
      return;
    }

    const computerName = String(
      req.body?.computerName || req.body?.deviceName || 'COUNTER-PC'
    )
      .trim()
      .slice(0, 120);
    const osVersion = String(req.body?.osVersion || 'Windows 11 Pro (x64)').trim().slice(0, 120);
    const agentVersion = String(req.body?.agentVersion || '3.8.2').trim().slice(0, 40);

    const rawDetails: AgentDiscoveredPrinterDetail[] = Array.isArray(req.body?.printerDetails)
      ? req.body.printerDetails
      : [];
    const printerDetails: AgentDiscoveredPrinterDetail[] = rawDetails
      .filter((d) => d && d.name && !isVirtualPrinterByMetadata(d.name, d.driverName, d.portName, d.model))
      .map((d) => ({
        ...d,
        name: String(d.name).trim(),
        model: d.driverName || d.model || String(d.name).trim(),
        driverName: d.driverName || d.model || String(d.name).trim(),
        portName: d.portName || 'USB001',
        connectionType: classifyConnectionTypeFromDetail(d, d.name),
      }));

    const rawDiscovered: string[] = Array.isArray(req.body?.discoveredPrinters)
      ? req.body.discoveredPrinters.map((p: unknown) => String(p).trim()).filter(Boolean)
      : [];
    const discoveredPrinters: string[] = Array.from(
      new Set(
        [
          ...rawDiscovered.filter((name) => {
            const det = printerDetails.find((pd) => pd.name.toLowerCase() === name.toLowerCase());
            return !isVirtualPrinterByMetadata(name, det?.driverName, det?.portName, det?.model);
          }),
          ...printerDetails.map((pd) => pd.name),
        ].filter(Boolean)
      )
    );

    const rawMain = String(
      req.body?.mainPrinter || req.body?.defaultPrinter || discoveredPrinters[0] || ''
    )
      .trim()
      .slice(0, 160);
    const mainPrinter = isVirtualPrinterByMetadata(rawMain) ? discoveredPrinters[0] || '' : rawMain;

    const rawColor = String(
      req.body?.colorPrinter || discoveredPrinters[1] || mainPrinter || ''
    )
      .trim()
      .slice(0, 160);
    const colorPrinter = isVirtualPrinterByMetadata(rawColor) ? mainPrinter : rawColor;

    const preferredRaw = String(req.body?.preferredCode || '').replace(/[\s-]+/g, '');
    const now = Date.now();
    const createdAt = new Date(now).toISOString();
    const expiresAt = new Date(now + 5 * 60 * 1000).toISOString();

    if (/^\d{6}$/.test(preferredRaw)) {
      const existingSamePc = db.agentPairingCodes.find(
        (c) =>
          !c.consumed &&
          c.code === preferredRaw &&
          new Date(c.expiresAt).getTime() > now &&
          (c.computerName || c.deviceName || '').toLowerCase() === computerName.toLowerCase() &&
          (c.shopEmail || '').toLowerCase() === (shop?.email || cleanEmail)
      );
      if (existingSamePc) {
        existingSamePc.osVersion = osVersion;
        existingSamePc.agentVersion = agentVersion;
        if (mainPrinter) existingSamePc.mainPrinter = mainPrinter;
        if (colorPrinter) existingSamePc.colorPrinter = colorPrinter;
        if (discoveredPrinters.length > 0) {
          existingSamePc.discoveredPrinters = discoveredPrinters;
        }
        if (printerDetails.length > 0) {
          existingSamePc.printerDetails = printerDetails;
        }
        existingSamePc.expiresAt = expiresAt;
        await persistDatabase();
        res.status(200).json({
          ok: true,
          code: existingSamePc.code,
          expiresAt: existingSamePc.expiresAt,
          expiresInSeconds: 300,
          pairingCode: existingSamePc,
        });
        return;
      }
    }

    const codeTaken = (codeVal: string) =>
      db.agentPairingCodes.some(
        (c) => !c.consumed && c.code === codeVal && new Date(c.expiresAt).getTime() > now
      );

    // Generate cryptographically secure 6-digit numeric pairing code (100000 - 999999)
    let sixDigitCode =
      /^\d{6}$/.test(preferredRaw) && !codeTaken(preferredRaw)
        ? preferredRaw
        : String(crypto.randomInt(100000, 1000000));
    while (codeTaken(sixDigitCode)) {
      sixDigitCode = String(crypto.randomInt(100000, 1000000));
    }

    const pairingInfo: StoredAgentPairingCode = {
      code: sixDigitCode,
      shopId: shop?.id,
      shopEmail: shop?.email || cleanEmail,
      stationCode: shop?.shopSettings.stationCode,
      deviceName: computerName,
      computerName,
      osVersion,
      agentVersion,
      mainPrinter,
      colorPrinter,
      discoveredPrinters,
      printerDetails,
      createdAt,
      expiresAt,
      consumed: false,
    };

    db.agentPairingCodes.unshift(pairingInfo);
    if (db.agentPairingCodes.length > 100) {
      db.agentPairingCodes = db.agentPairingCodes.slice(0, 100);
    }
    await persistDatabase();

    res.status(201).json({
      ok: true,
      code: sixDigitCode,
      expiresAt,
      expiresInSeconds: 300,
      pairingCode: pairingInfo,
    });
  }));

  // ---------------------------------------------------------------------------
  // 7B. POST /api/agent/pair â€” Pair Windows Print Agent via 6-digit code
  // ---------------------------------------------------------------------------
  app.post('/api/agent/pair', asyncRoute(async (req, res) => {
    const clientKey = String(req.ip || req.headers['x-forwarded-for'] || 'local');
    const nowMs = Date.now();
    const rateEntry = pairingRateLimitMap.get(clientKey);
    if (rateEntry && nowMs - rateEntry.windowStartMs < 60000) {
      if (rateEntry.count >= 25) {
        res.status(429).json({
          error: 'Too many pairing attempts. Please wait a minute and try again.',
        });
        return;
      }
    } else {
      pairingRateLimitMap.set(clientKey, { count: 0, windowStartMs: nowMs });
    }

    const rawInput = String(req.body?.pairingCode || req.body?.code || '').trim().toUpperCase();
    // Normalize 6-digit codes entered with spaces like "1 2 3 4 5 6" -> "123456"
    const digitsOnly = rawInput.replace(/[\s-]+/g, '');
    const normalizedCode = /^\d{6}$/.test(digitsOnly) ? digitsOnly : rawInput;

    if (!normalizedCode || !/^\d{6}$/.test(normalizedCode)) {
      res.status(400).json({ error: 'Please enter a valid 6-digit pairing code from the Windows Agent.' });
      return;
    }

    const foundCode = structuredClone(
      db.agentPairingCodes.find(
        (c) =>
          c.code.toUpperCase() === normalizedCode ||
          c.code.replace(/[\s-]+/g, '') === normalizedCode
      )
    );

    if (!foundCode) {
      const entry = pairingRateLimitMap.get(clientKey) || { count: 0, windowStartMs: nowMs };
      entry.count += 1;
      pairingRateLimitMap.set(clientKey, entry);
      res.status(404).json({
        error: 'Invalid 6-digit pairing code. Please check the code displayed in the PrintXpress Windows Agent.',
      });
      return;
    }

    if (foundCode.consumed) {
      res.status(409).json({
        error: 'This single-use pairing code has already been used. Generate a new code in the Windows Agent.',
      });
      return;
    }

    // Allow test simulation of expired code via simulateExpired or normal expiry check
    if (req.body?.simulateExpired === true || Date.now() > new Date(foundCode.expiresAt).getTime()) {
      res.status(410).json({
        error: 'This 6-digit pairing code has expired (codes are valid for 5 minutes). Please generate a new code.',
      });
      return;
    }

    const reqEmail = String(req.body?.email || '').trim().toLowerCase();
    const boundEmail = String(foundCode.shopEmail || '').trim().toLowerCase();
    let shop: StoredShopAccount | undefined;

    if (reqEmail) {
      shop = db.shops.find((s) => s.email.toLowerCase() === reqEmail);
      if (!shop) {
        res.status(404).json({
          error: 'Logged-in shop account not found. Please log in or register your shop first.',
        });
        return;
      }
      if (
        (foundCode.shopId && foundCode.shopId !== shop.id) ||
        (boundEmail && boundEmail !== shop.email.toLowerCase())
      ) {
        res.status(403).json({
          error: 'This pairing code belongs to a different shop account.',
        });
        return;
      }
    } else if (boundEmail || foundCode.shopId) {
      shop = db.shops.find(
        (s) =>
          (foundCode.shopId && s.id === foundCode.shopId) ||
          (boundEmail && s.email.toLowerCase() === boundEmail)
      );
    }

    if (!shop) {
      res.status(400).json({
        error: 'Shop authentication required to pair a Windows Print Agent. Please sign in to your shop first.',
      });
      return;
    }

    shop = structuredClone(shop);

    // Prioritize the computerName and printers reported by the Windows Agent when it generated the 6-digit code
    const computerName = String(
      foundCode.computerName ||
        foundCode.deviceName ||
        req.body?.computerName ||
        req.body?.deviceName ||
        'COUNTER-PC'
    )
      .trim()
      .slice(0, 120);
    const agentName = String(
      req.body?.agentName || `Desktop app Â· ${computerName}`
    )
      .trim()
      .slice(0, 140);
    const osVersion = String(
      foundCode.osVersion || req.body?.osVersion || 'Windows 11 Pro (x64)'
    )
      .trim()
      .slice(0, 120);
    const agentVersion = String(
      foundCode.agentVersion || req.body?.agentVersion || '3.8.2'
    )
      .trim()
      .slice(0, 40);

    const rawDiscoveredFromAgent: string[] =
      Array.isArray(foundCode.discoveredPrinters) && foundCode.discoveredPrinters.length > 0
        ? foundCode.discoveredPrinters
        : Array.isArray(req.body?.discoveredPrinters) && req.body.discoveredPrinters.length > 0
        ? req.body.discoveredPrinters.map((p: unknown) => String(p).trim()).filter(Boolean)
        : [];

    const rawDetailsFromAgent: AgentDiscoveredPrinterDetail[] =
      Array.isArray(foundCode.printerDetails) && foundCode.printerDetails.length > 0
        ? foundCode.printerDetails
        : Array.isArray(req.body?.printerDetails) && req.body.printerDetails.length > 0
        ? req.body.printerDetails
        : [];

    const printerDetails: AgentDiscoveredPrinterDetail[] = rawDetailsFromAgent
      .filter((d) => d && d.name && !isVirtualPrinterByMetadata(d.name, d.driverName, d.portName, d.model))
      .map((d) => ({
        ...d,
        name: String(d.name).trim(),
        model: d.driverName || d.model || String(d.name).trim(),
        driverName: d.driverName || d.model || String(d.name).trim(),
        portName: d.portName || 'USB001',
        connectionType: classifyConnectionTypeFromDetail(d, d.name),
      }));

    const discoveredPrinters: string[] = Array.from(
      new Set(
        [
          ...rawDiscoveredFromAgent.filter((name) => {
            const det = printerDetails.find((pd) => pd.name.toLowerCase() === name.toLowerCase());
            return !isVirtualPrinterByMetadata(name, det?.driverName, det?.portName, det?.model);
          }),
          ...printerDetails.map((pd) => pd.name),
        ].filter(Boolean)
      )
    );

    const candidateMain = String(
      foundCode.mainPrinter ||
        req.body?.mainPrinter ||
        req.body?.defaultPrinter ||
        discoveredPrinters[0] ||
        ''
    )
      .trim()
      .slice(0, 160);
    const mainPrinter = isVirtualPrinterByMetadata(candidateMain)
      ? discoveredPrinters[0] || ''
      : candidateMain;

    const candidateColor = String(
      foundCode.colorPrinter ||
        req.body?.colorPrinter ||
        discoveredPrinters.find(
          (p) => p.toLowerCase().includes('color') || p.toLowerCase().includes('pixma')
        ) ||
        discoveredPrinters[1] ||
        mainPrinter
    )
      .trim()
      .slice(0, 160);
    const colorPrinter = isVirtualPrinterByMetadata(candidateColor)
      ? mainPrinter
      : candidateColor;

    // By default, pairing a new computer preserves all other registered computers for multi-computer support.
    // Re-pairing the exact same computerName supersedes its previous entry to prevent duplicate entries.
    const replaceExisting = Boolean(req.body?.replaceExisting);
    const revokedDeviceIds: string[] = [];
    db.agentDevices.forEach((d) => {
      const sameShop =
        d.shopId === shop!.id || d.shopEmail.toLowerCase() === shop!.email.toLowerCase();
      if (!sameShop) return;
      if (
        replaceExisting ||
        ((d.computerName || d.deviceName).toLowerCase() === computerName.toLowerCase() &&
          req.body?.allowDuplicateComputer !== true)
      ) {
        revokedDeviceIds.push(d.deviceId);
      }
    });

    const deviceId = `WIN-AGENT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const randomHex = crypto.randomBytes(24).toString('hex');
    const accessToken = `pxa_${randomHex}`;
    const refreshToken = `pxr_${crypto.randomBytes(24).toString('hex')}`;
    const maskedKey = maskTokenDisplay(accessToken);
    const nowIso = new Date().toISOString();
    const accessTokenExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    foundCode.consumed = true;
    foundCode.consumedByDeviceId = deviceId;
    foundCode.shopId = shop.id;
    foundCode.shopEmail = shop.email;
    foundCode.stationCode = shop.shopSettings.stationCode;
    // Store credentials exclusively in single-use pendingDelivery for GET /api/agent/pairing-status/:code
    foundCode.pendingDelivery = {
      deviceId,
      shopId: shop.id,
      shopName: shop.shopSettings.shopName,
      shopEmail: shop.email,
      stationCode: shop.shopSettings.stationCode,
      accessToken,
      refreshToken,
      accessTokenExpiresAt,
      maskedKey,
      pollIntervalSeconds: 3,
    };

    const initialBeat: AgentHeartbeatRecord = {
      timestamp: nowIso,
      status: 'online',
      mainPrinterStatus: 'ONLINE',
      colorPrinterStatus: 'ONLINE',
      currentActivity: 'Paired & station ready',
      pendingJobsCount: 0,
    };

    const storedDevice: StoredAgentDevice = {
      deviceId,
      shopId: shop.id,
      shopEmail: shop.email,
      stationCode: shop.shopSettings.stationCode,
      agentName,
      computerName,
      deviceName: computerName,
      osVersion,
      agentVersion,
      defaultPrinter: mainPrinter,
      mainPrinter,
      colorPrinter,
      mainPrinterStatus: 'ONLINE',
      colorPrinterStatus: 'ONLINE',
      discoveredPrinters,
      printerDetails,
      status: 'online',
      stationRunning: true,
      currentActivity: 'Station active â€” polling print queue',
      simulationMode: Boolean(req.body?.simulationMode),
      lastSeenAt: nowIso,
      lastHeartbeatAt: nowIso,
      pairedAt: nowIso,
      pollIntervalSeconds: 3,
      pendingJobsCount: 0,
      completedJobsCount: 0,
      successfulJobsCount: 0,
      failedJobsCount: 0,
      maskedKey,
      heartbeatHistory: [initialBeat],
      accessTokenHash: hashAgentToken(accessToken),
      refreshTokenHash: hashAgentToken(refreshToken),
      accessTokenExpiresAt,
    };

    syncRealAgentPrintersToShop(
      shop,
      deviceId,
      computerName,
      mainPrinter,
      colorPrinter,
      discoveredPrinters,
      printerDetails
    );

    const devicePrinters = shop.printers.filter((p) => p.agentDeviceId === deviceId);
    const updatedMain =
      devicePrinters.find((p) => p.isDefaultBw)?.name ||
      devicePrinters[0]?.name ||
      mainPrinter;
    const updatedColor =
      devicePrinters.find((p) => p.isDefaultColor)?.name ||
      devicePrinters[0]?.name ||
      colorPrinter;
    storedDevice.mainPrinter = updatedMain;
    storedDevice.defaultPrinter = updatedMain;
    storedDevice.colorPrinter = updatedColor;

    const pairingCompleted = await runAtomicRepositoryOperation(() =>
      repository.completeAgentPairing({
        code: foundCode.code,
        now: new Date(nowMs).toISOString(),
        pairingCode: foundCode,
        device: storedDevice,
        updatedShop: shop,
        revokedDeviceIds,
      })
    );
    if (!pairingCompleted) {
      res.status(409).json({
        error: 'This single-use pairing code has already been used. Generate a new code in the Windows Agent.',
      });
      return;
    }

    const shopIndex = db.shops.findIndex((item) => item.id === shop!.id);
    if (shopIndex >= 0) db.shops[shopIndex] = shop;
    const pairingCodeIndex = db.agentPairingCodes.findIndex(
      (item) => item.code === foundCode!.code
    );
    if (pairingCodeIndex >= 0) db.agentPairingCodes[pairingCodeIndex] = foundCode;
    for (const existingDevice of db.agentDevices) {
      if (revokedDeviceIds.includes(existingDevice.deviceId)) {
        existingDevice.revoked = true;
        existingDevice.status = 'offline';
      }
    }
    db.agentDevices.unshift(storedDevice);
    markRepositoryStateCommitted();

    const safeDevices = getShopAgentDevices(shop);

    res.status(201).json({
      ok: true,
      deviceId,
      shopId: shop.id,
      shopName: shop.shopSettings.shopName,
      stationCode: shop.shopSettings.stationCode,
      agentName,
      computerName,
      agentVersion,
      mainPrinter: updatedMain,
      colorPrinter: updatedColor,
      maskedKey,
      accessTokenExpiresAt,
      pollIntervalSeconds: 3,
      device: safeDevices.find((d) => d.deviceId === deviceId) || safeDevices[0],
      agentDevices: safeDevices,
    });
  }));

  // ---------------------------------------------------------------------------
  // 7B-2. GET /api/agent/pairing-status/:code â€” Desktop App polls for completion of 6-digit pairing
  // ---------------------------------------------------------------------------
  app.get('/api/agent/pairing-status/:code', asyncRoute(async (req, res) => {
    const rawCode = String(req.params.code || '').trim().toUpperCase().replace(/[\s-]+/g, '');
    const foundCode = db.agentPairingCodes.find(
      (c) => c.code.toUpperCase() === rawCode || c.code.replace(/[\s-]+/g, '') === rawCode
    );

    if (!foundCode) {
      res.status(404).json({ ok: false, status: 'not_found', error: 'Pairing code not found.' });
      return;
    }

    const isExpired = Date.now() > new Date(foundCode.expiresAt).getTime();
    if (!foundCode.consumed && isExpired) {
      res.status(410).json({ ok: false, status: 'expired', error: 'Pairing code has expired.' });
      return;
    }

    if (!foundCode.consumed) {
      res.json({
        ok: true,
        status: 'pending',
        code: foundCode.code,
        expiresAt: foundCode.expiresAt,
      });
      return;
    }

    if (foundCode.pendingDelivery) {
      const delivery = await runAtomicRepositoryOperation(() =>
        repository.consumePairingCredentialDelivery(foundCode.code)
      );
      if (!delivery) {
        res.json({
          ok: true,
          status: 'already_delivered',
          deviceId: foundCode.consumedByDeviceId,
        });
        return;
      }
      // Clear pendingDelivery after one-time delivery so credentials cannot be fetched again
      delete foundCode.pendingDelivery;
      res.json({
        ok: true,
        status: 'paired',
        ...delivery,
      });
      return;
    }

    res.json({
      ok: true,
      status: 'already_delivered',
      deviceId: foundCode.consumedByDeviceId,
    });
  }));

  // ---------------------------------------------------------------------------
  // 7C. POST /api/agent/rotate-key & POST /api/agent/token/rotate â€” Rotate Agent Credentials
  // ---------------------------------------------------------------------------
  const handleRotateAgentKey = async (req: express.Request, res: express.Response) => {
    const hasAuthHeader = hasAuthorizationHeader(req);
    const auth = hasAuthHeader ? authenticateAgentRequest(req) : null;
    if (hasAuthHeader && !auth) {
      res.status(401).json({ ok: false, error: 'Unauthorized or revoked Windows Print Agent token.' });
      return;
    }

    const deviceIdParam = String(req.body?.deviceId || '').trim();
    const rawRefreshToken = String(req.body?.refreshToken || '').trim();
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();

    let device: StoredAgentDevice | undefined;

    if (auth) {
      // Method A: Authenticated by a valid, non-revoked, non-expired Bearer access token.
      // If deviceId or email is also supplied in the body, it must match the authenticated device.
      if (deviceIdParam && auth.device.deviceId !== deviceIdParam) {
        res.status(401).json({
          ok: false,
          error: 'Unauthorized: Bearer token does not match the requested deviceId.',
        });
        return;
      }
      if (cleanEmail && auth.device.shopEmail.toLowerCase() !== cleanEmail) {
        res.status(401).json({
          ok: false,
          error: 'Unauthorized: Bearer token does not match the requested shop email.',
        });
        return;
      }
      device = auth.device;
    } else {
      // Method B: Proof of possession via deviceId AND matching refreshToken verified in constant time.
      if (!deviceIdParam || !rawRefreshToken) {
        res.status(401).json({
          ok: false,
          error: 'Unauthorized: valid Bearer access token or deviceId with refreshToken is required.',
        });
        return;
      }
      const refreshHash = hashAgentToken(rawRefreshToken);
      const matched = db.agentDevices.find((d) => {
        if (d.revoked || d.deviceId !== deviceIdParam) return false;
        if (cleanEmail && d.shopEmail.toLowerCase() !== cleanEmail) return false;
        return constantTimeTokenHashEqual(d.refreshTokenHash, refreshHash);
      });
      if (!matched) {
        res.status(401).json({
          ok: false,
          error: 'Unauthorized: invalid deviceId or refresh token.',
        });
        return;
      }
      const owningShop = db.shops.find(
        (s) => s.id === matched.shopId || s.email.toLowerCase() === matched.shopEmail.toLowerCase()
      );
      if (!owningShop) {
        res.status(401).json({
          ok: false,
          error: 'Unauthorized: device shop account not found.',
        });
        return;
      }
      device = matched;
    }

    const newAccessToken = `pxa_${crypto.randomBytes(24).toString('hex')}`;
    const newRefreshToken = `pxr_${crypto.randomBytes(24).toString('hex')}`;
    const newMaskedKey = maskTokenDisplay(newAccessToken);
    const nowIso = new Date().toISOString();
    const accessTokenExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const expectedAccessTokenHash = device.accessTokenHash;
    const expectedRefreshTokenHash = device.refreshTokenHash;

    // Record previous token hash before rotation so rotated credentials can never be reused or recovered
    const prevHashes = Array.isArray(device.previousAccessTokenHashes)
      ? [...device.previousAccessTokenHashes]
      : [];
    if (device.accessTokenHash && !prevHashes.includes(device.accessTokenHash)) {
      prevHashes.push(device.accessTokenHash);
    }
    const nextAccessTokenHash = hashAgentToken(newAccessToken);
    const nextRefreshTokenHash = hashAgentToken(newRefreshToken);
    const rotated = await runAtomicRepositoryOperation(() =>
      repository.rotateAgentCredentials({
        deviceId: device!.deviceId,
        expectedAccessTokenHash,
        expectedRefreshTokenHash,
        accessTokenHash: nextAccessTokenHash,
        refreshTokenHash: nextRefreshTokenHash,
        accessTokenExpiresAt,
        maskedKey: newMaskedKey,
        previousAccessTokenHashes: prevHashes.slice(-20),
        rotatedAt: nowIso,
      })
    );
    if (!rotated) {
      res.status(401).json({
        ok: false,
        error: 'Unauthorized: invalid deviceId or refresh token.',
      });
      return;
    }

    device.previousAccessTokenHashes = prevHashes.slice(-20);
    device.accessTokenHash = nextAccessTokenHash;
    device.refreshTokenHash = nextRefreshTokenHash;
    device.accessTokenExpiresAt = accessTokenExpiresAt;
    device.maskedKey = newMaskedKey;
    device.lastSeenAt = nowIso;
    markRepositoryStateCommitted();

    const shop = db.shops.find(
      (s) => s.id === device!.shopId || s.email.toLowerCase() === device!.shopEmail.toLowerCase()
    );
    const safeDevices = shop ? getShopAgentDevices(shop) : [];

    res.json({
      ok: true,
      deviceId: device.deviceId,
      maskedKey: newMaskedKey,
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
      accessTokenExpiresAt,
      device: safeDevices.find((d) => d.deviceId === device!.deviceId),
      agentDevices: safeDevices,
    });
  };

  app.post('/api/agent/rotate-key', asyncRoute(handleRotateAgentKey));
  app.post('/api/agent/token/rotate', asyncRoute(handleRotateAgentKey));

  // ---------------------------------------------------------------------------
  // 7D. POST /api/agent/heartbeat â€” Live Agent Health, Main/Colour Printers & Activity
  // ---------------------------------------------------------------------------
  app.post('/api/agent/heartbeat', asyncRoute(async (req, res) => {
    const auth = authenticateAgentRequest(req);
    if (!auth) {
      const authHeader = String(req.headers.authorization || '').trim();
      const rawToken = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';
      const tokenHash = rawToken ? hashAgentToken(rawToken) : '';
      const matchedRevoked = tokenHash
        ? db.agentDevices.some(
            (d) =>
              d.revoked &&
              (d.accessTokenHash === tokenHash ||
                (Array.isArray(d.previousAccessTokenHashes) &&
                  d.previousAccessTokenHashes.includes(tokenHash)))
          )
        : false;
      res.status(401).json({
        ok: false,
        revoked: matchedRevoked,
        error: 'Unauthorized or revoked Windows Print Agent token.',
      });
      return;
    }

    const { device, shop } = auth;
    const nowIso = new Date().toISOString();
    device.lastSeenAt = nowIso;
    device.lastHeartbeatAt = nowIso;

    if (req.body?.computerName || req.body?.deviceName) {
      const comp = String(req.body.computerName || req.body.deviceName).trim().slice(0, 120);
      device.computerName = comp;
      device.deviceName = comp;
      device.agentName = String(req.body.agentName || `Desktop app Â· ${comp}`).trim().slice(0, 140);
    }
    if (req.body?.agentVersion) {
      device.agentVersion = String(req.body.agentVersion).trim().slice(0, 40);
    }
    if (req.body?.osVersion) {
      device.osVersion = String(req.body.osVersion).trim().slice(0, 120);
    }
    if (req.body?.mainPrinter || req.body?.defaultPrinter) {
      const mp = String(req.body.mainPrinter || req.body.defaultPrinter).trim().slice(0, 160);
      device.mainPrinter = mp;
      device.defaultPrinter = mp;
    }
    if (req.body?.colorPrinter) {
      device.colorPrinter = String(req.body.colorPrinter).trim().slice(0, 160);
    }
    if (req.body?.mainPrinterStatus === 'ONLINE' || req.body?.mainPrinterStatus === 'OFFLINE') {
      device.mainPrinterStatus = req.body.mainPrinterStatus;
    }
    if (req.body?.colorPrinterStatus === 'ONLINE' || req.body?.colorPrinterStatus === 'OFFLINE') {
      device.colorPrinterStatus = req.body.colorPrinterStatus;
    }
    if (typeof req.body?.stationRunning === 'boolean') {
      device.stationRunning = req.body.stationRunning;
    }
    if (req.body?.currentActivity !== undefined) {
      device.currentActivity = String(req.body.currentActivity || '').trim().slice(0, 200);
    }
    if (typeof req.body?.simulationMode === 'boolean') {
      device.simulationMode = req.body.simulationMode;
    }
    if (Array.isArray(req.body?.discoveredPrinters)) {
      device.discoveredPrinters = req.body.discoveredPrinters
        .map((p: unknown) => String(p).trim())
        .filter(Boolean);
    }
    if (Array.isArray(req.body?.printerDetails)) {
      device.printerDetails = req.body.printerDetails;
    }
    if (typeof req.body?.pendingJobsCount === 'number') {
      device.pendingJobsCount = Math.max(0, req.body.pendingJobsCount);
    }
    if (typeof req.body?.completedJobsCount === 'number') {
      device.completedJobsCount = Math.max(0, req.body.completedJobsCount);
      device.successfulJobsCount = device.completedJobsCount;
    }
    if (typeof req.body?.failedJobsCount === 'number') {
      device.failedJobsCount = Math.max(0, req.body.failedJobsCount);
    }
    if (
      req.body?.status === 'degraded' ||
      req.body?.status === 'needs_attention' ||
      req.body?.status === 'online'
    ) {
      device.status = req.body.status;
    } else if (device.mainPrinterStatus === 'OFFLINE') {
      device.status = 'degraded';
    } else {
      device.status = 'online';
    }
    if (req.body?.lastError !== undefined) {
      device.lastError = req.body.lastError ? String(req.body.lastError).slice(0, 300) : null;
    }

    const beatRecord: AgentHeartbeatRecord = {
      timestamp: nowIso,
      status: device.status,
      mainPrinterStatus: device.mainPrinterStatus || 'ONLINE',
      colorPrinterStatus: device.colorPrinterStatus || 'ONLINE',
      currentActivity: device.currentActivity,
      pendingJobsCount: device.pendingJobsCount,
    };
    const prevHistory = Array.isArray(device.heartbeatHistory) ? device.heartbeatHistory : [];
    device.heartbeatHistory = [beatRecord, ...prevHistory].slice(0, 50);

    // Filter virtual printers from device.printerDetails and device.discoveredPrinters
    if (Array.isArray(device.printerDetails)) {
      device.printerDetails = device.printerDetails
        .filter((d) => d && d.name && !isVirtualPrinterByMetadata(d.name, d.driverName, d.portName, d.model))
        .map((d) => ({
          ...d,
          name: String(d.name).trim(),
          model: d.driverName || d.model || String(d.name).trim(),
          driverName: d.driverName || d.model || String(d.name).trim(),
          portName: d.portName || 'USB001',
          connectionType: classifyConnectionTypeFromDetail(d, d.name),
        }));
    }
    if (Array.isArray(device.discoveredPrinters)) {
      device.discoveredPrinters = Array.from(
        new Set(
          device.discoveredPrinters.filter((name) => {
            const det = (device.printerDetails || []).find(
              (pd) => pd.name.toLowerCase() === name.toLowerCase()
            );
            return !isVirtualPrinterByMetadata(name, det?.driverName, det?.portName, det?.model);
          })
        )
      );
    }

    // Keep shop printers list synchronized with agent physical printers and their online/offline status
    syncRealAgentPrintersToShop(
      shop,
      device.deviceId,
      device.computerName || device.deviceName || 'COUNTER-PC',
      device.mainPrinter || device.defaultPrinter || '',
      device.colorPrinter || device.mainPrinter || '',
      device.discoveredPrinters || [],
      device.printerDetails || []
    );

    const deviceScopedPrinters = shop.printers.filter((p) => p.agentDeviceId === device.deviceId);
    const resolvedMain =
      deviceScopedPrinters.find((p) => p.isDefaultBw)?.name ||
      (device.mainPrinter &&
      deviceScopedPrinters.some((p) => p.name.toLowerCase() === device.mainPrinter!.toLowerCase())
        ? device.mainPrinter
        : deviceScopedPrinters.find((p) => p.status === 'connected')?.name ||
          deviceScopedPrinters[0]?.name ||
          device.mainPrinter);
    const resolvedColor =
      deviceScopedPrinters.find((p) => p.isDefaultColor)?.name ||
      (device.colorPrinter &&
      deviceScopedPrinters.some((p) => p.name.toLowerCase() === device.colorPrinter!.toLowerCase())
        ? device.colorPrinter
        : deviceScopedPrinters.find((p) => p.supportsColor && p.status === 'connected')?.name ||
          resolvedMain ||
          device.colorPrinter);
    if (resolvedMain) {
      device.mainPrinter = resolvedMain;
      device.defaultPrinter = resolvedMain;
    }
    if (resolvedColor) {
      device.colorPrinter = resolvedColor;
    }

    await persistDatabase();
    res.json({
      ok: true,
      serverTime: getServerNow().toISOString(),
      shopName: shop.shopSettings.shopName,
      pollIntervalSeconds: device.pollIntervalSeconds || 3,
      stationRunning: device.stationRunning !== false,
      defaultPrinter: device.defaultPrinter || device.mainPrinter,
      mainPrinter: device.mainPrinter,
      colorPrinter: device.colorPrinter,
      mainPrinterStatus: device.mainPrinterStatus || 'ONLINE',
      colorPrinterStatus: device.colorPrinterStatus || 'ONLINE',
    });
  }));

  // ---------------------------------------------------------------------------
  // 7D-2. GET /api/agent/printers & POST /api/agent/printers â€” Agent Printer Discovery & Selection
  // ---------------------------------------------------------------------------
  app.get('/api/agent/printers', (req, res) => {
    const auth = authenticateAgentRequest(req);
    if (hasAuthorizationHeader(req) && !auth) {
      res.status(401).json({ error: 'Unauthorized or revoked Windows Print Agent token.' });
      return;
    }
    const cleanEmail = String(req.query.email || '').trim().toLowerCase();
    const deviceIdParam = String(req.query.deviceId || '').trim();
    if (!auth && !cleanEmail) {
      res.status(400).json({ error: 'Shop email or valid agent authorization is required.' });
      return;
    }
    const shop =
      auth?.shop ||
      db.shops.find((s) => s.email.toLowerCase() === cleanEmail);

    if (!shop) {
      res.status(404).json({ error: 'Shop account not found.' });
      return;
    }

    const devices = getShopAgentDevices(shop);
    const activeDevice = auth?.device
      ? devices.find((d) => d.deviceId === auth.device.deviceId) || devices[0]
      : deviceIdParam
      ? devices.find((d) => d.deviceId === deviceIdParam)
      : devices[0];

    res.json({
      ok: true,
      deviceId: activeDevice?.deviceId || null,
      defaultPrinter: activeDevice?.defaultPrinter || activeDevice?.mainPrinter || null,
      mainPrinter: activeDevice?.mainPrinter || activeDevice?.defaultPrinter || null,
      colorPrinter: activeDevice?.colorPrinter || activeDevice?.defaultPrinter || null,
      mainPrinterStatus: activeDevice?.mainPrinterStatus || 'ONLINE',
      colorPrinterStatus: activeDevice?.colorPrinterStatus || 'ONLINE',
      stationRunning: activeDevice?.stationRunning !== false,
      discoveredPrinters: activeDevice?.discoveredPrinters || [],
      printerDetails: activeDevice?.printerDetails || [],
      shopPrinters: shop.printers,
      agentDevices: devices,
    });
  });

  const handleUpdateAgentPrintersOrStation = async (
    req: express.Request,
    res: express.Response
  ) => {
    const auth = authenticateAgentRequest(req);
    if (hasAuthorizationHeader(req) && !auth) {
      res.status(401).json({ error: 'Unauthorized or revoked Windows Print Agent token.' });
      return;
    }
    const deviceIdParam = String(req.body?.deviceId || '').trim();
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();

    if (!auth && !deviceIdParam && !cleanEmail) {
      res.status(400).json({ error: 'Agent authorization or shop email and deviceId are required.' });
      return;
    }

    let device: StoredAgentDevice | undefined = auth?.device;
    if (auth && deviceIdParam && auth.device.deviceId !== deviceIdParam) {
      res.status(403).json({ error: 'Bearer token does not match the specified deviceId.' });
      return;
    }
    if (!device && deviceIdParam) {
      device = db.agentDevices.find(
        (d) =>
          !d.revoked &&
          d.deviceId === deviceIdParam &&
          (!cleanEmail || d.shopEmail.toLowerCase() === cleanEmail)
      );
    }
    if (!device && !deviceIdParam && cleanEmail) {
      device = db.agentDevices.find(
        (d) => !d.revoked && d.shopEmail.toLowerCase() === cleanEmail
      );
    }

    if (!device) {
      res.status(404).json({ error: 'No paired Windows Print Agent found.' });
      return;
    }

    if (req.body?.mainPrinter) {
      const mp = String(req.body.mainPrinter).trim().slice(0, 160);
      device.mainPrinter = mp;
      if (!req.body?.defaultPrinter) {
        device.defaultPrinter = mp;
      }
    }
    if (req.body?.defaultPrinter) {
      device.defaultPrinter = String(req.body.defaultPrinter).trim().slice(0, 160);
    }
    if (req.body?.colorPrinter) {
      device.colorPrinter = String(req.body.colorPrinter).trim().slice(0, 160);
    }
    if (req.body?.mainPrinterStatus === 'ONLINE' || req.body?.mainPrinterStatus === 'OFFLINE') {
      device.mainPrinterStatus = req.body.mainPrinterStatus;
    }
    if (req.body?.colorPrinterStatus === 'ONLINE' || req.body?.colorPrinterStatus === 'OFFLINE') {
      device.colorPrinterStatus = req.body.colorPrinterStatus;
    }
    if (typeof req.body?.stationRunning === 'boolean') {
      device.stationRunning = req.body.stationRunning;
      device.currentActivity = req.body.stationRunning
        ? 'Station active â€” polling print queue'
        : 'Station paused from website';
    }
    if (Array.isArray(req.body?.printerDetails)) {
      device.printerDetails = (req.body.printerDetails as AgentDiscoveredPrinterDetail[])
        .filter((d) => d && d.name && !isVirtualPrinterByMetadata(d.name, d.driverName, d.portName, d.model))
        .map((d) => ({
          ...d,
          name: String(d.name).trim(),
          model: d.driverName || d.model || String(d.name).trim(),
          driverName: d.driverName || d.model || String(d.name).trim(),
          portName: d.portName || 'USB001',
          connectionType: classifyConnectionTypeFromDetail(d, d.name),
        }));
    }
    if (Array.isArray(req.body?.discoveredPrinters)) {
      device.discoveredPrinters = Array.from(
        new Set(
          req.body.discoveredPrinters
            .map((p: unknown) => String(p).trim())
            .filter((name: string) => {
              if (!name) return false;
              const det = (device!.printerDetails || []).find(
                (pd) => pd.name.toLowerCase() === name.toLowerCase()
              );
              return !isVirtualPrinterByMetadata(name, det?.driverName, det?.portName, det?.model);
            })
        )
      );
    }
    device.lastSeenAt = new Date().toISOString();
    if (auth) {
      device.lastHeartbeatAt = device.lastSeenAt;
    }

    const shop = db.shops.find(
      (s) => s.id === device!.shopId || s.email.toLowerCase() === device!.shopEmail.toLowerCase()
    );

    if (shop) {
      if (Array.isArray(req.body?.discoveredPrinters) || Array.isArray(req.body?.printerDetails)) {
        syncRealAgentPrintersToShop(
          shop,
          device.deviceId,
          device.computerName || device.deviceName || 'COUNTER-PC',
          device.mainPrinter || device.defaultPrinter || '',
          device.colorPrinter || device.mainPrinter || '',
          device.discoveredPrinters || [],
          device.printerDetails || []
        );
      }
      if (req.body?.mainPrinter || req.body?.colorPrinter) {
        const updateBw = Boolean(req.body?.mainPrinter);
        const updateColor = Boolean(req.body?.colorPrinter);
        const deviceHasBw =
          updateBw &&
          shop.printers.some(
            (p) =>
              p.agentDeviceId === device!.deviceId &&
              p.name.toLowerCase() === device!.mainPrinter!.toLowerCase()
          );
        const deviceHasColor =
          updateColor &&
          shop.printers.some(
            (p) =>
              p.agentDeviceId === device!.deviceId &&
              p.name.toLowerCase() === device!.colorPrinter!.toLowerCase()
          );
        shop.printers = shop.printers.map((p) => {
          const isThisDevice =
            p.agentDeviceId === device!.deviceId ||
            (!p.agentDeviceId && !deviceHasBw && !deviceHasColor);
          if (!isThisDevice) {
            return p;
          }
          return {
            ...p,
            isDefaultBw: updateBw
              ? Boolean(device!.mainPrinter) &&
                p.name.toLowerCase() === device!.mainPrinter!.toLowerCase()
              : p.isDefaultBw,
            isDefaultColor: updateColor
              ? Boolean(device!.colorPrinter) &&
                p.name.toLowerCase() === device!.colorPrinter!.toLowerCase()
              : p.isDefaultColor,
          };
        });
      }
    }

    await persistDatabase();

    res.json({
      ok: true,
      deviceId: device.deviceId,
      defaultPrinter: device.defaultPrinter,
      mainPrinter: device.mainPrinter,
      colorPrinter: device.colorPrinter,
      mainPrinterStatus: device.mainPrinterStatus || 'ONLINE',
      colorPrinterStatus: device.colorPrinterStatus || 'ONLINE',
      stationRunning: device.stationRunning !== false,
      discoveredPrinters: device.discoveredPrinters,
      printerDetails: device.printerDetails || [],
      shopPrinters: shop ? shop.printers : [],
      agentDevices: shop ? getShopAgentDevices(shop) : [],
    });
  };

  app.post('/api/agent/printers', asyncRoute(handleUpdateAgentPrintersOrStation));
  app.post('/api/agent/station-state', asyncRoute(handleUpdateAgentPrintersOrStation));

  // ---------------------------------------------------------------------------
  // 7D-3. POST /api/agent/refresh-printers â€” Force re-sync of physical printers for shop
  // ---------------------------------------------------------------------------
  app.post('/api/agent/refresh-printers', asyncRoute(async (req, res) => {
    const auth = authenticateAgentRequest(req);
    if (hasAuthorizationHeader(req) && !auth) {
      res.status(401).json({ error: 'Unauthorized or revoked Windows Print Agent token.' });
      return;
    }
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const deviceIdParam = String(req.body?.deviceId || '').trim();
    if (!auth && !cleanEmail) {
      res.status(400).json({ error: 'Shop email or valid agent authorization is required.' });
      return;
    }
    const shop =
      auth?.shop ||
      db.shops.find((s) => s.email.toLowerCase() === cleanEmail);

    if (!shop) {
      res.status(404).json({ error: 'Shop account not found.' });
      return;
    }

    const activeDevices = db.agentDevices.filter(
      (d) =>
        !d.revoked &&
        (d.shopId === shop.id || d.shopEmail.toLowerCase() === shop.email.toLowerCase())
    );

    const targetDevices = auth?.device
      ? [auth.device]
      : deviceIdParam
      ? activeDevices.filter((d) => d.deviceId === deviceIdParam)
      : activeDevices;

    if (targetDevices.length > 0) {
      const primaryDevice = targetDevices[0];
      if (Array.isArray(req.body?.printerDetails) && req.body.printerDetails.length > 0) {
        primaryDevice.printerDetails = (req.body.printerDetails as AgentDiscoveredPrinterDetail[])
          .filter(
            (d) =>
              d &&
              d.name &&
              !isVirtualPrinterByMetadata(d.name, d.driverName, d.portName, d.model)
          )
          .map((d) => ({
            ...d,
            name: String(d.name).trim(),
            model: d.driverName || d.model || String(d.name).trim(),
            driverName: d.driverName || d.model || String(d.name).trim(),
            portName: d.portName || 'USB001',
            connectionType: classifyConnectionTypeFromDetail(d, d.name),
          }));
      }
      if (Array.isArray(req.body?.discoveredPrinters) && req.body.discoveredPrinters.length > 0) {
        primaryDevice.discoveredPrinters = Array.from(
          new Set(
            req.body.discoveredPrinters
              .map((p: unknown) => String(p).trim())
              .filter((name: string) => {
                if (!name) return false;
                const det = (primaryDevice.printerDetails || []).find(
                  (pd) => pd.name.toLowerCase() === name.toLowerCase()
                );
                return !isVirtualPrinterByMetadata(name, det?.driverName, det?.portName, det?.model);
              })
          )
        );
      }

      for (const dev of targetDevices) {
        syncRealAgentPrintersToShop(
          shop,
          dev.deviceId,
          dev.computerName || dev.deviceName || 'COUNTER-PC',
          dev.mainPrinter || dev.defaultPrinter || '',
          dev.colorPrinter || dev.mainPrinter || '',
          dev.discoveredPrinters || [],
          dev.printerDetails || []
        );
      }
    } else {
      // Even without an agent device, strip any virtual or duplicate printers
      const seen = new Set<string>();
      shop.printers = shop.printers.filter((p) => {
        if (!p || !p.name || isVirtualNonHardwarePrinter(p)) return false;
        const lower = p.name.trim().toLowerCase();
        if (seen.has(lower)) return false;
        seen.add(lower);
        return true;
      });
    }

    await persistDatabase();

    res.json({
      ok: true,
      shopPrinters: shop.printers,
      agentDevices: getShopAgentDevices(shop),
      mainPrinter:
        shop.printers.find((p) => p.isDefaultBw)?.name ||
        targetDevices[0]?.mainPrinter ||
        '',
      colorPrinter:
        shop.printers.find((p) => p.isDefaultColor)?.name ||
        targetDevices[0]?.colorPrinter ||
        '',
    });
  }));

  // ---------------------------------------------------------------------------
  // 7E. GET /api/agent/jobs/next & GET /api/agent/jobs/poll â€” Poll eligible paid/released jobs
  // ---------------------------------------------------------------------------
  const getEligibleAgentJobsForShop = (device: StoredAgentDevice, shop: StoredShopAccount) => {
    if (device.stationRunning === false) {
      return [];
    }
    const thisDevicePrinters = new Set(
      (device.discoveredPrinters || []).map((p) => p.trim().toLowerCase())
    );
    const otherActiveDevices = db.agentDevices.filter(
      (d) =>
        !d.revoked &&
        d.deviceId !== device.deviceId &&
        d.status !== 'offline' &&
        (d.shopId === shop.id || d.shopEmail.toLowerCase() === shop.email.toLowerCase())
    );
    return db.jobs
      .filter((j) => {
        const belongsToShop =
          !j.stationId ||
          j.stationId === shop.shopSettings.stationCode ||
          j.stationId === shop.shopSettings.shopSlug;
        if (!belongsToShop) return false;
        if (
          j.claimedByDeviceId &&
          j.claimedByDeviceId !== device.deviceId &&
          j.agentState !== 'READY'
        ) {
          return false;
        }
        // Multi-computer routing: if job targets a specific printer owned by another online computer, let that computer claim it
        const reqPrinter = String(j.assignedPrinterName || '').trim().toLowerCase();
        if (
          reqPrinter &&
          reqPrinter !== 'connected shop printer' &&
          thisDevicePrinters.size > 0 &&
          !thisDevicePrinters.has(reqPrinter) &&
          otherActiveDevices.some((other) =>
            (other.discoveredPrinters || []).some((op) => op.trim().toLowerCase() === reqPrinter)
          )
        ) {
          return false;
        }
        return isJobEligibleForWindowsAgent(j);
      })
      .map((j) => {
        const isColor = j.options?.colorMode === 'color';
        const targetPrinter =
          j.assignedPrinterName && j.assignedPrinterName !== 'Connected Shop Printer'
            ? j.assignedPrinterName
            : isColor
            ? device.colorPrinter || device.mainPrinter || device.defaultPrinter
            : device.mainPrinter || device.defaultPrinter;
        return {
          jobId: j.id,
          queueToken: j.queueToken || j.pickupCode || j.id,
          stationId: j.stationId || shop.shopSettings.stationCode,
          fileName: j.fileName,
          fileType: 'pdf',
          pageCount: j.pageCount,
          isTestPrint: Boolean(j.isTestPrint),
          options: {
            paperSize: j.options?.paperSize || 'a4',
            colorMode: j.options?.colorMode || 'bw',
            sides: j.options?.sides || 'simplex',
            pageRange: j.options?.pageRange || 'All',
            copies: Math.max(1, Number(j.options?.copies) || 1),
            orientation: j.options?.orientation || 'portrait',
          },
          payment: {
            status: j.payment?.status,
            method: j.payment?.method,
            verifiedByServer: Boolean(j.payment?.verifiedByServer || j.releasedByAdmin),
            releasedByAdmin: Boolean(j.releasedByAdmin),
          },
          assignedPrinterName: targetPrinter,
          includeCoverSlip: Boolean(j.includeCoverSlip),
          coverSlip: j.includeCoverSlip
            ? {
                orderId: j.pickupCode || j.id,
                date: new Date(j.createdAt).toLocaleDateString(),
                time: new Date(j.createdAt).toLocaleTimeString(),
                fileName: j.fileName,
                price: j.pricing?.total || 0,
              }
            : null,
          createdAt: j.createdAt,
          agentState: j.agentState || 'READY',
        };
      });
  };

  app.get('/api/agent/jobs/next', asyncRoute(async (req, res) => {
    const auth = authenticateAgentRequest(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized Windows Print Agent token.' });
      return;
    }

    const { device, shop } = auth;
    const nowIso = new Date().toISOString();
    device.lastSeenAt = nowIso;
    device.lastHeartbeatAt = nowIso;
    if (device.status === 'offline') device.status = 'online';

    const eligibleJobs = getEligibleAgentJobsForShop(device, shop);
    device.pendingJobsCount = eligibleJobs.length;
    await persistDatabase();

    res.json({
      ok: true,
      deviceId: device.deviceId,
      stationRunning: device.stationRunning !== false,
      defaultPrinter: device.defaultPrinter || device.mainPrinter,
      mainPrinter: device.mainPrinter || device.defaultPrinter,
      colorPrinter: device.colorPrinter || device.defaultPrinter,
      pollIntervalSeconds: device.pollIntervalSeconds || 3,
      job: eligibleJobs[0] || null,
      jobsCount: eligibleJobs.length,
    });
  }));

  app.get('/api/agent/jobs/poll', asyncRoute(async (req, res) => {
    const auth = authenticateAgentRequest(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized Windows Print Agent token.' });
      return;
    }

    const { device, shop } = auth;
    const nowIso = new Date().toISOString();
    device.lastSeenAt = nowIso;
    device.lastHeartbeatAt = nowIso;
    if (device.status === 'offline') device.status = 'online';

    const eligibleJobs = getEligibleAgentJobsForShop(device, shop);
    device.pendingJobsCount = eligibleJobs.length;
    await persistDatabase();

    res.json({
      ok: true,
      deviceId: device.deviceId,
      stationRunning: device.stationRunning !== false,
      defaultPrinter: device.defaultPrinter || device.mainPrinter,
      mainPrinter: device.mainPrinter || device.defaultPrinter,
      colorPrinter: device.colorPrinter || device.defaultPrinter,
      pollIntervalSeconds: device.pollIntervalSeconds || 3,
      jobs: eligibleJobs,
    });
  }));

  // ---------------------------------------------------------------------------
  // 7F. POST /api/agent/jobs/:id/claim â€” Atomically claim a print job & issue short-lived signed URL
  // ---------------------------------------------------------------------------
  app.post('/api/agent/jobs/:id/claim', asyncRoute(async (req, res) => {
    const auth = authenticateAgentRequest(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized Windows Print Agent token.' });
      return;
    }

    const { device, shop } = auth;
    const { id } = req.params;
    const job = db.jobs.find((item) => item.id === id);
    if (!job) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }

    const belongsToShop =
      !job.stationId ||
      job.stationId === shop.shopSettings.stationCode ||
      job.stationId === shop.shopSettings.shopSlug;
    if (!belongsToShop) {
      res.status(403).json({ error: 'Forbidden: print job belongs to another shop.' });
      return;
    }
    const nowIso = getServerNow().toISOString();
    const expiresEpochSec = Math.floor(Date.now() / 1000) + 120; // Short-lived 120-second signed URL
    const signedDownloadPath = generateSignedDownloadUrl(job.id, device.deviceId, expiresEpochSec);
    const pdfBuffer = buildPrintablePdfBuffer(job);
    const sha256 = crypto.createHash('sha256').update(pdfBuffer).digest('hex');

    const isColor = job.options?.colorMode === 'color';
    const routedPrinter = isColor
      ? device.colorPrinter || device.mainPrinter || device.defaultPrinter
      : device.mainPrinter || device.defaultPrinter;

    const claimResult = await runAtomicRepositoryOperation(() =>
      repository.claimAgentJob({
        jobId: job.id,
        deviceId: device.deviceId,
        claimedAt: nowIso,
        fileSha256: sha256,
      })
    );
    if (!claimResult.claimed) {
      if (claimResult.reason === 'not_found') {
        res.status(404).json({ error: 'Print job not found.' });
        return;
      }
      if (claimResult.reason === 'conflict') {
        const claimedBy = claimResult.claimedByDeviceId || 'another agent';
        res.status(409).json({
          error:
            claimResult.conflictType === 'locked'
              ? `Job ${id} is locked by another agent (${claimedBy}).`
              : `Job ${id} has already been claimed by another agent (${claimedBy}).`,
        });
        return;
      }
      res.status(409).json({
        error: `Job ${id} is not eligible or already processed (current state: ${
          claimResult.agentState || claimResult.status || job.agentState || job.status
        }).`,
      });
      return;
    }

    Object.assign(job, claimResult.job);
    markRepositoryStateCommitted();

    res.json({
      ok: true,
      jobId: job.id,
      claimedByDeviceId: device.deviceId,
      claimedAt: nowIso,
      downloadUrl: signedDownloadPath,
      expiresAtEpochSec: expiresEpochSec,
      sha256,
      fileSizeBytes: pdfBuffer.length,
      job: {
        jobId: job.id,
        queueToken: job.queueToken || job.pickupCode || job.id,
        fileName: job.fileName.toLowerCase().endsWith('.pdf')
          ? job.fileName
          : `${job.fileName}.pdf`,
        pageCount: job.pageCount,
        options: {
          paperSize: job.options?.paperSize || 'a4',
          colorMode: job.options?.colorMode || 'bw',
          sides: job.options?.sides || 'simplex',
          pageRange: job.options?.pageRange || 'All',
          copies: Math.max(1, Number(job.options?.copies) || 1),
          orientation: job.options?.orientation || 'portrait',
        },
        assignedPrinterName: routedPrinter,
      },
    });
  }));

  // ---------------------------------------------------------------------------
  // 7G. GET /api/agent/jobs/:id/download â€” Short-lived HMAC-signed PDF download endpoint
  // ---------------------------------------------------------------------------
  app.get('/api/agent/jobs/:id/download', (req, res) => {
    const { id } = req.params;
    const deviceId = String(req.query.deviceId || '').trim();
    const expiresEpochSec = Number(req.query.expires || 0);
    const sig = String(req.query.sig || '').trim();

    if (!verifySignedDownloadParams(id, deviceId, expiresEpochSec, sig)) {
      res.status(403).json({
        error: 'Signed download URL is invalid or has expired.',
      });
      return;
    }

    const job = db.jobs.find((j) => j.id === id);
    if (!job) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }

    const pdfBuffer = buildPrintablePdfBuffer(job);
    const MAX_ALLOWED_PDF_BYTES = 50 * 1024 * 1024; // 50 MB limit
    if (pdfBuffer.length > MAX_ALLOWED_PDF_BYTES || pdfBuffer.subarray(0, 4).toString('ascii') !== '%PDF') {
      res.status(422).json({ error: 'Document failed PDF header or size validation.' });
      return;
    }

    const sha256 = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
    const safeFileName = (job.fileName || `job-${job.id}.pdf`).replace(/[^a-zA-Z0-9._-]/g, '_');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', String(pdfBuffer.length));
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.setHeader('X-Document-SHA256', sha256);
    res.send(pdfBuffer);
  });

  // ---------------------------------------------------------------------------
  // 7H. POST /api/agent/jobs/:id/status â€” Report granular Windows Print Agent state
  // ---------------------------------------------------------------------------
  app.post('/api/agent/jobs/:id/status', asyncRoute(async (req, res) => {
    const auth = authenticateAgentRequest(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized Windows Print Agent token.' });
      return;
    }

    const { device, shop } = auth;
    const { id } = req.params;
    const idx = db.jobs.findIndex((j) => j.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }

    const rawState = String(req.body?.state || req.body?.status || '')
      .trim()
      .toUpperCase() as AgentJobState;
    const allowedStates: AgentJobState[] = [
      'READY',
      'DOWNLOADING',
      'PRINT_SUBMITTED',
      'PRINTING',
      'COMPLETED',
      'UNCERTAIN',
      'FAILED',
      'NEEDS_ATTENTION',
    ];
    if (!allowedStates.includes(rawState)) {
      res.status(400).json({ error: `Invalid agent job state: ${rawState}` });
      return;
    }

    const message = String(req.body?.message || '').trim().slice(0, 400);
    const printerName = String(
      req.body?.printerName || device.mainPrinter || device.defaultPrinter || ''
    )
      .trim()
      .slice(0, 160);
    const spoolerJobId =
      req.body?.spoolerJobId !== undefined ? Number(req.body.spoolerJobId) : undefined;

    const nowIso = getServerNow().toISOString();
    const job = db.jobs[idx];
    const events: AgentJobEvent[] = Array.isArray(job.agentEvents) ? [...job.agentEvents] : [];
    events.push({
      state: rawState,
      timestamp: nowIso,
      deviceId: device.deviceId,
      message: message || `Agent transitioned job to ${rawState}`,
      printerName,
      spoolerJobId,
    });

    let mappedStatus = job.status;
    if (
      rawState === 'DOWNLOADING' ||
      rawState === 'PRINT_SUBMITTED' ||
      rawState === 'PRINTING'
    ) {
      mappedStatus = 'printing';
      device.currentActivity = `Printing ${job.fileName} on ${printerName}`;
    } else if (rawState === 'COMPLETED') {
      mappedStatus = 'completed';
      device.completedJobsCount = (device.completedJobsCount || 0) + 1;
      device.successfulJobsCount = device.completedJobsCount;
      device.currentActivity = `Completed ${job.fileName} on ${printerName}`;
      device.lastError = null;
      if (shop && Array.isArray(shop.printers)) {
        shop.printers = shop.printers.map((p) =>
          p.name.toLowerCase() === printerName.toLowerCase()
            ? { ...p, jobsPrintedToday: (p.jobsPrintedToday || 0) + 1, status: 'connected' }
            : p
        );
      }
    } else if (
      rawState === 'FAILED' ||
      rawState === 'NEEDS_ATTENTION' ||
      rawState === 'UNCERTAIN'
    ) {
      mappedStatus = 'ready';
      device.failedJobsCount = (device.failedJobsCount || 0) + 1;
      device.lastError = message || `Job ${job.queueToken || job.id} reported ${rawState}`;
      device.currentActivity = `Alert on ${printerName}: ${device.lastError}`;
      if (rawState === 'NEEDS_ATTENTION' || rawState === 'UNCERTAIN') {
        device.status = 'degraded';
      }
    }

    const updatedJob: PrintJob = {
      ...job,
      status: mappedStatus,
      assignedPrinterName: printerName || job.assignedPrinterName,
      agentState: rawState,
      claimedByDeviceId: device.deviceId,
      spoolerJobId: spoolerJobId ?? job.spoolerJobId,
      agentErrorMessage:
        rawState === 'FAILED' || rawState === 'NEEDS_ATTENTION' || rawState === 'UNCERTAIN'
          ? message
          : undefined,
      agentUpdatedAt: nowIso,
      agentEvents: events,
    };

    db.jobs[idx] = updatedJob;
    device.lastSeenAt = nowIso;
    device.lastHeartbeatAt = nowIso;
    evaluateShopPaperTrayStatus(shop, db.jobs);
    await persistDatabase();

    res.json({
      ok: true,
      jobId: updatedJob.id,
      status: updatedJob.status,
      agentState: updatedJob.agentState,
    });
  }));

  // ---------------------------------------------------------------------------
  // 7I. POST /api/agent/test-print â€” Enqueue a server-verified Test Print job
  // ---------------------------------------------------------------------------
  app.post('/api/agent/test-print', asyncRoute(async (req, res) => {
    const auth = authenticateAgentRequest(req);
    if (hasAuthorizationHeader(req) && !auth) {
      res.status(401).json({ error: 'Unauthorized or revoked Windows Print Agent token.' });
      return;
    }
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const deviceIdParam = String(req.body?.deviceId || '').trim();
    if (!auth && !cleanEmail) {
      res.status(400).json({ error: 'Shop email or valid agent authorization is required.' });
      return;
    }
    const shop =
      auth?.shop ||
      db.shops.find((s) => s.email.toLowerCase() === cleanEmail);

    if (!shop) {
      res.status(404).json({ error: 'Shop account not found.' });
      return;
    }

    const shopDevices = db.agentDevices.filter(
      (d) =>
        !d.revoked &&
        (d.shopId === shop.id || d.shopEmail.toLowerCase() === shop.email.toLowerCase())
    );
    const requestedPrinter = String(req.body?.printerName || '').trim();
    const activeDevice =
      auth?.device ||
      (deviceIdParam ? shopDevices.find((d) => d.deviceId === deviceIdParam) : undefined) ||
      (requestedPrinter
        ? shopDevices.find((d) =>
            (d.discoveredPrinters || []).some(
              (p) => p.toLowerCase() === requestedPrinter.toLowerCase()
            )
          )
        : undefined) ||
      shopDevices[0];

    const colorMode = req.body?.colorMode === 'color' ? 'color' : 'bw';
    const targetPrinter =
      requestedPrinter ||
      (colorMode === 'color'
        ? activeDevice?.colorPrinter || activeDevice?.mainPrinter
        : activeDevice?.mainPrinter || activeDevice?.defaultPrinter) ||
      shop.printers.find((p) => (colorMode === 'color' ? p.isDefaultColor : p.isDefaultBw))?.name ||
      shop.printers[0]?.name ||
      '';

    if (!targetPrinter || isVirtualPrinterByMetadata(targetPrinter)) {
      res.status(400).json({
        error:
          'No physical printer is selected. Please connect a USB, Wi-Fi, or LAN printer to Windows, click Refresh Printers, and select a physical printer.',
      });
      return;
    }

    const matchedShopPrinter = shop.printers.find(
      (p) =>
        p.name.toLowerCase() === targetPrinter.toLowerCase() &&
        (!activeDevice || !p.agentDeviceId || p.agentDeviceId === activeDevice.deviceId)
    );
    const matchedAgentDetail = (activeDevice?.printerDetails || []).find(
      (pd) => pd.name.toLowerCase() === targetPrinter.toLowerCase()
    );
    if (
      matchedShopPrinter?.status === 'offline' ||
      matchedAgentDetail?.status === 'OFFLINE'
    ) {
      res.status(409).json({
        error: `Printer "${targetPrinter}" is currently OFFLINE in Windows. Check power and USB/network cable, then click Refresh Printers.`,
      });
      return;
    }

    const nowIso = getServerNow().toISOString();
    const jobId = `JOB-TEST-${Date.now()}`;
    const queueToken = `TEST-${Math.floor(100 + Math.random() * 900)}`;

    const testJob: PrintJob = {
      id: jobId,
      pickupCode: queueToken,
      queueToken,
      stationId: shop.shopSettings.stationCode,
      fileName: 'PrintXpress_Agent_Test_Page.pdf',
      fileSize: 18432,
      fileType: 'pdf',
      pageCount: 1,
      isTestPrint: true,
      samplePages: [],
      contentPreview: [
        'PRINTXPRESS WINDOWS DESKTOP AGENT â€” HARDWARE & SPOOLER TEST PAGE',
        `Shop Name: ${shop.shopSettings.shopName}`,
        `Station Code: ${shop.shopSettings.stationCode}`,
        `Computer: ${activeDevice?.computerName || 'Shop Counter PC'}`,
        `Target Printer: ${targetPrinter} (${colorMode.toUpperCase()})`,
        `Generated At: ${nowIso}`,
        'Verification: Outbound HTTPS Polling + Short-Lived Signed URL + Silent Windows Spooling.',
      ].join('\n'),
      options: {
        copies: 1,
        colorMode,
        sides: 'simplex',
        orientation: 'portrait',
        paperSize: 'a4',
        pageRange: 'All',
        effectivePages: 1,
        paperWeight: '75gsm',
      },
      pricing: {
        perPageRate: 0,
        pagesCost: 0,
        paperSurcharge: 0,
        subtotal: 0,
        total: 0,
      },
      customer: {
        name: 'Shop Owner (Desktop Agent Test Print)',
        phone: shop.shopSettings.contactPhone || '',
        notes: 'Automated Windows Print Agent Diagnostic Test Page',
      },
      payment: {
        method: 'counter',
        status: 'paid',
        transactionRef: `TEST-PRINT-${Date.now()}`,
        paidAt: nowIso,
        verifiedByServer: true,
      },
      status: 'printing',
      createdAt: nowIso,
      assignedPrinterName: targetPrinter,
      releasedByAdmin: true,
      releasedByAdminAt: nowIso,
      agentState: 'READY',
      agentUpdatedAt: nowIso,
      agentEvents: [
        {
          state: 'READY',
          timestamp: nowIso,
          message: `Test Print queued for Windows Print Agent on printer "${targetPrinter}".`,
          printerName: targetPrinter,
        },
      ],
    };

    db.jobs.unshift(testJob);
    await persistDatabase();

    res.status(201).json({
      ok: true,
      job: testJob,
    });
  }));

  // ---------------------------------------------------------------------------
  // 7J. POST /api/agent/revoke & DELETE /api/agent/devices/:deviceId â€” Revoke Agent Access
  // ---------------------------------------------------------------------------
  const handleRevokeAgentDevice = async (req: express.Request, res: express.Response) => {
    const auth = authenticateAgentRequest(req);
    if (hasAuthorizationHeader(req) && !auth) {
      res.status(401).json({ error: 'Unauthorized or revoked Windows Print Agent token.' });
      return;
    }
    const deviceId = String(req.params.deviceId || req.body?.deviceId || '').trim();
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();

    if (!auth && !deviceId && !cleanEmail) {
      res.status(400).json({ error: 'Device ID, shop email, or agent authorization is required.' });
      return;
    }

    let device: StoredAgentDevice | undefined = auth?.device;
    if (auth && deviceId && auth.device.deviceId !== deviceId) {
      res.status(403).json({ error: 'Bearer token does not match the specified deviceId.' });
      return;
    }
    if (!device && deviceId) {
      device = db.agentDevices.find(
        (d) =>
          !d.revoked &&
          d.deviceId === deviceId &&
          (!cleanEmail || d.shopEmail.toLowerCase() === cleanEmail)
      );
    }
    if (!device && !deviceId && cleanEmail) {
      device = db.agentDevices.find(
        (d) => !d.revoked && d.shopEmail.toLowerCase() === cleanEmail
      );
    }

    if (!device) {
      res.status(404).json({ error: 'Paired Windows Print Agent device not found.' });
      return;
    }

    device.revoked = true;
    device.revokedAt = new Date().toISOString();
    device.status = 'offline';
    device.stationRunning = false;

    const shop = db.shops.find(
      (s) => s.id === device!.shopId || s.email.toLowerCase() === device!.shopEmail.toLowerCase()
    );
    if (shop) {
      shop.printers = shop.printers.filter((p) => p.agentDeviceId !== device!.deviceId);
    }
    await persistDatabase();

    res.json({
      ok: true,
      revokedDeviceId: device.deviceId,
      agentDevices: shop ? getShopAgentDevices(shop) : [],
    });
  };

  app.post('/api/agent/revoke', asyncRoute(handleRevokeAgentDevice));
  app.delete('/api/agent/devices/:deviceId', asyncRoute(handleRevokeAgentDevice));

  // ---------------------------------------------------------------------------
  // 7K. GET /api/agent/download-installer â€” Download signed Inno Setup PrintXpress-Setup.exe
  // ---------------------------------------------------------------------------
  app.get('/api/agent/download-installer', (_req, res) => {
    const publicPath = path.join(
      __dirname,
      'public',
      'downloads',
      'PrintXpress-Setup.exe'
    );
    const distInstallerPath = path.join(
      __dirname,
      'printxpress-agent',
      'dist',
      'PrintXpress-Setup.exe'
    );
    const nativeLauncherPath = path.join(
      __dirname,
      'printxpress-agent',
      'dist',
      'PrintXpressNative.exe'
    );
    const templateBinPath = path.join(
      __dirname,
      'printxpress-agent',
      'installer',
      'PrintXpressTemplate.bin'
    );

    if (!fs.existsSync(publicPath)) {
      res.status(503).json({
        ok: false,
        error:
          'Signed Windows Inno Setup installer (PrintXpress-Setup.exe) has not been published yet. Build and Authenticode-sign it on Windows via build_windows_agent.bat --release.',
      });
      return;
    }

    const fileBuffer = fs.readFileSync(publicPath);
    const sha256 = crypto.createHash('sha256').update(fileBuffer).digest('hex');

    // Never serve an unsigned installer or a raw native launcher binary under PrintXpress-Setup.exe
    const nonInstallerHashes = [nativeLauncherPath, templateBinPath]
      .filter((p) => fs.existsSync(p))
      .map((p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'));

    if (!hasEmbeddedAuthenticodeSignature(fileBuffer) || nonInstallerHashes.includes(sha256)) {
      res.status(503).json({
        ok: false,
        error:
          'Refusing to serve unverified, unsigned, or non-installer binary as PrintXpress-Setup.exe.',
      });
      return;
    }

    if (fs.existsSync(distInstallerPath)) {
      const distSha256 = crypto
        .createHash('sha256')
        .update(fs.readFileSync(distInstallerPath))
        .digest('hex');
      if (distSha256 !== sha256) {
        res.status(503).json({
          ok: false,
          error:
            'Public PrintXpress-Setup.exe SHA-256 does not match final signed Inno Setup installer.',
        });
        return;
      }
    }

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(fileBuffer.length));
    res.setHeader('Content-Disposition', 'attachment; filename="PrintXpress-Setup.exe"');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('X-Installer-Version', '3.8.2');
    res.setHeader('X-Installer-SHA256', sha256);
    res.send(fileBuffer);
  });

  // ---------------------------------------------------------------------------
  // 8. DELETE /api/admin/reset â€” Clear all shop logins and data
  // ---------------------------------------------------------------------------
  app.delete('/api/admin/reset', asyncRoute(async (_req, res) => {
    db.shops = [];
    db.jobs = [];
    db.usedTrialEmails = [];
    db.transactions = [];
    db.processedTransactionIds = [];
    db.pendingOrders = [];
    db.agentPairingCodes = [];
    db.agentDevices = [];
    db.platformSettings.testClockOffsetMs = 0;
    pairingRateLimitMap.clear();
    await runAtomicRepositoryOperation(() => repository.resetOperationalData());
    res.json({ ok: true });
  }));

  // ---------------------------------------------------------------------------
  // Vite Middleware (Development) or Static Dist Serving (Production)
  // ---------------------------------------------------------------------------
  const distPath = path.join(__dirname, 'dist');

  if (!isProductionRuntime) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.use(
    (
      error: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        next(error);
        return;
      }
      console.error('Request failed:', error);
      res.status(500).json({ error: 'Internal server error.' });
    }
  );

  return app;
}
